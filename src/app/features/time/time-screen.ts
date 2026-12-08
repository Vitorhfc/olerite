import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService } from '../../core/data/payroll.service';
import { ExcelService, type SheetColumn } from '../../core/spreadsheet/excel.service';
import {
  OVERTIME_KIND_LABELS,
  type Assignment,
  type Employee,
  type OvertimeKind,
  type PayrollParameters,
  type PayrollPeriod,
  type TimeRecord,
} from '../../core/domain/models';
import { monthBounds, shiftCompetency, todayCompetency } from '../../core/payroll/calendar';
import { formatDuration, parseDuration, projectMinutes } from '../../core/payroll/duration';
import { calculatePayroll, type CalculationItem, type PayrollCalculation } from '../../core/payroll/engine';
import { TIME_MIRROR_SAMPLE } from '../../core/payroll/holerite-vectors';
import { ToastService } from '../../shared/notifications/toast.service';
import {
  EmptyStateComponent,
  HeaderActionsDirective,
  ModalComponent,
  ModalFooterDirective,
  PageHeaderComponent,
  StatCardComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { BrlPipe, CompetencyPipe, DateBrPipe, HhmmPipe } from '../../shared/pipes/format.pipes';

/**
 * Ponto e horas — a entrada do cálculo.
 *
 * Tudo aqui é apontamento: durações entram e saem como minutos inteiros (parseDuration /
 * formatDuration) e a tela só mostra HH:MM. Nenhum valor é "harmonizado": o espelho de
 * os dados de ponto importados e os ajustes manuais ficam visíveis lado a lado.
 */

type TimeSource = TimeRecord['source'];
type DurationField = 'normalText' | 'workedText' | 'lateText' | 'absenceText' | 'grantedText' | 'sickText';
type NumberField = 'workedDays' | 'absenceDays' | 'dsrSundays' | 'dsrBusinessDays' | 'remainingBusinessDays';

interface OvertimeForm {
  id: string;
  kind: OvertimeKind;
  label: string;
  minutesText: string;
  multiplier: number;
  appliesDsr: boolean;
}

interface TimeForm {
  recordId: string;
  isNew: boolean;
  assignmentId: string;
  periodId: string;
  source: TimeSource;
  normalText: string;
  workedText: string;
  workedDays: number;
  lateText: string;
  absenceText: string;
  absenceDays: number;
  grantedText: string;
  sickText: string;
  dsrSundays: number;
  dsrBusinessDays: number;
  overtimes: OvertimeForm[];
  projectionEnabled: boolean;
  remainingBusinessDays: number;
  note: string;
}

interface CycleForm {
  startsOn: string;
  endsOn: string;
  closeOn: string;
  businessDays: number;
  sundays: number;
  holidays: number;
}

/** Uma linha da tabela: o vínculo do funcionário no projeto + o apontamento (ou a falta dele). */
interface TimeRow {
  assignment: Assignment;
  employee: Employee | null;
  record: TimeRecord | null;
  overtimeMinutes: number;
}

/** Rascunho do apontamento já passado pelo motor real, para o painel lateral não ser enfeite. */
interface Impact {
  record: TimeRecord;
  calculation: PayrollCalculation;
  parameters: PayrollParameters;
  employee: Employee;
  project: string;
  saved: TimeRecord | null;
}

interface Divergence {
  assignmentId: string;
  employee: string;
  registration: string;
  source: TimeSource;
  note: string | null;
  lateMinutes: number;
  mirrorMinutes: number;
  deltaMinutes: number;
}

/** HH:MM aceito na tela: até 3 dígitos de hora porque o espelho traz 114:51. */
const DURATION_RE = /^\d{1,3}:\d{2}$/;

const SOURCE_LABELS: Record<TimeSource, string> = {
  manual: 'Manual',
  imported: 'Planilha',
  ponto_eletronico: 'Ponto eletrônico',
};

const SOURCE_COLUMNS: { value: TimeSource; label: string }[] = [
  { value: 'manual', label: 'Manual — digitado pelo RH' },
  { value: 'imported', label: 'Planilha — importada do espelho' },
  { value: 'ponto_eletronico', label: 'Ponto eletrônico — arquivo do relógio' },
];

const OVERTIME_OPTIONS: { value: OvertimeKind; label: string }[] = Object.entries(OVERTIME_KIND_LABELS).map(
  ([value, label]) => ({ value: value as OvertimeKind, label }),
);

/** Rubricas que o motor efetamente monta a partir do apontamento (engine.ts). */
const TIME_CODES = new Set(['ATRASO', 'ATRASO_PROJ', 'DSR_HE']);

const MIRROR_COLUMNS: SheetColumn[] = [
  { key: 'registration', label: 'Matrícula', width: 12 },
  { key: 'employee', label: 'Nome', width: 30 },
  { key: 'role', label: 'Cargo / função', width: 26 },
  { key: 'project', label: 'Projeto', width: 24 },
  { key: 'competency', label: 'Competência', width: 12 },
  { key: 'cycle', label: 'Ciclo apurado', width: 24 },
  { key: 'normal', label: 'Horas normais (HH:MM)', width: 18 },
  { key: 'worked', label: 'Horas trabalhadas (HH:MM)', width: 20 },
  { key: 'late', label: 'Atrasos (HH:MM)', width: 16 },
  { key: 'lateMinutes', label: 'Atrasos (min)', kind: 'number', width: 14 },
  { key: 'projected', label: 'Atraso projetado (HH:MM)', width: 22 },
  { key: 'absence', label: 'Faltas (HH:MM)', width: 14 },
  { key: 'absenceDays', label: 'Dias de falta', kind: 'number', width: 12 },
  { key: 'granted', label: 'Abonadas (HH:MM)', width: 16 },
  { key: 'sick', label: 'Atestado (HH:MM)', width: 16 },
  { key: 'workedDays', label: 'Dias trabalhados', kind: 'number', width: 14 },
  { key: 'overtime', label: 'Total de HE (HH:MM)', width: 18 },
  { key: 'overtimeMinutes', label: 'Total de HE (min)', kind: 'number', width: 16 },
  { key: 'overtimeDetail', label: 'HE por evento', width: 34 },
  { key: 'dsrSundays', label: 'Domingos do ciclo', kind: 'number', width: 14 },
  { key: 'dsrBusinessDays', label: 'Dias úteis do ciclo', kind: 'number', width: 16 },
  { key: 'dsrFactor', label: 'Fator DSR (dom/úteis)', kind: 'number', width: 18 },
  { key: 'source', label: 'Origem do apontamento', width: 20 },
  { key: 'note', label: 'Observações', width: 64 },
];

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function toInt(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.round(parsed));
}

function text(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function blankTimeForm(assignmentId: string, periodId: string): TimeForm {
  return {
    recordId: crypto.randomUUID(),
    isNew: true,
    assignmentId,
    periodId,
    source: 'manual',
    normalText: '0:00',
    workedText: '0:00',
    workedDays: 0,
    lateText: '0:00',
    absenceText: '0:00',
    absenceDays: 0,
    grantedText: '0:00',
    sickText: '0:00',
    dsrSundays: 0,
    dsrBusinessDays: 0,
    overtimes: [],
    projectionEnabled: false,
    remainingBusinessDays: 0,
    note: '',
  };
}

function timeFormOf(record: TimeRecord): TimeForm {
  return {
    recordId: record.id,
    isNew: false,
    assignmentId: record.assignmentId,
    periodId: record.periodId,
    source: record.source,
    normalText: formatDuration(record.normalMinutes),
    workedText: formatDuration(record.workedMinutes),
    workedDays: record.workedDays,
    lateText: formatDuration(record.lateMinutes),
    absenceText: formatDuration(record.absenceMinutes),
    absenceDays: record.absenceDays,
    grantedText: formatDuration(record.grantedMinutes),
    sickText: formatDuration(record.sickMinutes),
    dsrSundays: record.dsrSundays,
    dsrBusinessDays: record.dsrBusinessDays,
    overtimes: record.overtimes.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      label: entry.label,
      minutesText: formatDuration(entry.minutes),
      multiplier: entry.multiplier,
      appliesDsr: entry.appliesDsr,
    })),
    projectionEnabled: record.projection?.enabled ?? false,
    remainingBusinessDays: record.projection?.remainingBusinessDays ?? 0,
    note: record.note ?? '',
  };
}

@Component({
  selector: 'olerite-time-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    HeaderActionsDirective,
    ModalComponent,
    ModalFooterDirective,
    EmptyStateComponent,
    StatCardComponent,
    IconComponent,
    BrlPipe,
    HhmmPipe,
    DateBrPipe,
    CompetencyPipe,
  ],
  styles: [
    `
      .toolbar {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
      }
      .search {
        position: relative;
        flex: 1;
        min-width: 210px;
        max-width: 340px;
      }
      .search .input {
        padding-left: 34px;
      }
      .search olerite-icon {
        position: absolute;
        left: 11px;
        top: 50%;
        transform: translateY(-50%);
        color: var(--muted);
      }
      .total-row td {
        background: var(--panel-alt);
        font-weight: 640;
      }
      .kv {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 0;
        border-bottom: 1px solid var(--line);
        font-size: 0.84rem;
      }
      .kv:last-child {
        border-bottom: none;
      }
      .kv-name {
        color: var(--muted);
        font-size: 0.76rem;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        font-weight: 620;
      }
      .raw {
        font-size: 0.74rem;
        color: var(--muted);
        font-family: var(--mono);
      }
      .cycle-form {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
        gap: 12px;
      }
      .impact {
        position: sticky;
        top: 0;
        max-height: 70vh;
        overflow: auto;
      }
    `,
  ],
  template: `
    <olerite-page-header
      title="Ponto e horas"
      icon="ponto"
      eyebrow="Apontamento"
      description="A entrada do cálculo: atrasos, horas extras, faltas e DSR por funcionário. Os números ficam em minutos inteiros e são exibidos como HH:MM — nada aqui converte horas em decimal."
    >
      <div class="row wrap" oleriteHeaderActions>
        <button type="button" class="btn" [disabled]="busy" (click)="copyFromPrevious()">
          <olerite-icon name="reload" [size]="15" />
          Copiar apontamento do mês anterior
        </button>
        <button type="button" class="btn btn-soft" (click)="exportMirror()">
          <olerite-icon name="baixar" [size]="15" />
          Exportar espelho (xlsx)
        </button>
      </div>
    </olerite-page-header>

    <section class="grid grid-4">
      <olerite-stat
        label="Atrasos do projeto"
        [value]="kpis().lateMinutes | hhmm"
        [hint]="minLabel(kpis().lateMinutes) + ' somados em ' + rows().length + ' funcionário(s)'"
        tone="warning"
      />
      <olerite-stat
        label="Total de horas extras"
        [value]="kpis().overtimeMinutes | hhmm"
        [hint]="minLabel(kpis().overtimeMinutes) + ' · ' + kpis().overtimeEvents + ' evento(s) com multiplicador próprio'"
        tone="info"
      />
      <olerite-stat
        label="Horas abonadas"
        [value]="kpis().grantedMinutes | hhmm"
        [hint]="minLabel(kpis().grantedMinutes) + ' abonadas · atestado ' + (kpis().sickMinutes | hhmm)"
        tone="success"
      />
      <olerite-stat
        label="Sem apontamento"
        [value]="str(kpis().missing)"
        [hint]="kpis().missing === 0 ? 'Todos os vínculos do projeto têm registro nesta competência' : 'Linhas sem registro entram na folha sem atraso nem HE'"
        tone="lavender"
      />
    </section>

    <div class="toolbar">
      <label class="field" style="max-width: 190px">
        <span class="field-label">Competência</span>
        <input class="input" type="month" [ngModel]="competency()" (ngModelChange)="setCompetency($event)" />
      </label>
      <label class="field" style="max-width: 210px">
        <span class="field-label">Competências cadastradas</span>
        <select class="select" [ngModel]="competency()" (ngModelChange)="setCompetency($event)">
          @for (option of competencyOptions(); track option) {
            <option [value]="option">{{ option | competency }}</option>
          }
        </select>
      </label>
      <label class="field" style="max-width: 260px">
        <span class="field-label">Projeto</span>
        <select class="select" [ngModel]="projectId()" (ngModelChange)="projectId.set($event)">
          @for (project of projects(); track project.id) {
            <option [value]="project.id">{{ project.name }}</option>
          }
        </select>
      </label>
      <div class="search">
        <olerite-icon name="busca" [size]="15" />
        <input class="input" type="search" placeholder="Nome ou matrícula" [ngModel]="search()" (ngModelChange)="search.set($event)" />
      </div>
      <span class="hint">{{ rows().length }} de {{ apuradoCount() }} vínculo(s) ativo(s) em {{ competency() | competency }}</span>
    </div>

    <section class="card card--tinted">
      <div class="row-between wrap">
        <div>
          <h4>Ciclo apurado</h4>
          <div class="row wrap" style="margin-top: 8px">
            <span class="badge badge-neutral">{{ cycle().startsOn | dateBr }} → {{ cycle().endsOn | dateBr }}</span>
            <span class="badge badge-info">{{ str(cycle().businessDays) }} dias úteis</span>
            <span class="badge badge-lav">{{ str(cycle().sundays) }} domingos</span>
            <span class="badge badge-warning">{{ str(cycle().holidays) }} feriados</span>
            @if (cycle().closeOn) {
              <span class="badge badge-success">fechamento {{ cycle().closeOn | dateBr }}</span>
            } @else {
              <span class="badge badge-danger">sem fechamento cadastrado</span>
            }
            @if (cycle().derived) {
              <span class="badge badge-neutral">estimado por monthBounds</span>
            } @else {
              <span class="badge badge-success">período cadastrado</span>
            }
          </div>
        </div>
        <div class="row-end">
          @if (!cycle().period) {
            <button type="button" class="btn btn-soft btn-sm" [disabled]="busy" (click)="createPeriod()">
              <olerite-icon name="mais" [size]="14" />
              Cadastrar este período
            </button>
          }
          @if (cycle().period && !cycleForm) {
            <button type="button" class="btn btn-ghost btn-sm" (click)="openCycleEdit()">
              <olerite-icon name="editar" [size]="14" />
              Editar ciclo
            </button>
          }
        </div>
      </div>

      <p class="hint" style="margin-top: 10px">
        O período ainda não cadastrado é criado por <span class="mono">payroll.ensurePeriod()</span> usando
        <span class="mono">monthBounds(competência)</span> — é uma aproximação de mês cheio. O ciclo efetivamente observado no
        espelho é {{ mirror.period }} com fechamento em {{ mirror.closeOn | dateBr }} ({{ str(mirror.workedDays) }} dias
        trabalhados, {{ mirror.normal }} normais, atrasos {{ mirror.late }}). Para reproduzir o ciclo real, edite os campos
        abaixo: eles gravam em <span class="mono">payroll_periods</span> e passam a valer para toda a competência.
      </p>

      @if (cycleForm) {
        <hr class="divider" />
        <div class="cycle-form">
          <label class="field">
            <span class="field-label">Início do ciclo</span>
            <input class="input" type="date" [(ngModel)]="cycleForm.startsOn" />
          </label>
          <label class="field">
            <span class="field-label">Fim do ciclo</span>
            <input class="input" type="date" [(ngModel)]="cycleForm.endsOn" />
          </label>
          <label class="field">
            <span class="field-label">Fechamento</span>
            <input class="input" type="date" [(ngModel)]="cycleForm.closeOn" />
          </label>
          <label class="field">
            <span class="field-label">Dias úteis</span>
            <input class="input" type="number" min="0" [ngModel]="cycleForm.businessDays" (ngModelChange)="setCycleBusinessDays($event)" />
          </label>
          <label class="field">
            <span class="field-label">Domingos</span>
            <input class="input" type="number" min="0" [ngModel]="cycleForm.sundays" (ngModelChange)="setCycleSundays($event)" />
          </label>
          <label class="field">
            <span class="field-label">Feriados</span>
            <input class="input" type="number" min="0" [ngModel]="cycleForm.holidays" (ngModelChange)="setCycleHolidays($event)" />
          </label>
        </div>
        @if (cycleError()) {
          <p class="error-text">{{ cycleError() }}</p>
        }
        <div class="row-end" style="margin-top: 10px">
          <button type="button" class="btn btn-ghost btn-sm" (click)="cycleForm = null">Cancelar</button>
          <button type="button" class="btn btn-primary btn-sm" [disabled]="busy || !cycleValid()" (click)="saveCycle()">
            Salvar ciclo
          </button>
        </div>
      }
    </section>

    @if (rows().length === 0) {
      <olerite-empty
        icon="○"
        title="Nenhum vínculo neste recorte"
        description="Selecione outro projeto, troque a competência ou limpe a busca. Funcionários alocados a partir de outra data só aparecem na competência correspondente."
      >
        <a class="btn btn-soft" routerLink="/funcionarios">Abrir cadastro de funcionários</a>
      </olerite-empty>
    } @else {
      <section class="card card--pad0">
        <div class="card-header">
          <strong>Apontamento — {{ projectName() }}</strong>
          <span class="hint">Horas normais/trabalhadas, faltas, abonadas e dias ficam no espelho; o motor só converte atrasos, HE e DSR em valores.</span>
        </div>
        <div class="table-wrap">
          <table class="table table-compact table-clickable">
            <thead>
              <tr>
                <th>Matrícula</th>
                <th>Funcionário</th>
                <th class="right">Normais</th>
                <th class="right">Atrasos</th>
                <th class="right">Faltas</th>
                <th class="right">Abonadas / atestado</th>
                <th class="right">Dias</th>
                <th class="right">HE total</th>
                <th class="right">DSR dom/út</th>
                <th>Origem</th>
                <th>Observações</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.assignment.id) {
                <tr (click)="openPoint(row)">
                  <td class="num">{{ row.employee?.registration ?? '—' }}</td>
                  <td class="cell-id">
                    <span class="strong">{{ row.employee?.fullName ?? 'Funcionário removido' }}</span>
                    <div class="tiny muted">{{ row.employee?.roleTitle ?? row.assignment.jobFunction ?? '—' }}</div>
                  </td>
                  @if (row.record; as record) {
                    <td class="right num">{{ record.normalMinutes | hhmm }}</td>
                    <td class="right num">
                      {{ record.lateMinutes | hhmm }}
                      @if (record.projection?.enabled) {
                        <div class="raw">+ {{ projectedOf(record) | hhmm }} proj.</div>
                      }
                    </td>
                    <td class="right num">
                      {{ record.absenceMinutes | hhmm }}
                      <div class="raw">{{ str(record.absenceDays) }} d</div>
                    </td>
                    <td class="right num">{{ record.grantedMinutes | hhmm }} / {{ record.sickMinutes | hhmm }}</td>
                    <td class="right num">{{ str(record.workedDays) }}</td>
                    <td class="right num">{{ row.overtimeMinutes | hhmm }}</td>
                    <td class="right num">
                      {{ str(record.dsrSundays) }}/{{ str(record.dsrBusinessDays) }}
                      <div class="raw">{{ factorOf(record.dsrSundays, record.dsrBusinessDays) }}</div>
                    </td>
                    <td>
                      @switch (record.source) {
                        @case ('manual') { <span class="badge badge-neutral">Manual</span> }
                        @case ('imported') { <span class="badge badge-warning">Planilha</span> }
                        @case ('ponto_eletronico') { <span class="badge badge-info badge-dot">Ponto eletrônico</span> }
                      }
                    </td>
                    <td style="max-width: 260px">
                      @if (record.note) {
                        <span class="small truncate" [title]="record.note">{{ record.note }}</span>
                      } @else {
                        <span class="muted small">sem observação</span>
                      }
                    </td>
                    <td class="right">
                      <button type="button" class="btn btn-ghost btn-icon" title="Editar apontamento" (click)="openPoint(row); $event.stopPropagation()">
                        <olerite-icon name="editar" [size]="14" />
                      </button>
                    </td>
                  } @else {
                    <td class="right muted">—</td>
                    <td class="right muted">—</td>
                    <td class="right muted">—</td>
                    <td class="right muted">—</td>
                    <td class="right muted">—</td>
                    <td class="right muted">—</td>
                    <td class="right muted">—</td>
                    <td><span class="badge badge-neutral">sem apontamento</span></td>
                    <td class="muted small">nenhuma observação</td>
                    <td class="right">
                      <button type="button" class="btn btn-soft btn-sm" (click)="openPoint(row); $event.stopPropagation()">Apontar</button>
                    </td>
                  }
                </tr>
              }
            </tbody>
            <tfoot>
              <tr class="total-row">
                <td colspan="2">Totais do recorte</td>
                <td class="right num">—</td>
                <td class="right num">{{ kpis().lateMinutes | hhmm }}</td>
                <td class="right num">{{ kpis().absenceMinutes | hhmm }}</td>
                <td class="right num">{{ kpis().grantedMinutes | hhmm }} / {{ kpis().sickMinutes | hhmm }}</td>
                <td class="right num">{{ str(kpis().workedDays) }}</td>
                <td class="right num">{{ kpis().overtimeMinutes | hhmm }}</td>
                <td class="right num">—</td>
                <td colspan="3" class="tiny muted">{{ str(kpis().pointed) }} com apontamento · {{ str(kpis().missing) }} sem apontamento</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    }

    @if (divergences().length > 0) {
      <section class="card">
        <div class="card-header">
          <strong>Divergências documentadas</strong>
          <span class="hint">Os números não são harmonizados: o valor do recibo fica lançado e a origem da diferença fica escrita.</span>
        </div>
        <div class="card-body stack-sm">
          <div class="banner banner-info">
            <olerite-icon name="document" [size]="16" />
            <span>
              Evidência do espelho {{ mirror.period }} (fechamento {{ mirror.closeOn | dateBr }}):
              atrasos {{ mirror.late }} = {{ minLabel(mirrorLateMinutes()) }}, HE {{ mirror.overtime }},
              abonadas {{ mirror.granted }}, atestado {{ mirror.sick }},
              {{ str(mirror.workedDays) }} dias trabalhados, normais {{ mirror.normal }}.
            </span>
          </div>
          @for (item of divergences(); track item.assignmentId) {
            <div class="stack-sm">
              <div class="row-between wrap">
                <span class="strong small">{{ item.employee }} · matrícula {{ item.registration }}</span>
                <span class="badge badge-neutral">{{ sourceLabel(item.source) }}</span>
              </div>
              <div class="kv">
                <span class="kv-name">Espelho × lançado</span>
                <span class="mono">
                  {{ item.mirrorMinutes | hhmm }} espelho ({{ minLabel(item.mirrorMinutes) }}) ·
                  {{ item.lateMinutes | hhmm }} lançado ({{ minLabel(item.lateMinutes) }}) ·
                  diferença {{ item.deltaMinutes | hhmm }} ({{ minLabel(item.deltaMinutes) }})
                </span>
              </div>
              @if (item.note) {
                <p class="small">{{ item.note }}</p>
              } @else {
                <p class="hint">Sem observação escrita: apontamento vem do ponto eletrônico, confira o espelho antes de fechar.</p>
              }
            </div>
            <hr class="divider" />
          }
        </div>
      </section>
    }

    @if (form) {
      <olerite-modal
        size="wide"
        [title]="'Apontamento · ' + (formEmployee()?.fullName ?? 'Funcionário removido')"
        [subtitle]="(formAssignment().jobFunction ?? formEmployee()?.roleTitle ?? 'jornada não informada') + ' · ' + projectName() + ' · ' + (competency() | competency)"
        (closed)="closeForm()"
      >
        @let result = impact();
        <div class="split">
          <div class="stack">
            <section class="stack-sm">
              <h4>Jornada do ciclo</h4>
              <div class="banner banner-info">
                <olerite-icon name="alerta" [size]="16" />
                <span>
                  Entram no cálculo: atrasos, projeção, horas extras e DSR (domingos/dias úteis). Horas normais, trabalhadas,
                  faltas, abonadas, atestado e dias trabalhados alimentam o espelho e a rastreabilidade — o motor atual não os
                  converte em valor.
                </span>
              </div>
              <div class="form-grid">
                <label class="field">
                  <span class="field-label">Horas normais · espelho</span>
                  <input
                    class="input"
                    [class.invalid]="durationInvalid('normalText')"
                    type="text"
                    inputmode="numeric"
                    placeholder="114:51"
                    [ngModel]="form.normalText"
                    (ngModelChange)="setDuration('normalText', $event)"
                  />
                  <span class="raw">{{ minLabel(minutesOf('normalText')) }}</span>
                </label>
                <label class="field">
                  <span class="field-label">Horas trabalhadas · espelho</span>
                  <input
                    class="input"
                    [class.invalid]="durationInvalid('workedText')"
                    type="text"
                    inputmode="numeric"
                    placeholder="114:51"
                    [ngModel]="form.workedText"
                    (ngModelChange)="setDuration('workedText', $event)"
                  />
                  <span class="raw">{{ minLabel(minutesOf('workedText')) }}</span>
                </label>
                <label class="field">
                  <span class="field-label">Dias trabalhados · espelho</span>
                  <input class="input" type="number" min="0" step="1" [ngModel]="form.workedDays" (ngModelChange)="setNumber('workedDays', $event)" />
                  <span class="raw">base da projeção de atrasos</span>
                </label>
                <label class="field">
                  <span class="field-label">Atrasos · vira desconto</span>
                  <input
                    class="input"
                    [class.invalid]="durationInvalid('lateText')"
                    type="text"
                    inputmode="numeric"
                    placeholder="11:47"
                    [ngModel]="form.lateText"
                    (ngModelChange)="setDuration('lateText', $event)"
                  />
                  <span class="raw">{{ minLabel(minutesOf('lateText')) }} × {{ lateMultiplier() }} × valor-hora</span>
                </label>
                <label class="field">
                  <span class="field-label">Faltas (minuto) · espelho</span>
                  <input
                    class="input"
                    [class.invalid]="durationInvalid('absenceText')"
                    type="text"
                    inputmode="numeric"
                    placeholder="8:00"
                    [ngModel]="form.absenceText"
                    (ngModelChange)="setDuration('absenceText', $event)"
                  />
                  <span class="raw">{{ minLabel(minutesOf('absenceText')) }}</span>
                </label>
                <label class="field">
                  <span class="field-label">Dias de falta · espelho</span>
                  <input class="input" type="number" min="0" step="1" [ngModel]="form.absenceDays" (ngModelChange)="setNumber('absenceDays', $event)" />
                  <span class="raw">feriado/domingo não conta como falta</span>
                </label>
                <label class="field">
                  <span class="field-label">Horas abonadas · espelho</span>
                  <input
                    class="input"
                    [class.invalid]="durationInvalid('grantedText')"
                    type="text"
                    inputmode="numeric"
                    placeholder="7:12"
                    [ngModel]="form.grantedText"
                    (ngModelChange)="setDuration('grantedText', $event)"
                  />
                  <span class="raw">{{ minLabel(minutesOf('grantedText')) }}</span>
                </label>
                <label class="field">
                  <span class="field-label">Atestado (abonado) · espelho</span>
                  <input
                    class="input"
                    [class.invalid]="durationInvalid('sickText')"
                    type="text"
                    inputmode="numeric"
                    placeholder="7:12"
                    [ngModel]="form.sickText"
                    (ngModelChange)="setDuration('sickText', $event)"
                  />
                  <span class="raw">{{ minLabel(minutesOf('sickText')) }}</span>
                </label>
                <label class="field">
                  <span class="field-label">Origem do apontamento</span>
                  <select class="select" [ngModel]="form.source" (ngModelChange)="setSource($event)">
                    @for (option of sourceOptions(); track option.value) {
                      <option [value]="option.value">{{ option.label }}</option>
                    }
                  </select>
                  <span class="raw">fonte = rastreabilidade na tabela e no espelho</span>
                </label>
              </div>
              @for (field of durationErrors(); track field) {
                <p class="error-text">{{ durationLabel(field) }}: use o formato H:MM ou HH:MM (horas até 3 dígitos, minutos com 2 dígitos).</p>
              }
            </section>

            <hr class="divider" />

            <section class="stack-sm">
              <div class="row-between">
                <h4>Horas extras</h4>
                <button type="button" class="btn btn-soft btn-sm" (click)="addOvertime()">
                  <olerite-icon name="mais" [size]="14" />
                  Adicionar evento
                </button>
              </div>
              <p class="hint">
                O multiplicador é por evento — os recibos só comprovam 2 (HE 100%). Não padronize 1,5 nem 2 para tudo: cada linha
                vira uma rubrica própria no motor, com o adicional indicado no holerite.
              </p>
              @if (form.overtimes.length === 0) {
                <p class="hint">Sem evento de hora extra: nenhuma rubrica HE e, portanto, nenhum DSR sobre HE.</p>
              } @else {
                <div class="table-wrap">
                  <table class="table table-compact">
                    <thead>
                      <tr>
                        <th>Tipo</th>
                        <th>Rótulo do evento</th>
                        <th>Minutos (HH:MM)</th>
                        <th class="right">Multiplicador</th>
                        <th>DSR</th>
                        <th class="right">Valor previsto</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (entry of form.overtimes; track entry.id) {
                        <tr>
                          <td>
                            <select class="select" [ngModel]="entry.kind" (ngModelChange)="setOvertime(entry.id, { kind: $event })">
                              @for (option of overtimeKinds(); track option.value) {
                                <option [value]="option.value">{{ option.label }}</option>
                              }
                            </select>
                          </td>
                          <td>
                            <input
                              class="input"
                              type="text"
                              placeholder="Ex.: Hora extra 100%"
                              [ngModel]="entry.label"
                              (ngModelChange)="setOvertime(entry.id, { label: $event })"
                            />
                          </td>
                          <td>
                            <input
                              class="input"
                              [class.invalid]="!isDurationValid(entry.minutesText)"
                              type="text"
                              inputmode="numeric"
                              placeholder="13:41"
                              [ngModel]="entry.minutesText"
                              (ngModelChange)="setOvertime(entry.id, { minutesText: $event })"
                            />
                            <span class="raw">{{ minLabel(overtimeMinutesOf(entry)) }}</span>
                          </td>
                          <td>
                            <input
                              class="input"
                              [class.invalid]="entry.multiplier <= 0"
                              type="number"
                              min="1"
                              step="0.01"
                              [ngModel]="entry.multiplier"
                              (ngModelChange)="setOvertime(entry.id, { multiplier: toMultiplier($event) })"
                            />
                            <span class="raw">adicional {{ additionalLabel(entry.multiplier) }}</span>
                          </td>
                          <td>
                            <label class="checkbox">
                              <input type="checkbox" [ngModel]="entry.appliesDsr" (ngModelChange)="setOvertime(entry.id, { appliesDsr: !!$event })" />
                              <span class="small">compõe DSR</span>
                            </label>
                          </td>
                          <td class="right num">{{ overtimeValue(entry) | brl }}</td>
                          <td class="right">
                            <button type="button" class="btn btn-ghost btn-icon" title="Remover evento" (click)="removeOvertime(entry.id)">
                              <olerite-icon name="lixeira" [size]="14" />
                            </button>
                          </td>
                        </tr>
                      }
                    </tbody>
                    <tfoot>
                      <tr class="total-row">
                        <td colspan="5">Total de horas extras do apontamento</td>
                        <td class="right num">{{ formOvertimeTotal() | brl }}</td>
                        <td class="right num">{{ formMinutesTotal() | hhmm }}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              }
            </section>

            <hr class="divider" />

            <section class="stack-sm">
              <h4>DSR do ciclo</h4>
              <div class="form-grid">
                <label class="field">
                  <span class="field-label">Domingos do ciclo</span>
                  <input class="input" type="number" min="0" step="1" [ngModel]="form.dsrSundays" (ngModelChange)="setNumber('dsrSundays', $event)" />
                  <span class="raw">contador usado no numerador do fator</span>
                </label>
                <label class="field">
                  <span class="field-label">Dias úteis do ciclo</span>
                  <input
                    class="input"
                    [class.invalid]="form.dsrBusinessDays <= 0"
                    type="number"
                    min="0"
                    step="1"
                    [ngModel]="form.dsrBusinessDays"
                    (ngModelChange)="setNumber('dsrBusinessDays', $event)"
                  />
                  <span class="raw">contador usado no denominador do fator</span>
                </label>
                <label class="field">
                  <span class="field-label">Fator domingo / dias úteis</span>
                  <input class="input mono" type="text" readonly [ngModel]="dsrFactorText()" />
                  <span class="raw">{{ str(form.dsrSundays) }} ÷ {{ str(form.dsrBusinessDays) }} = {{ dsrFactorText() }}</span>
                </label>
              </div>
              <div class="banner banner-warning">
                <olerite-icon name="alerta" [size]="16" />
                <span>
                  Fator 0,25 reproduz o recibo de setembro, mas a regra de formação do DSR continua hipótese. Modo do projeto:
                  {{ dsrModeText() }}. {{ dsrModeNote() }}
                </span>
              </div>
            </section>

            <hr class="divider" />

            <section class="stack-sm">
              <div class="row-between">
                <h4>Projeção de atrasos</h4>
                <label class="checkbox">
                  <input type="checkbox" [ngModel]="form.projectionEnabled" (ngModelChange)="setProjection($event)" />
                  <span class="small">Estimar o atraso dos dias úteis que faltam</span>
                </label>
              </div>
              @if (form.projectionEnabled) {
                <div class="banner banner-warning">
                  <olerite-icon name="alerta" [size]="16" />
                  <span>
                    Estimativa, não ponto apurado: o valor abaixo é média por dia útil trabalhado × dias úteis restantes e sai da
                    folha como rubrica ATRASO_PROJ. Desligue a projeção antes de fechar a competência quando o espelho definitivo
                    chegar.
                  </span>
                </div>
                <div class="form-grid">
                  <label class="field">
                    <span class="field-label">Dias úteis restantes</span>
                    <input
                      class="input"
                      type="number"
                      min="0"
                      step="1"
                      [ngModel]="form.remainingBusinessDays"
                      (ngModelChange)="setNumber('remainingBusinessDays', $event)"
                    />
                  </label>
                  <label class="field">
                    <span class="field-label">Atraso projetado (calculado)</span>
                    <input class="input mono" type="text" readonly [ngModel]="projectedText()" />
                    <span class="raw">{{ minLabel(projectedMinutes()) }} = {{ minutesOf('lateText') }} ÷ {{ str(form.workedDays) }} × {{ str(form.remainingBusinessDays) }}</span>
                  </label>
                </div>
              } @else {
                <p class="hint">
                  Desligada: o registro é salvo com <span class="mono">projection.enabled = false</span>,
                  <span class="mono">remainingBusinessDays = 0</span> e <span class="mono">projectedMinutes = 0</span>, então o motor
                  ignora qualquer projeção.
                </p>
              }
            </section>

            <hr class="divider" />

            <section class="stack-sm">
              <h4>Observações do apontamento</h4>
              <textarea
                class="textarea"
                placeholder="Divergência do espelho, ajuste do RH, atestado sem afastamento…"
                [(ngModel)]="form.note"
              ></textarea>
              <p class="hint">
                É aqui que divergências de demonstração ficam registradas, por exemplo: "Ponto importado com atraso maior que o valor ajustado;
                outubro foi fechado com 01:20 após ajustes do RH".
              </p>
            </section>
          </div>

          <aside class="card card--flat impact">
            <div class="card-header">
              <strong>Impacto no cálculo</strong>
              <span class="hint">rascunho</span>
            </div>
            <div class="card-body stack-sm">
              @if (!result) {
                <p class="hint">Sem vínculo resolvido para este apontamento: escolha o projeto e a competência na tabela.</p>
              } @else {
                <div class="kv">
                  <span class="kv-name">Valor-hora</span>
                  <span class="mono">{{ rateText(result) }}</span>
                </div>
                <div class="kv">
                  <span class="kv-name">Multiplicador de atraso</span>
                  <span class="mono">{{ str(result.parameters.lateMultiplier) }}</span>
                </div>
                <div class="kv">
                  <span class="kv-name">Divisor de horas</span>
                  <span class="mono">{{ str(result.parameters.hourDivisor) }}</span>
                </div>

                @for (warning of result.calculation.warnings; track $index) {
                  <div class="banner banner-warning">
                    <olerite-icon name="alerta" [size]="16" />
                    <span>{{ warning.message }}</span>
                  </div>
                }

                <div class="table-wrap">
                  <table class="table table-compact">
                    <thead>
                      <tr>
                        <th>Rubrica</th>
                        <th class="right">Base</th>
                        <th class="right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (item of timeItems(result); track $index) {
                        <tr>
                          <td>
                            <span class="mono">{{ item.code }}</span>
                            <div class="tiny muted">{{ item.description }}</div>
                            @if (item.quantityLabel) {
                              <div class="raw">{{ item.quantityLabel }}</div>
                            }
                          </td>
                          <td class="right tiny muted">{{ item.rule }}</td>
                          <td class="right num">
                            @if (item.nature === 'deduction') {
                              −{{ item.amount | brl }}
                            } @else {
                              {{ item.amount | brl }}
                            }
                          </td>
                        </tr>
                      }
                      @if (timeItems(result).length === 0) {
                        <tr>
                          <td colspan="3" class="center muted small">
                            Nenhum ATRASO/HE/DSR gerado: sem atraso e sem hora extra, o apontamento não altera esta folha.
                          </td>
                        </tr>
                      }
                    </tbody>
                    <tfoot>
                      <tr class="total-row">
                        <td>Vencimentos</td>
                        <td></td>
                        <td class="right num">{{ result.calculation.gross | brl }}</td>
                      </tr>
                      <tr class="total-row">
                        <td>Descontos</td>
                        <td></td>
                        <td class="right num">{{ result.calculation.discounts | brl }}</td>
                      </tr>
                      <tr class="total-row">
                        <td>Líquido</td>
                        <td class="tiny muted">FGTS {{ result.calculation.fgtsAmount | brl }}</td>
                        <td class="right num">{{ result.calculation.net | brl }}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                @if (result.saved) {
                  <p class="hint">
                    Diferença para o apontamento salvo: atrasos
                    <span class="mono">{{ (result.record.lateMinutes - result.saved.lateMinutes) | hhmm }}</span>, HE
                    <span class="mono">{{ (overtimeTotal(result.record) - overtimeTotal(result.saved)) | hhmm }}</span>.
                  </p>
                } @else {
                  <p class="hint">Ainda não há apontamento gravado nesta competência para este vínculo.</p>
                }

                <hr class="divider" />
                <h4>Trace do motor</h4>
                @for (line of result.calculation.trace; track $index) {
                  <p class="mono tiny muted">{{ line }}</p>
                }
                <p class="hint">
                  Parâmetros resolvidos em <a routerLink="/regras">Regras e parâmetros</a>; a folha efetiva sai em
                  <a routerLink="/folha">Cálculo da folha</a>.
                </p>
              }
            </div>
          </aside>
        </div>

        @for (error of errors(); track $index) {
          <p class="error-text">{{ error }}</p>
        }

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="closeForm()">Cancelar</button>
          <button type="button" class="btn btn-primary" [disabled]="!canSave() || busy" (click)="saveForm()">
            @if (busy) {
              <span class="spinner"></span>
            }
            {{ form.isNew ? 'Gravar apontamento' : 'Salvar alterações' }}
          </button>
        </div>
      </olerite-modal>
    }
  `,
})
export class TimeScreenComponent implements OnInit {
  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly excel = inject(ExcelService);
  private readonly toast = inject(ToastService);

  readonly competency = signal(todayCompetency());
  readonly projectId = signal('');
  readonly search = signal('');
  /** Sinal de mudança do rascunho: o formulário é mutável, então o painel só recalcula com ele. */
  readonly formTick = signal(0);

  form: TimeForm | null = null;
  cycleForm: CycleForm | null = null;
  busy = false;

  /** Números do espelho 21/09–19/10 guardados como evidência em core/payroll/holerite-vectors. */
  readonly mirror = TIME_MIRROR_SAMPLE;

  readonly db = computed(() => this.data.db());

  readonly projects = computed(() =>
    this.db()
      .projects.filter((project) => project.companyId === this.data.companyId())
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  readonly competencyOptions = computed(() => {
    const set = new Set<string>([this.competency(), todayCompetency(), ...this.payroll.knownCompetencies()]);
    return [...set].sort((a, b) => b.localeCompare(a));
  });

  readonly cycle = computed(() => {
    const competency = this.competency();
    const period = this.payroll.periodFor(competency);
    if (period) {
      return {
        period,
        startsOn: period.startsOn,
        endsOn: period.endsOn,
        closeOn: period.closeOn ?? null,
        businessDays: period.businessDays,
        sundays: period.sundays,
        holidays: period.holidays,
        derived: false,
      };
    }
    const bounds = monthBounds(competency);
    return {
      period: null,
      startsOn: bounds.startsOn,
      endsOn: bounds.endsOn,
      closeOn: null,
      businessDays: bounds.businessDays,
      sundays: bounds.sundays,
      holidays: 0,
      derived: true,
    };
  });

  readonly rows = computed<TimeRow[]>(() => {
    const competency = this.competency();
    const projectId = this.projectId();
    if (!projectId) return [];
    const query = normalize(this.search());
    return this.payroll
      .assignmentsOf(projectId, competency)
      .map((assignment) => {
        const employee = this.db().employees.find((row) => row.id === assignment.employeeId) ?? null;
        const record = this.payroll.timeFor(assignment.id, competency) ?? null;
        return { assignment, employee, record, overtimeMinutes: this.overtimeTotal(record) };
      })
      .filter((row) => {
        if (query === '') return true;
        const haystack = [row.employee?.fullName ?? '', row.employee?.registration ?? ''].map((value) => normalize(value));
        return haystack.some((value) => value.includes(query));
      })
      .sort((a, b) => (a.employee?.fullName ?? '').localeCompare(b.employee?.fullName ?? ''));
  });

  readonly apuradoCount = computed(() => {
    const projectId = this.projectId();
    if (!projectId) return 0;
    return this.payroll.assignmentsOf(projectId, this.competency()).length;
  });

  readonly kpis = computed(() => {
    let lateMinutes = 0;
    let overtimeMinutes = 0;
    let grantedMinutes = 0;
    let sickMinutes = 0;
    let absenceMinutes = 0;
    let workedDays = 0;
    let missing = 0;
    let overtimeEvents = 0;
    for (const row of this.rows()) {
      if (!row.record) {
        missing += 1;
        continue;
      }
      lateMinutes += row.record.lateMinutes;
      overtimeMinutes += row.overtimeMinutes;
      overtimeEvents += row.record.overtimes.length;
      grantedMinutes += row.record.grantedMinutes;
      sickMinutes += row.record.sickMinutes;
      absenceMinutes += row.record.absenceMinutes;
      workedDays += row.record.workedDays;
    }
    return {
      lateMinutes,
      overtimeMinutes,
      grantedMinutes,
      sickMinutes,
      absenceMinutes,
      workedDays,
      overtimeEvents,
      missing,
      pointed: this.rows().length - missing,
    };
  });

  /** Apontamentos que carregam observação ou vieram do ponto eletrônico — a divergência fica visível. */
  readonly divergences = computed<Divergence[]>(() => {
    const mirrorMinutes = parseDuration(TIME_MIRROR_SAMPLE.late) ?? 0;
    const list: Divergence[] = [];
    for (const row of this.rows()) {
      const record = row.record;
      if (!record) continue;
      if (!record.note && record.source !== 'ponto_eletronico') continue;
      list.push({
        assignmentId: row.assignment.id,
        employee: row.employee?.fullName ?? 'Funcionário removido',
        registration: row.employee?.registration ?? '—',
        source: record.source,
        note: record.note ?? null,
        lateMinutes: record.lateMinutes,
        mirrorMinutes,
        deltaMinutes: mirrorMinutes - record.lateMinutes,
      });
    }
    return list;
  });

  /** Prévia viva: o rascunho da tela passa pelo mesmo motor que gera a folha. */
  readonly impact = computed<Impact | null>(() => {
    this.formTick();
    const form = this.form;
    if (!form) return null;
    const preview = this.payroll.preview(form.assignmentId, this.competency());
    if (!preview) return null;
    const record = this.buildRecord(form.periodId);
    return {
      record,
      parameters: preview.parameters,
      employee: preview.employee,
      project: preview.project.name,
      saved: preview.timeRecord ?? null,
      calculation: calculatePayroll(preview.parameters, this.payroll.toSummary(record)),
    };
  });

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
    if (!this.projectId()) {
      const first = this.projects().find((project) => project.status === 'active') ?? this.projects()[0];
      this.projectId.set(first?.id ?? '');
    }
  }

  // --------------------------------------------------------------- filtros

  setCompetency(value: unknown): void {
    const competency = String(value ?? '').trim();
    if (!/^\d{4}-\d{2}$/.test(competency)) return;
    this.competency.set(competency);
  }

  sourceOptions(): { value: TimeSource; label: string }[] {
    return SOURCE_COLUMNS;
  }

  overtimeKinds(): { value: OvertimeKind; label: string }[] {
    return OVERTIME_OPTIONS;
  }

  projectName(): string {
    return this.db().projects.find((project) => project.id === this.projectId())?.name ?? 'Sem projeto';
  }

  str(value: number): string {
    return String(value);
  }

  minLabel(minutes: number): string {
    return `${this.str(minutes)} min`;
  }

  sourceLabel(source: TimeSource): string {
    return SOURCE_LABELS[source];
  }

  factorOf(sundays: number, businessDays: number): string {
    return businessDays > 0 ? (sundays / businessDays).toFixed(4) : 'sem dias úteis';
  }

  projectedOf(record: TimeRecord): number {
    return record.projection?.enabled ? record.projection.projectedMinutes : 0;
  }

  overtimeTotal(record: TimeRecord | null): number {
    if (!record) return 0;
    return record.overtimes.reduce((acc, entry) => acc + entry.minutes, 0);
  }

  mirrorLateMinutes(): number {
    return parseDuration(TIME_MIRROR_SAMPLE.late) ?? 0;
  }

  // --------------------------------------------------------------- ciclo

  async createPeriod(): Promise<void> {
    this.busy = true;
    try {
      const period = await this.payroll.ensurePeriod(this.competency());
      this.toast.success(`Período ${period.competency} cadastrado de ${period.startsOn} a ${period.endsOn} (monthBounds).`);
      this.openCycleEdit();
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao cadastrar o período.');
    } finally {
      this.busy = false;
    }
  }

  openCycleEdit(): void {
    const cycle = this.cycle();
    this.cycleForm = {
      startsOn: cycle.startsOn,
      endsOn: cycle.endsOn,
      closeOn: cycle.closeOn ?? '',
      businessDays: cycle.businessDays,
      sundays: cycle.sundays,
      holidays: cycle.holidays,
    };
  }

  setCycleBusinessDays(value: unknown): void {
    if (this.cycleForm) this.cycleForm.businessDays = toInt(value);
  }

  setCycleSundays(value: unknown): void {
    if (this.cycleForm) this.cycleForm.sundays = toInt(value);
  }

  setCycleHolidays(value: unknown): void {
    if (this.cycleForm) this.cycleForm.holidays = toInt(value);
  }

  cycleValid(): boolean {
    const form = this.cycleForm;
    return !!form && form.startsOn !== '' && form.endsOn !== '' && form.startsOn <= form.endsOn && form.businessDays > 0;
  }

  cycleError(): string | null {
    const form = this.cycleForm;
    if (!form) return null;
    if (form.startsOn === '' || form.endsOn === '') return 'Informe início e fim do ciclo.';
    if (form.startsOn > form.endsOn) return 'O fim do ciclo não pode ser anterior ao início.';
    if (form.businessDays <= 0) return 'Dias úteis do ciclo precisam ser maiores que zero: eles compõem o fator de DSR.';
    return null;
  }

  async saveCycle(): Promise<void> {
    const form = this.cycleForm;
    const period = this.payroll.periodFor(this.competency());
    if (!form || !period || !this.cycleValid()) return;
    this.busy = true;
    try {
      const next: PayrollPeriod = {
        ...period,
        startsOn: form.startsOn,
        endsOn: form.endsOn,
        closeOn: form.closeOn === '' ? null : form.closeOn,
        businessDays: form.businessDays,
        sundays: form.sundays,
        holidays: form.holidays,
      };
      await this.data.save('periods', next);
      this.toast.success(`Ciclo ${next.startsOn} → ${next.endsOn} salvo com fechamento em ${next.closeOn ?? '—'}.`);
      this.cycleForm = null;
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao salvar o ciclo.');
    } finally {
      this.busy = false;
    }
  }

  // --------------------------------------------------------------- apontamento

  openPoint(row: TimeRow): void {
    const competency = this.competency();
    const period = this.payroll.periodFor(competency);
    this.form = row.record
      ? timeFormOf(row.record)
      : blankTimeForm(row.assignment.id, period?.id ?? '');
    this.touch();
  }

  closeForm(): void {
    this.form = null;
    this.touch();
  }

  formAssignment(): Assignment {
    const form = this.form;
    const found = this.db().assignments.find((assignment) => assignment.id === form?.assignmentId);
    return found ?? { id: '', projectId: '', employeeId: '', startsOn: '', isActive: false };
  }

  formEmployee(): Employee | null {
    const assignment = this.formAssignment();
    return this.db().employees.find((employee) => employee.id === assignment.employeeId) ?? null;
  }

  private touch(): void {
    this.formTick.update((tick) => tick + 1);
  }

  isDurationValid(value: string): boolean {
    return DURATION_RE.test(String(value ?? '').trim());
  }

  durationInvalid(field: DurationField): boolean {
    const form = this.form;
    return !!form && !this.isDurationValid(form[field]);
  }

  durationErrors(): DurationField[] {
    const fields: DurationField[] = ['normalText', 'workedText', 'lateText', 'absenceText', 'grantedText', 'sickText'];
    return fields.filter((field) => this.durationInvalid(field));
  }

  durationLabel(field: DurationField): string {
    switch (field) {
      case 'normalText':
        return 'Horas normais';
      case 'workedText':
        return 'Horas trabalhadas';
      case 'lateText':
        return 'Atrasos';
      case 'absenceText':
        return 'Faltas';
      case 'grantedText':
        return 'Horas abonadas';
      case 'sickText':
        return 'Atestado';
    }
  }

  minutesOf(field: DurationField): number {
    const form = this.form;
    if (!form) return 0;
    return parseDuration(form[field]) ?? 0;
  }

  setDuration(field: DurationField, value: unknown): void {
    if (!this.form) return;
    this.form[field] = String(value ?? '');
    this.touch();
  }

  setNumber(field: NumberField, value: unknown): void {
    const form = this.form;
    if (!form) return;
    const next = toInt(value);
    switch (field) {
      case 'workedDays':
        form.workedDays = next;
        break;
      case 'absenceDays':
        form.absenceDays = next;
        break;
      case 'dsrSundays':
        form.dsrSundays = next;
        break;
      case 'dsrBusinessDays':
        form.dsrBusinessDays = next;
        break;
      case 'remainingBusinessDays':
        form.remainingBusinessDays = next;
        break;
    }
    this.touch();
  }

  setSource(value: unknown): void {
    if (!this.form) return;
    this.form.source = String(value) as TimeSource;
    this.touch();
  }

  addOvertime(): void {
    if (!this.form) return;
    this.form.overtimes.push({
      id: crypto.randomUUID(),
      kind: 'normal',
      label: 'Hora extra 100%',
      minutesText: '0:00',
      multiplier: 2,
      appliesDsr: true,
    });
    this.touch();
  }

  removeOvertime(id: string): void {
    if (!this.form) return;
    this.form.overtimes = this.form.overtimes.filter((entry) => entry.id !== id);
    this.touch();
  }

  setOvertime(id: string, patch: Partial<OvertimeForm>): void {
    const entry = this.form?.overtimes.find((row) => row.id === id);
    if (!entry) return;
    Object.assign(entry, patch);
    this.touch();
  }

  toMultiplier(value: unknown): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  overtimeMinutesOf(entry: OvertimeForm): number {
    return parseDuration(entry.minutesText) ?? 0;
  }

  /** HE = minutos / 60 × valor-hora × multiplicador, exatamente como o motor monta a rubrica. */
  overtimeValue(entry: OvertimeForm): number {
    const hourlyRate = this.impact()?.calculation.hourlyRate ?? 0;
    return Math.round(((this.overtimeMinutesOf(entry) / 60) * hourlyRate * entry.multiplier) * 100) / 100;
  }

  formOvertimeTotal(): number {
    const form = this.form;
    if (!form) return 0;
    return Math.round(form.overtimes.reduce((acc, entry) => acc + this.overtimeValue(entry), 0) * 100) / 100;
  }

  formMinutesTotal(): number {
    const form = this.form;
    if (!form) return 0;
    return form.overtimes.reduce((acc, entry) => acc + this.overtimeMinutesOf(entry), 0);
  }

  additionalLabel(multiplier: number): string {
    return `${Math.round((multiplier - 1) * 100)}%`;
  }

  dsrFactorValue(): number | null {
    const form = this.form;
    if (!form || form.dsrBusinessDays <= 0) return null;
    return form.dsrSundays / form.dsrBusinessDays;
  }

  dsrFactorText(): string {
    const factor = this.dsrFactorValue();
    return factor === null ? 'divisão indefinida' : factor.toFixed(4);
  }

  dsrModeText(): string {
    const parameters = this.impact()?.parameters;
    if (!parameters) return '—';
    return parameters.dsrMode === 'calendar' ? 'modo calendário' : 'fator fixo do parâmetro';
  }

  dsrModeNote(): string {
    const parameters = this.impact()?.parameters;
    if (!parameters) return '';
    if (parameters.dsrMode === 'calendar') {
      return `No modo calendário o motor usa ${this.dsrFactorText()} = domingos ÷ dias úteis do apontamento.`;
    }
    const factor = parameters.dsrFactor;
    return `O motor está usando o fator do parâmetro (${factor === null ? 'null → sem DSR, gera alerta dsr_pending' : this.str4(factor)}); os campos de domingo/dia útil só valem quando o modo é calendário.`;
  }

  private str4(value: number): string {
    return value.toFixed(4);
  }

  projectedMinutes(): number {
    const form = this.form;
    if (!form || !form.projectionEnabled) return 0;
    return projectMinutes(this.minutesOf('lateText'), form.workedDays, form.remainingBusinessDays);
  }

  projectedText(): string {
    return formatDuration(this.projectedMinutes());
  }

  setProjection(value: unknown): void {
    if (!this.form) return;
    this.form.projectionEnabled = !!value;
    this.touch();
  }

  lateMultiplier(): number {
    return this.impact()?.parameters.lateMultiplier ?? 1;
  }

  rateText(result: Impact): string {
    const parameters = result.parameters;
    const basis = parameters.hourlyRateBasis === 'paid' ? result.calculation.baseSalary : parameters.monthlySalary;
    return `${basis.toFixed(2)} ÷ ${parameters.hourDivisor} = ${result.calculation.hourlyRate.toFixed(6)}`;
  }

  timeItems(result: Impact): CalculationItem[] {
    return result.calculation.items.filter((item) => TIME_CODES.has(item.code) || item.code.startsWith('HE_'));
  }

  errors(): string[] {
    const form = this.form;
    if (!form) return [];
    const list: string[] = [];
    if (this.durationErrors().length > 0) list.push('Durações inválidas: o formato aceito é H:MM ou HH:MM (ex.: 11:47, 114:51).');
    if (!this.formEmployee()) list.push('O funcionário deste vínculo não está mais no cadastro: resolva antes de apontar.');
    if (form.overtimes.some((entry) => !this.isDurationValid(entry.minutesText))) {
      list.push('Hora extra com minutos inválidos: informe HH:MM em cada evento.');
    }
    if (form.overtimes.some((entry) => !(entry.multiplier > 0))) {
      list.push('Multiplicador de hora extra deve ser maior que zero: sem ele a rubrica não tem base.');
    }
    if (form.projectionEnabled && form.workedDays <= 0) {
      list.push('Projeção ligada sem dias trabalhados: a média por dia útil ficaria indefinida (divisão por zero).');
    }
    return list;
  }

  canSave(): boolean {
    return this.form !== null && this.errors().length === 0;
  }

  buildRecord(periodId: string): TimeRecord {
    const form = this.form;
    if (!form) throw new Error('Sem formulário de apontamento aberto.');
    return {
      id: form.recordId,
      assignmentId: form.assignmentId,
      periodId,
      normalMinutes: this.minutesOf('normalText'),
      workedMinutes: this.minutesOf('workedText'),
      lateMinutes: this.minutesOf('lateText'),
      absenceMinutes: this.minutesOf('absenceText'),
      absenceDays: form.absenceDays,
      grantedMinutes: this.minutesOf('grantedText'),
      sickMinutes: this.minutesOf('sickText'),
      workedDays: form.workedDays,
      dsrSundays: form.dsrSundays,
      dsrBusinessDays: form.dsrBusinessDays,
      overtimes: form.overtimes.map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        label: text(entry.label) ?? OVERTIME_KIND_LABELS[entry.kind],
        minutes: this.overtimeMinutesOf(entry),
        multiplier: entry.multiplier,
        appliesDsr: entry.appliesDsr,
      })),
      projection: form.projectionEnabled
        ? { enabled: true, remainingBusinessDays: form.remainingBusinessDays, projectedMinutes: this.projectedMinutes() }
        : { enabled: false, remainingBusinessDays: 0, projectedMinutes: 0 },
      source: form.source,
      note: text(form.note),
    };
  }

  async saveForm(): Promise<void> {
    const form = this.form;
    if (!form || !this.canSave()) return;
    this.busy = true;
    try {
      const period = await this.payroll.ensurePeriod(this.competency());
      const record = this.buildRecord(period.id);
      await this.data.save('timeRecords', record);
      const name = this.formEmployee()?.fullName ?? 'funcionário';
      this.toast.success(
        `Apontamento de ${name} salvo: atrasos ${formatDuration(record.lateMinutes)}, HE ${formatDuration(
          this.overtimeTotal(record),
        )}, projeção ${record.projection?.enabled ? 'ligada' : 'desligada'}.`,
      );
      this.form = null;
      this.touch();
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao gravar o apontamento.');
    } finally {
      this.busy = false;
    }
  }

  // --------------------------------------------------------------- ações em lote

  /** Copia o apontamento do mesmo vínculo na competência anterior, só para quem ainda não tem registro. */
  async copyFromPrevious(): Promise<void> {
    if (!this.projectId()) {
      this.toast.error('Selecione o projeto antes de copiar o apontamento.');
      return;
    }
    const competency = this.competency();
    const origin = shiftCompetency(competency, -1);
    const missing = this.payroll
      .assignmentsOf(this.projectId(), competency)
      .filter((assignment) => !this.payroll.timeFor(assignment.id, competency));
    if (missing.length === 0) {
      this.toast.info(`Todos os ${this.apuradoCount()} vínculo(s) deste projeto já têm apontamento em ${competency}.`);
      return;
    }

    this.busy = true;
    try {
      const period = await this.payroll.ensurePeriod(competency);
      const clones: TimeRecord[] = [];
      for (const assignment of missing) {
        const previous = this.payroll.timeFor(assignment.id, origin);
        if (!previous) continue;
        clones.push({
          ...previous,
          id: crypto.randomUUID(),
          assignmentId: assignment.id,
          periodId: period.id,
          overtimes: previous.overtimes.map((entry) => ({ ...entry, id: crypto.randomUUID() })),
          projection: previous.projection ? { ...previous.projection } : null,
          note: previous.note
            ? `${previous.note} · copiado do apontamento de ${origin}`
            : `Copiado do apontamento de ${origin} (${formatDuration(previous.lateMinutes)} de atraso).`,
        });
      }
      if (clones.length === 0) {
        this.toast.error(`Nada para copiar: ${origin} não tem apontamento para estes ${missing.length} vínculo(s).`);
        return;
      }
      await this.data.saveMany('timeRecords', clones);
      this.toast.success(`${clones.length} apontamento(s) copiado(s) de ${origin}. Confira os atrasos antes de fechar.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao copiar o apontamento do mês anterior.');
    } finally {
      this.busy = false;
    }
  }

  exportMirror(): void {
    const competency = this.competency();
    const cycle = this.cycle();
    const project = this.projectName();
    const rows = this.rows().map((row) => {
      const record = row.record;
      const factor = record && record.dsrBusinessDays > 0 ? Number((record.dsrSundays / record.dsrBusinessDays).toFixed(6)) : null;
      return {
        registration: row.employee?.registration ?? '',
        employee: row.employee?.fullName ?? 'Funcionário removido',
        role: row.employee?.roleTitle ?? row.assignment.jobFunction ?? '',
        project,
        competency,
        cycle: `${cycle.startsOn} / ${cycle.endsOn}`,
        normal: record ? formatDuration(record.normalMinutes) : '',
        worked: record ? formatDuration(record.workedMinutes) : '',
        late: record ? formatDuration(record.lateMinutes) : '',
        lateMinutes: record?.lateMinutes ?? 0,
        projected: record ? formatDuration(this.projectedOf(record)) : '',
        absence: record ? formatDuration(record.absenceMinutes) : '',
        absenceDays: record?.absenceDays ?? 0,
        granted: record ? formatDuration(record.grantedMinutes) : '',
        sick: record ? formatDuration(record.sickMinutes) : '',
        workedDays: record?.workedDays ?? 0,
        overtime: formatDuration(row.overtimeMinutes),
        overtimeMinutes: row.overtimeMinutes,
        overtimeDetail:
          record?.overtimes.map((entry) => `${formatDuration(entry.minutes)} × ${entry.multiplier} (${this.additionalLabel(entry.multiplier)})`) ??
          [],
        dsrSundays: record?.dsrSundays ?? 0,
        dsrBusinessDays: record?.dsrBusinessDays ?? 0,
        dsrFactor: factor,
        source: record ? SOURCE_LABELS[record.source] : 'sem apontamento',
        note: record?.note ?? '',
      };
    });

    const detail = rows.map((row) => ({ ...row, overtimeDetail: row.overtimeDetail.join(' + ') }));
    this.excel.export({
      filename: `olerite-espelho-ponto-${competency}.xlsx`,
      sheets: [
        {
          name: 'Espelho de ponto',
          columns: MIRROR_COLUMNS,
          rows: detail,
          note:
            `Espelho de ponto ${project} · ${competency} · ciclo ${cycle.startsOn} a ${cycle.endsOn} · fechamento ` +
            `${cycle.closeOn ?? 'não cadastrado'} · ${cycle.businessDays} dias úteis e ${cycle.sundays} domingos. ` +
            `Durações em HH:MM; colunas "(min)" são o inteiro armazenado. Referência do documento: ciclo ` +
            `${TIME_MIRROR_SAMPLE.period}, fechamento ${TIME_MIRROR_SAMPLE.closeOn}, atrasos ${TIME_MIRROR_SAMPLE.late} ` +
            `(${this.minLabel(this.mirrorLateMinutes())}) contra o valor de referência de outubro com 01:20 — divergência mantida nas observações.`,
        },
      ],
    });
    this.toast.success(`Espelho com ${detail.length} linha(s) exportado.`);
  }
}
