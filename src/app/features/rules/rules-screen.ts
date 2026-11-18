import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService } from '../../core/data/payroll.service';
import { todayCompetency } from '../../core/payroll/calendar';
import {
  PAYROLL_STEPS,
  collectParameters,
  orderedSets,
  parameterSources,
  progressiveContribution,
  resolveParameters,
  setAppliesTo,
} from '../../core/payroll/engine';
import {
  OBSERVED_INSS_BRACKETS,
  OBSERVED_PARAMETERS,
  UNKNOWN_RULES,
} from '../../core/payroll/parameter-defaults';
import type {
  Assignment,
  Employee,
  InssBracket,
  ParameterOrigin,
  ParameterSet,
  PayrollParameters,
  Project,
  RubricCalcType,
  RubricTemplate,
  ScopeLevel,
} from '../../core/domain/models';
import { ORIGIN_LABELS, SCOPE_LABELS } from '../../core/domain/models';
import type { MoneyRounding } from '../../core/payroll/money';
import { ToastService } from '../../shared/notifications/toast.service';
import {
  EmptyStateComponent,
  ModalComponent,
  ModalFooterDirective,
  OriginChipComponent,
  PageHeaderComponent,
  StatCardComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { BrlPipe, CompetencyPipe } from '../../shared/pipes/format.pipes';

/**
 * Tela de regras e parâmetros.
 *
 * Premissa da produto: as regras oficiais não existem. O que há são hipóteses que
 * reproduzem os três recibos analisados, cada uma editável e marcada com a origem.
 * Por isso toda linha desta tela precisa dizer QUEM definiu o valor e DE ONDE ele veio.
 */

type FieldKind = 'number' | 'nullable' | 'option' | 'brackets' | 'rounding' | 'list';
type TabKey = 'current' | 'sets' | 'inss' | 'pending';

/** Descrição de um campo de `PayrollParameters` para a auditoria e para o editor de overrides. */
interface FieldSpec {
  key: keyof PayrollParameters;
  label: string;
  kind: FieldKind;
  /** Entra no editor de overrides do conjunto. */
  editable: boolean;
  /** `null` é um valor legítimo (desliga a rubrica) em vez de "campo em branco". */
  nullable: boolean;
  unit: string;
  options: readonly string[];
  optionLabels: Record<string, string>;
  hint: string;
}

/** Estado de uma linha do editor de overrides — a linha só entra no conjunto se `applied`. */
interface OverrideRow {
  key: keyof PayrollParameters;
  label: string;
  kind: FieldKind;
  nullable: boolean;
  unit: string;
  options: readonly string[];
  optionLabels: Record<string, string>;
  hint: string;
  applied: boolean;
  num: number | null;
  option: string;
  origin: ParameterOrigin;
}

interface ParameterSetForm {
  id: string | null;
  scope: ScopeLevel;
  scopeId: string;
  name: string;
  competencyFrom: string;
  competencyTo: string;
  priority: number | null;
  notes: string;
  rows: OverrideRow[];
}

interface RubricForm {
  id: string | null;
  code: string;
  description: string;
  scope: ScopeLevel;
  scopeId: string;
  nature: 'earning' | 'deduction' | 'informative';
  calcType: RubricCalcType;
  amount: number | null;
  percent: number | null;
  inss: boolean;
  irrf: boolean;
  fgts: boolean;
  source: ParameterOrigin;
  orderIndex: number | null;
  isActive: boolean;
}

/** Linha da tabela de INSS durante a edição (campos numéricos podem estar vazios). */
interface InssRowForm {
  from: number | null;
  to: number | null;
  rate: number | null;
  rounding: MoneyRounding;
}

interface AuditRow {
  key: keyof PayrollParameters;
  label: string;
  display: string;
  origin: ParameterOrigin;
  note: string;
  definedBy: string | null;
  definedScope: ScopeLevel | null;
}

const ROUNDING_LABELS: Record<MoneyRounding, string> = { truncate: 'truncar centavos', round: 'arredondar' };

const MONEY_KEYS: string[] = [
  'monthlySalary',
  'vrAmount',
  'vrReimbursement',
  'bonusAmount',
  'irrfBase',
  'irrfAmount',
  'advanceAmount',
];

const AUDIT_FIELDS: FieldSpec[] = [
  {
    key: 'monthlySalary',
    label: 'Salário-base mensal',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'Valor cheio do mês, antes da proporcionalidade. Nos recibos é R$ 1.621,00.',
  },
  {
    key: 'proportionalityDivisor',
    label: 'Divisor de proporcionalidade',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: 'dias',
    options: [],
    optionLabels: {},
    hint: 'Denominador do mês parcial. 30 é inferência de um único recibo.',
  },
  {
    key: 'payableDays',
    label: 'Dias pagáveis',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: 'dias',
    options: [],
    optionLabels: {},
    hint: 'Quando é menor que o divisor, o motor calcula salário proporcional.',
  },
  {
    key: 'hourDivisor',
    label: 'Divisor de horas',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: 'horas/mês',
    options: [],
    optionLabels: {},
    hint: '180 vem da especificação; a aplicação a outras jornadas não está comprovada.',
  },
  {
    key: 'hourlyRateBasis',
    label: 'Base do valor-hora',
    kind: 'option',
    editable: true,
    nullable: false,
    unit: '',
    options: ['monthly', 'paid'],
    optionLabels: { monthly: 'salário mensal cheio', paid: 'salário efetivamente pago' },
    hint: 'Muda o resultado em mês parcial: a escolha é hipótese, não regra.',
  },
  {
    key: 'lateMultiplier',
    label: 'Multiplicador de atraso',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: '×',
    options: [],
    optionLabels: {},
    hint: '1 = desconta o valor-hora cheio. Não há documento que fixe outro valor.',
  },
  {
    key: 'dsrFactor',
    label: 'Fator de DSR sobre hora extra',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: '',
    options: [],
    optionLabels: {},
    hint: '0,25 reproduz setembro. Em branco desliga a rubrica de DSR.',
  },
  {
    key: 'dsrMode',
    label: 'Modo do DSR',
    kind: 'option',
    editable: true,
    nullable: false,
    unit: '',
    options: ['manual', 'calendar'],
    optionLabels: { manual: 'fator informado', calendar: 'domingos / dias úteis do ciclo' },
    hint: 'A fórmula por calendário é hipótese; o fator fixo é o que bate com o recibo.',
  },
  {
    key: 'vtPercent',
    label: 'VT — percentual sobre o salário pago',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: '%',
    options: [],
    optionLabels: {},
    hint: '6% reproduz os três recibos; custo efetivo e limite legal não estão provados.',
  },
  {
    key: 'vtRounding',
    label: 'VT — tratamento de centavos',
    kind: 'option',
    editable: true,
    nullable: false,
    unit: '',
    options: ['truncate', 'round'],
    optionLabels: ROUNDING_LABELS,
    hint: 'Truncar é o que aparece nos recibos; arredondar muda o valor final.',
  },
  {
    key: 'vrAmount',
    label: 'VR — valor descontado por competência',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'Sem fórmula comprovada: entra como valor informado. Em branco = não desconto.',
  },
  {
    key: 'vrReimbursement',
    label: 'VR patronal devolvido ao funcionário',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'Aparece em outubro; a regra que o gera ainda é hipótese.',
  },
  {
    key: 'bonusAmount',
    label: 'Bônus por competência',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'Lançamento manual: nenhum documento define como o bônus é calculado.',
  },
  {
    key: 'inssBrackets',
    label: 'Tabela progressiva de INSS',
    kind: 'brackets',
    editable: false,
    nullable: false,
    unit: 'faixas',
    options: [],
    optionLabels: {},
    hint: 'Edite na aba “Tabela INSS”. Só as duas primeiras faixas são comprovadas.',
  },
  {
    key: 'inssRounding',
    label: 'INSS — tratamento de centavos',
    kind: 'rounding',
    editable: false,
    nullable: false,
    unit: '',
    options: ['truncate', 'round'],
    optionLabels: ROUNDING_LABELS,
    hint: 'Truncar por faixa é o que reproduz os recibos.',
  },
  {
    key: 'fgtsPercent',
    label: 'FGTS — percentual',
    kind: 'number',
    editable: true,
    nullable: false,
    unit: '%',
    options: [],
    optionLabels: {},
    hint: '8% informado na especificação; base é a mesma do INSS.',
  },
  {
    key: 'fgtsRounding',
    label: 'FGTS — tratamento de centavos',
    kind: 'option',
    editable: true,
    nullable: false,
    unit: '',
    options: ['truncate', 'round'],
    optionLabels: ROUNDING_LABELS,
    hint: 'Em outubro truncar dá R$ 136,95 e arredondar daria R$ 136,96.',
  },
  {
    key: 'irrfBase',
    label: 'Base de IRRF informada',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'A fórmula da base não é dedutível dos recibos: informe o valor ou deixe em branco.',
  },
  {
    key: 'irrfAmount',
    label: 'IRRF retido',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'Entra importado/manual — o motor não calcula imposto de renda.',
  },
  {
    key: 'advanceAmount',
    label: 'Adiantamento / valores entregues ao funcionário',
    kind: 'nullable',
    editable: true,
    nullable: true,
    unit: 'R$',
    options: [],
    optionLabels: {},
    hint: 'No recibo de agosto aparece “valores entregues a maior”. Nada é presumido.',
  },
  {
    key: 'otherEarnings',
    label: 'Outros vencimentos lançados',
    kind: 'list',
    editable: false,
    nullable: false,
    unit: 'lançamento(s)',
    options: [],
    optionLabels: {},
    hint: 'Lista livre por competência; o padrão é vazio, nunca preenchido automaticamente.',
  },
  {
    key: 'otherDeductions',
    label: 'Outros descontos lançados',
    kind: 'list',
    editable: false,
    nullable: false,
    unit: 'lançamento(s)',
    options: [],
    optionLabels: {},
    hint: 'Lista livre por competência; o padrão é vazio, nunca preenchido automaticamente.',
  },
];

/** Campos que entram no editor de overrides do conjunto de parâmetros. */
const EDITABLE_FIELDS: FieldSpec[] = AUDIT_FIELDS.filter((field) => field.editable);

const ORIGIN_VALUES = Object.keys(ORIGIN_LABELS) as ParameterOrigin[];
const ORIGIN_OPTIONS = ORIGIN_VALUES.map((value) => ({ value, label: ORIGIN_LABELS[value] }));
const SCOPE_VALUES = Object.keys(SCOPE_LABELS) as ScopeLevel[];

/** Espelha a ordenação de `resolveParameters` (empresa → projeto → funcionário → alocação, depois `priority`). */
const SCOPE_WEIGHT: Record<ScopeLevel, number> = { company: 0, project: 1, employee: 2, assignment: 3 };

const NATURE_LABELS: Record<'earning' | 'deduction' | 'informative', string> = {
  earning: 'Vencimento',
  deduction: 'Desconto',
  informative: 'Informativo',
};

const CALC_TYPE_LABELS: Record<RubricCalcType, string> = {
  fixed: 'Valor fixo por competência',
  percent_salary: 'Percentual sobre o salário',
  percent_base: 'Percentual sobre a base',
  minutes_x_rate: 'Minutos × valor-hora',
  imported: 'Importado da planilha',
};

const INSS_NAME = 'Tabela INSS da empresa';

function money(value: number): string {
  return value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function plain(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function optionalText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function blankRow(field: FieldSpec): OverrideRow {
  return {
    key: field.key,
    label: field.label,
    kind: field.kind,
    nullable: field.nullable,
    unit: field.unit,
    options: field.options,
    optionLabels: field.optionLabels,
    hint: field.hint,
    applied: false,
    num: null,
    option: field.options.length ? String(field.options[0]) : '',
    origin: 'manual',
  };
}

function blankSetForm(): ParameterSetForm {
  return {
    id: null,
    scope: 'company',
    scopeId: '',
    name: '',
    competencyFrom: '',
    competencyTo: '',
    priority: 100,
    notes: '',
    rows: EDITABLE_FIELDS.map(blankRow),
  };
}

function blankRubricForm(): RubricForm {
  return {
    id: null,
    code: '',
    description: '',
    scope: 'company',
    scopeId: '',
    nature: 'earning',
    calcType: 'fixed',
    amount: null,
    percent: null,
    inss: true,
    irrf: true,
    fgts: true,
    source: 'manual',
    orderIndex: 100,
    isActive: true,
  };
}

function blankInssRow(previous: InssRowForm | null): InssRowForm {
  const start = previous ? (previous.to ?? previous.from ?? 0) : 0;
  return { from: start, to: null, rate: 0, rounding: 'truncate' };
}

function rowsFromBrackets(brackets: InssBracket[]): InssRowForm[] {
  if (!brackets.length) return [{ from: 0, to: null, rate: 0, rounding: 'truncate' }];
  return brackets.map((bracket) => ({
    from: bracket.from,
    to: bracket.to,
    rate: bracket.rate,
    rounding: bracket.rounding,
  }));
}

@Component({
  selector: 'olerite-rules-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    ModalComponent,
    ModalFooterDirective,
    EmptyStateComponent,
    OriginChipComponent,
    StatCardComponent,
    IconComponent,
    BrlPipe,
    CompetencyPipe,
  ],
  styles: [
    `
      .toolbar {
        display: flex;
        align-items: flex-end;
        gap: 12px;
        flex-wrap: wrap;
      }
      .scope-step {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .chevron {
        transition: transform 0.15s ease;
      }
      .chevron[data-open='true'] {
        transform: rotate(90deg);
      }
      .row-key {
        color: var(--muted);
        font-size: 0.72rem;
      }
      .cell-label {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .editor-table td {
        vertical-align: top;
      }
      .editor-table .input,
      .editor-table .select {
        padding: 6px 9px;
        font-size: 0.84rem;
      }
      .inss-cell {
        min-width: 120px;
      }
      .steps-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin: 0;
        padding: 0;
        list-style: none;
        counter-reset: step;
      }
      .steps-list > li {
        display: flex;
        gap: 10px;
        align-items: baseline;
        font-size: 0.86rem;
        padding: 5px 0;
        border-bottom: 1px dashed var(--line);
      }
      .steps-list > li:last-child {
        border-bottom: none;
      }
      .step-no {
        font-family: var(--mono);
        font-size: 0.76rem;
        color: var(--brand-700);
        min-width: 22px;
      }
      .mini {
        padding: 2px 7px;
        font-size: 0.68rem;
      }
      .trace-line {
        display: flex;
        justify-content: space-between;
        gap: 12px;
        font-size: 0.84rem;
        padding: 5px 0;
        border-bottom: 1px solid var(--line);
      }
      .trace-line:last-child {
        border-bottom: none;
      }
    `,
  ],
  template: `
    <olerite-page-header
      title="Regras e parâmetros"
      icon="regras"
      eyebrow="Hipóteses documentadas"
      description="As regras oficiais de folha ainda não existem. O que está aqui são hipóteses que reproduzem os recibos de ago/set/out 2026 — cada valor é editável e carrega a sua origem."
    >
      <div class="row wrap" oleriteHeaderActions>
        <button type="button" class="btn" (click)="openNewSet()">
          <olerite-icon name="mais" [size]="15" />
          Novo conjunto
        </button>
        <button type="button" class="btn btn-soft" (click)="openNewRubric()">
          <olerite-icon name="document" [size]="15" />
          Nova rubrica
        </button>
      </div>
    </olerite-page-header>

    <div class="toolbar">
      <label class="field scope-step">
        <span class="field-label">Competência em inspeção</span>
        <input
          class="input"
          type="month"
          style="width:auto"
          [ngModel]="competency()"
          (ngModelChange)="competency.set($event)"
        />
      </label>

      <span class="row wrap scope-step">
        @for (option of competencies(); track option) {
          <button
            type="button"
            class="chip"
            [attr.aria-pressed]="competency() === option"
            (click)="competency.set(option)"
          >
            {{ option | competency }}
          </button>
        }
      </span>

      <label class="field scope-step">
        <span class="field-label">Projeto</span>
        <select class="select" style="width:auto" [ngModel]="projectId()" (ngModelChange)="pickProject($event)">
          <option value="">— sem projeto —</option>
          @for (project of projects(); track project.id) {
            <option [value]="project.id">{{ project.name }}</option>
          }
        </select>
      </label>

      @if (projectId()) {
        <label class="field scope-step">
          <span class="field-label">Funcionário</span>
          <select class="select" style="width:auto" [ngModel]="employeeId()" (ngModelChange)="pickEmployee($event)">
            <option value="">— todos —</option>
            @for (employee of scopedEmployees(); track employee.id) {
              <option [value]="employee.id">{{ employee.fullName }} ({{ employee.registration }})</option>
            }
          </select>
        </label>
      }

      @if (employeeId()) {
        <label class="field scope-step">
          <span class="field-label">Alocação</span>
          <select class="select" style="width:auto" [ngModel]="assignmentId()" (ngModelChange)="assignmentId.set($event)">
            <option value="">— padrão do funcionário —</option>
            @for (assignment of scopedAssignments(); track assignment.id) {
              <option [value]="assignment.id">{{ assignmentLabel(assignment.id) }}</option>
            }
          </select>
        </label>
      }

      @if (projectId() || employeeId() || assignmentId()) {
        <button type="button" class="btn btn-ghost btn-sm" (click)="clearScope()">Limpar escopo</button>
      }

      <span class="hint grow">
        Escopo inspecionado: <span class="mono">{{ competency() }}</span> · {{ scopeSummary() }} · dados em {{ modeLabel() }}
      </span>
    </div>

    <div class="grid grid-4">
      <olerite-stat
        label="Conjuntos na resolução"
        [value]="numText(applicableSets().length)"
        hint="Válidos para a competência e o escopo acima"
        tone="info"
      />
      <olerite-stat
        label="Campos definidos por conjunto"
        [value]="numText(overriddenCount())"
        hint="Rastreados até um conjunto editável"
        tone="success"
      />
      <olerite-stat
        label="Campos só no padrão"
        [value]="numText(defaultCount())"
        hint="Sem dono: valores lidos dos recibos"
        tone="warning"
      />
      <olerite-stat
        label="Regras pendentes"
        [value]="numText(pendingRules().length)"
        hint="Pontos que nenhum documento prova"
        tone="lavender"
      />
    </div>

    <div class="tabs" role="tablist">
      <button type="button" class="tab" role="tab" [attr.aria-selected]="tab() === 'current'" (click)="tab.set('current')">
        Parâmetros vigentes
      </button>
      <button type="button" class="tab" role="tab" [attr.aria-selected]="tab() === 'sets'" (click)="tab.set('sets')">
        Conjuntos de parâmetros
      </button>
      <button type="button" class="tab" role="tab" [attr.aria-selected]="tab() === 'inss'" (click)="tab.set('inss')">
        Tabela INSS
      </button>
      <button type="button" class="tab" role="tab" [attr.aria-selected]="tab() === 'pending'" (click)="tab.set('pending')">
        Regras pendentes
      </button>
    </div>

    @switch (tab()) {
      @case ('current') {
        <section class="card card--pad0">
          <header class="card-header">
            <div>
              <h3>Auditoria dos parâmetros resolvidos</h3>
              <p class="hint">
                Refaz a resolução do motor para este escopo: conjunto algum define um campo quando a linha marca
                “padrão observado”.
              </p>
            </div>
            <span class="badge badge-neutral">somente leitura</span>
          </header>

          <div class="banner banner-info" style="margin: 14px 18px 0">
            <olerite-icon name="relampago" [size]="16" />
            <span>
              Ordem de aplicação: empresa → projeto → funcionário → alocação, desempate por prioridade. O último
              conjunto que define um campo é o que vale no cálculo.
            </span>
          </div>

          <div class="table-wrap scroll-y" style="max-height: 520px; margin-top: 12px">
            <table class="table table-compact">
              <thead>
                <tr>
                  <th>Campo</th>
                  <th>Valor</th>
                  <th>Origem</th>
                  <th>Conjunto que definiu</th>
                  <th>Leitura</th>
                </tr>
              </thead>
              <tbody>
                @for (row of auditRows(); track row.key) {
                  <tr>
                    <td>
                      <div class="cell-label">
                        <span class="strong">{{ row.label }}</span>
                        <span class="mono row-key">{{ row.key }}</span>
                      </div>
                    </td>
                    <td class="num mono strong">{{ row.display }}</td>
                    <td><olerite-origin [origin]="row.origin" /></td>
                    <td>
                      @if (row.definedBy) {
                        <div class="cell-label">
                          <span class="truncate">{{ row.definedBy }}</span>
                          <span class="row wrap" style="gap: 4px">
                            <span class="badge mini" [class]="scopeBadge(row.definedScope)">{{ scopeLabel(row.definedScope) }}</span>
                          </span>
                        </div>
                      } @else {
                        <span class="badge badge-neutral">padrão observado</span>
                      }
                    </td>
                    <td class="tiny muted col-text">{{ row.note }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <footer class="card-footer">
            <button type="button" class="btn btn-ghost btn-sm" (click)="stepsOpen.set(!stepsOpen())">
              <span class="chevron" [attr.data-open]="stepsOpen()">
                <olerite-icon name="seta" [size]="14" />
              </span>
              {{ stepsOpen() ? 'Ocultar' : 'Ver' }} ordem de cálculo do motor ({{ PAYROLL_STEPS.length }} passos)
            </button>
            <p class="hint" style="margin-top: 8px">
              Os passos abaixo são a sequência fixa do motor. Eles não são regra da empresa: a sequência é a que
              reproduz os recibos analisados.
            </p>
          </footer>
        </section>

        @if (stepsOpen()) {
          <section class="card">
            <ol class="steps-list">
              @for (step of PAYROLL_STEPS; track step; let index = $index) {
                <li>
                  <span class="step-no">{{ index + 1 }}</span>
                  <span>{{ step }}</span>
                </li>
              }
            </ol>
          </section>
        }
      }

      @case ('sets') {
        <section class="card card--pad0">
          <header class="card-header">
            <div>
              <h3>Conjuntos de parâmetros válidos em {{ competency() | competency }}</h3>
              <p class="hint">
                {{ sets().length }} de {{ allSets().length }} conjunto(s) na competência. Um conjunto fora da vigência
                não aparece aqui.
              </p>
            </div>
            <div class="row wrap">
              <button
                type="button"
                class="chip"
                [attr.aria-pressed]="setsFilter() === 'all'"
                (click)="setsFilter.set('all')"
              >
                Todos da vigência
              </button>
              <button
                type="button"
                class="chip"
                [attr.aria-pressed]="setsFilter() === 'scope'"
                (click)="setsFilter.set('scope')"
              >
                No escopo inspecionado
              </button>
              <button
                type="button"
                class="chip"
                [attr.aria-pressed]="setsFilter() === 'inss'"
                (click)="setsFilter.set('inss')"
              >
                Com tabela de INSS
              </button>
              <button type="button" class="btn btn-primary btn-sm" (click)="openNewSet()">
                <olerite-icon name="mais" [size]="14" />
                Novo conjunto
              </button>
            </div>
          </header>

          @if (sets().length === 0) {
            <olerite-empty
              icon="◇"
              title="Nenhum conjunto nesta competência"
              description="Sem conjunto, o motor usa apenas o padrão lido dos recibos — nada é presumido em silêncio."
            >
              <button type="button" class="btn btn-soft" (click)="openNewSet()">
                <olerite-icon name="mais" [size]="14" />
                Criar o primeiro conjunto
              </button>
            </olerite-empty>
          } @else {
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th>Conjunto</th>
                    <th>Escopo</th>
                    <th>Alvo</th>
                    <th>Vigência</th>
                    <th class="right">Prioridade</th>
                    <th class="right">Overrides</th>
                    <th>Origens marcadas</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (set of sets(); track set.id) {
                    <tr>
                      <td>
                        <div class="cell-label">
                          <span class="strong">{{ set.name }}</span>
                          @if (set.notes) {
                            <span class="tiny muted truncate">{{ set.notes }}</span>
                          }
                        </div>
                      </td>
                      <td>
                        <div class="row wrap" style="gap: 4px">
                          <span class="badge mini" [class]="scopeBadge(set.scope)">{{ scopeLabel(set.scope) }}</span>
                          @if (inScope(set)) {
                            <span class="badge badge-success mini">no escopo</span>
                          } @else {
                            <span class="badge badge-neutral mini">fora do escopo</span>
                          }
                        </div>
                      </td>
                      <td class="small">{{ scopeName(set) }}</td>
                      <td class="small nowrap">{{ validity(set) }}</td>
                      <td class="right num">{{ set.priority }}</td>
                      <td class="right num">{{ overrideCount(set) }}</td>
                      <td>
                        <div class="row wrap" style="gap: 4px">
                          @for (origin of originsOf(set); track origin) {
                            <olerite-origin [origin]="origin" />
                          }
                          @if (originsOf(set).length === 0) {
                            <span class="tiny muted">nenhuma origem marcada — campos entram como “preenchido manualmente”</span>
                          }
                        </div>
                      </td>
                      <td class="right">
                        <span class="row-end">
                          <button type="button" class="btn btn-ghost btn-icon" title="Editar conjunto" (click)="openEditSet(set)">
                            <olerite-icon name="editar" [size]="14" />
                          </button>
                          <button type="button" class="btn btn-ghost btn-icon" title="Duplicar conjunto" (click)="duplicateSet(set)">
                            <olerite-icon name="document" [size]="14" />
                          </button>
                          <button type="button" class="btn btn-ghost btn-icon" title="Excluir conjunto" (click)="deleteTarget.set(set)">
                            <olerite-icon name="lixeira" [size]="14" />
                          </button>
                        </span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <footer class="card-footer">
              <p class="hint">
                Duplicar cria uma cópia “(cópia)” com os mesmos overrides e origem manual: serve para testar uma
                hipótese sem perder a anterior.
              </p>
            </footer>
          }
        </section>
      }

      @case ('inss') {
        @let target = inssSet();
        @if (!target) {
          <section class="card card--tinted">
            <div class="row-between wrap">
              <div class="stack-sm">
                <h3>Sem tabela de INSS cadastrada</h3>
                <p class="hint">
                  Nenhum conjunto guarda <span class="mono">inssBrackets</span>. Enquanto a tabela não existir, o motor usa as duas faixas
                  lidas dos recibos e nada além delas.
                </p>
              </div>
              <button type="button" class="btn btn-primary" (click)="createInssSet()">
                <olerite-icon name="mais" [size]="14" />
                Criar “{{ inssSetName }}”
              </button>
            </div>
          </section>
        } @else {
          <div class="split">
            <section class="card card--pad0">
              <header class="card-header">
                <div>
                  <h3>Faixas progressivas</h3>
                  <p class="hint">
                    Salvando aqui, a tabela grava em <span class="mono">overrides.inssBrackets</span> do conjunto
                    “{{ target?.name }}”.
                  </p>
                </div>
                <span class="row wrap" style="gap: 6px">
                  <span class="badge" [class]="inssIssues().length ? 'badge-warning' : 'badge-success'">
                    {{ inssIssues().length ? inssIssues().length + ' alerta(s)' : 'faixas contíguas' }}
                  </span>
                  <select class="select" style="width:auto" [ngModel]="inssSetId()" (ngModelChange)="pickInssSet($event)">
                    @for (set of inssSetOptions(); track set.id) {
                      <option [value]="set.id">{{ set.name }} — {{ scopeLabel(set.scope) }}</option>
                    }
                  </select>
                </span>
              </header>

              @if (inssIssues().length) {
                <div class="banner banner-warning" style="margin: 14px 18px 0">
                  <olerite-icon name="alerta" [size]="16" />
                  <div class="stack-sm">
                    @for (issue of inssIssues(); track issue) {
                      <span>{{ issue }}</span>
                    }
                  </div>
                </div>
              }

              <div class="table-wrap" style="margin-top: 12px">
                <table class="table table-compact">
                  <thead>
                    <tr>
                      <th class="inss-cell">A partir de (R$)</th>
                      <th class="inss-cell">Até (R$ — vazio = sem teto)</th>
                      <th class="inss-cell">Alíquota (%)</th>
                      <th class="inss-cell">Centavos</th>
                      <th class="right">Faixa comprovada?</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of inssRows(); track $index; let index = $index) {
                      <tr>
                        <td>
                          <input class="input" type="number" step="0.01" min="0" [(ngModel)]="row.from" />
                        </td>
                        <td>
                          <input class="input" type="number" step="0.01" min="0" [(ngModel)]="row.to" />
                        </td>
                        <td>
                          <input class="input" type="number" step="0.01" min="0" max="100" [(ngModel)]="row.rate" />
                        </td>
                        <td>
                          <select class="select" [(ngModel)]="row.rounding">
                            @for (option of roundingOptions(); track option.value) {
                              <option [value]="option.value">{{ option.label }}</option>
                            }
                          </select>
                        </td>
                        <td class="right">
                          @if (index < observedBracketCount()) {
                            <span class="badge badge-success mini">recibo</span>
                          } @else {
                            <span class="badge badge-warning mini">sem documento</span>
                          }
                        </td>
                        <td class="right">
                          <button type="button" class="btn btn-ghost btn-icon" title="Remover faixa" (click)="removeInssRow(index)">
                            <olerite-icon name="lixeira" [size]="14" />
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              <footer class="card-footer">
                <div class="row-between wrap">
                  <button type="button" class="btn btn-sm" (click)="addInssRow()">
                    <olerite-icon name="mais" [size]="14" />
                    Adicionar faixa
                  </button>
                  <div class="row wrap">
                    <label class="row nowrap">
                      <span class="hint">Origem da tabela</span>
                      <select class="select" style="width:auto" [ngModel]="inssOrigin()" (ngModelChange)="inssOrigin.set($event)">
                        @for (option of originOptions; track option.value) {
                          <option [value]="option.value">{{ option.label }}</option>
                        }
                      </select>
                    </label>
                    <button type="button" class="btn btn-ghost btn-sm" (click)="resetInssRows()">
                      <olerite-icon name="reload" [size]="14" />
                      Recarregar do conjunto
                    </button>
                    <button type="button" class="btn btn-primary btn-sm" [disabled]="busy" (click)="saveInssTable()">
                      @if (busy) {
                        <span class="spinner"></span>
                      }
                      Salvar tabela no conjunto
                    </button>
                  </div>
                </div>
                <p class="hint" style="margin-top: 8px">
                  Apenas as {{ observedBracketCount() }} primeiras faixas (até R$ {{ amount(lastObservedCeiling()) }})
                  são comprovadas pelos recibos. As demais existem porque a tabela oficial tem mais níveis — confirme a
                  fonte antes de fechar a folha.
                </p>
              </footer>
            </section>

            <aside class="stack">
              <section class="card card--tinted">
                <div class="stack-sm">
                  <h4>Prévia do INSS</h4>
                  <label class="field">
                    <span class="field-label">Base de amostra (R$)</span>
                    <input
                      class="input"
                      type="number"
                      step="0.01"
                      min="0"
                      [ngModel]="inssSampleBase()"
                      (ngModelChange)="inssSampleBase.set($event)"
                    />
                  </label>
                  <p class="tiny muted">
                    A prévia roda o <span class="mono">progressiveContribution</span> do motor com as faixas acima, truncando por faixa.
                    Número de conferência — não é lançamento.
                  </p>
                  @if (inssPreview().exceedsTable) {
                    <div class="banner banner-warning">
                      <olerite-icon name="alerta" [size]="16" />
                      <span>
                        A base R$ {{ amount(inssSampleBase()) }} ultrapassa o teto cadastrado
                        ({{ amount(inssPreview().highestLimit) }}). O motor emite o aviso
                        <span class="mono">inss_table_incomplete</span> na folha.
                      </span>
                    </div>
                  }
                  @for (line of inssPreview().trace; track $index) {
                    <div class="trace-line">
                      <span class="mono small">{{ line }}</span>
                    </div>
                  }
                  <div class="divider"></div>
                  <div class="row-between">
                    <span class="stat-label">Total de INSS</span>
                    <span class="num mono strong">{{ inssPreview().amount | brl }}</span>
                  </div>
                  <p class="tiny muted">
                    Alíquota efetiva {{ effectiveRate() }}% sobre a base — confira contra o recibo antes de validar a
                    faixa.
                  </p>
                  <a class="small" routerLink="/folha">Ver o efeito desses números na folha</a>
                </div>
              </section>
            </aside>
          </div>
        }
      }

      @case ('pending') {
        <section class="card">
          <div class="row-between wrap">
            <h3>Pontos sem regra oficial</h3>
            <span class="badge badge-warning">{{ pendingRules().length }} item(ns)</span>
          </div>
          <p class="hint" style="margin-top: 6px">
            Cada item abaixo é uma lacuna documental: o motor não inventa valor para eles. Eles ficam em branco até
            alguém informar, importar ou marcar a hipótese.
          </p>
          <div class="grid grid-2" style="margin-top: 14px">
            @for (rule of pendingRules(); track rule.topic) {
              <article class="card card--flat card--tinted">
                <div class="stack-sm">
                  <h4>{{ rule.topic }}</h4>
                  <p class="small">{{ rule.guidance }}</p>
                  @if (rubricFor(rule.topic); as rubric) {
                    <span class="badge badge-info mini">
                      rubrica {{ rubric.code }} cadastrada — incidência ainda depende de confirmação
                    </span>
                  }
                </div>
              </article>
            }
          </div>
        </section>

        <section class="card card--pad0">
          <header class="card-header">
            <div>
              <h3>Rubricas e incidência</h3>
              <p class="hint">
                A incidência por rubrica é justamente o que os recibos não provam: marque apenas o que um documento ou
                a especificação confirmar.
              </p>
            </div>
            <button type="button" class="btn btn-primary btn-sm" (click)="openNewRubric()">
              <olerite-icon name="mais" [size]="14" />
              Nova rubrica
            </button>
          </header>

          @if (rubrics().length === 0) {
            <olerite-empty icon="▤" title="Nenhuma rubrica cadastrada" description="Cadastre as rubricas que aparecem nos recibos para poder marcar a incidência de cada uma.">
              <button type="button" class="btn btn-soft" (click)="openNewRubric()">
                <olerite-icon name="mais" [size]="14" />
                Nova rubrica
              </button>
            </olerite-empty>
          } @else {
            <div class="table-wrap">
              <table class="table">
                <thead>
                  <tr>
                    <th class="right">Ordem</th>
                    <th>Código</th>
                    <th>Descrição</th>
                    <th>Natureza</th>
                    <th>Cálculo</th>
                    <th class="right">Valor</th>
                    <th class="right">%</th>
                    <th>Incidência declarada</th>
                    <th>Origem</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  @for (rubric of rubrics(); track rubric.id) {
                    <tr>
                      <td class="right num">{{ rubric.orderIndex }}</td>
                      <td class="mono">{{ rubric.code }}</td>
                      <td>
                        <div class="cell-label">
                          <span class="strong">{{ rubric.description }}</span>
                          <span class="tiny muted">{{ scopeLabel(rubric.scope) }} · {{ scopeNameById(rubric.scope, rubric.scopeId) }}</span>
                        </div>
                      </td>
                      <td><span class="badge mini" [class]="natureBadge(rubric.nature)">{{ natureLabel(rubric.nature) }}</span></td>
                      <td class="small">{{ calcLabel(rubric.calcType) }}</td>
                      <td class="right num mono">{{ rubric.amount | brl }}</td>
                      <td class="right num mono">{{ percentText(rubric.percent) }}</td>
                      <td>
                        <span class="row wrap" style="gap: 4px">
                          @for (cell of incidenceCells(rubric); track cell.label) {
                            <span class="badge mini" [class]="cell.on ? 'badge-success' : 'badge-neutral'">{{ cell.label }}</span>
                          }
                        </span>
                      </td>
                      <td><olerite-origin [origin]="rubric.source" /></td>
                      <td class="right">
                        <span class="row-end">
                          <button
                            type="button"
                            class="btn btn-sm"
                            [class]="rubric.isActive ? 'btn-soft' : 'btn-ghost'"
                            (click)="toggleRubric(rubric)"
                            [title]="rubric.isActive ? 'Desativar: sai do cálculo' : 'Ativar: volta ao cálculo'"
                          >
                            {{ rubric.isActive ? 'Ativa' : 'Inativa' }}
                          </button>
                          <button type="button" class="btn btn-ghost btn-icon" title="Editar rubrica" (click)="openEditRubric(rubric)">
                            <olerite-icon name="editar" [size]="14" />
                          </button>
                          <button type="button" class="btn btn-ghost btn-icon" title="Excluir rubrica" (click)="rubricTarget.set(rubric)">
                            <olerite-icon name="lixeira" [size]="14" />
                          </button>
                        </span>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            <footer class="card-footer">
              <p class="hint">
                Desativar uma rubrica não apaga histórico: folhas já calculadas guardam os valores que geraram na
                época.
              </p>
            </footer>
          }
        </section>
      }
    }

    <!-- Editor de conjunto de parâmetros -->
    @if (setForm) {
      <olerite-modal
        size="wide"
        [title]="setForm.id ? 'Editar conjunto de parâmetros' : 'Novo conjunto de parâmetros'"
        subtitle="Só os campos marcados abaixo entram em overrides. Campo não marcado = campo não definido por este conjunto."
        (closed)="closeSetForm()"
      >
        <div class="form-grid">
          <label class="field">
            <span class="field-label">Nome do conjunto *</span>
            <input class="input" [class.invalid]="setForm.name.trim() === ''" type="text" [(ngModel)]="setForm.name" placeholder="Ex.: Telemarketing — padrão do projeto" />
          </label>
          <label class="field">
            <span class="field-label">Escopo</span>
            <select class="select" [ngModel]="setForm.scope" (ngModelChange)="changeSetScope($event)">
              @for (option of scopeOptions; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span class="field-label">{{ targetLabel(setForm.scope) }} {{ setForm.scope === 'company' ? '' : '*' }}</span>
            @if (setForm.scope === 'company') {
              <input class="input" type="text" [value]="companyName()" disabled />
            } @else {
              <select class="select" [class.invalid]="setForm.scopeId === ''" [ngModel]="setForm.scopeId" (ngModelChange)="setForm.scopeId = $event">
                <option value="">Selecione…</option>
                @for (option of targetOptions(setForm.scope); track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            }
          </label>
          <label class="field">
            <span class="field-label">Válido a partir de</span>
            <input class="input" type="month" [(ngModel)]="setForm.competencyFrom" />
          </label>
          <label class="field">
            <span class="field-label">Válido até</span>
            <input class="input" [class.invalid]="setRangeInvalid()" type="month" [(ngModel)]="setForm.competencyTo" />
          </label>
          <label class="field">
            <span class="field-label">Prioridade (desempate no mesmo escopo)</span>
            <input class="input" type="number" step="1" [(ngModel)]="setForm.priority" />
          </label>
        </div>

        <label class="field" style="margin-top: 14px">
          <span class="field-label">Observações — o que sustenta esta hipótese</span>
          <textarea
            class="textarea"
            [(ngModel)]="setForm.notes"
            placeholder="Ex.: fator 0,25 reproduz o recibo de setembro; a fórmula domingos/dias úteis continua hipótese."
          ></textarea>
        </label>

        <hr class="divider" />

        <div class="row-between wrap">
          <h4>Campos definidos por este conjunto ({{ appliedCount() }} de {{ setForm.rows.length }})</h4>
          <div class="row wrap">
            <button type="button" class="btn btn-ghost btn-sm" (click)="applyResolvedToForm()">
              <olerite-icon name="relampago" [size]="14" />
              Pré-preencher com o valor vigente
            </button>
            <button type="button" class="btn btn-ghost btn-sm" (click)="clearApplied()">
              <olerite-icon name="lixeira" [size]="14" />
              Desmarcar todos
            </button>
          </div>
        </div>
        <p class="hint">
          “Pré-preencher” copia os valores que a resolução atual devolve para este escopo, e marca só os campos que já
          têm dono: nada é preenchido automaticamente sem você conferir.
        </p>

        <div class="table-wrap" style="margin-top: 10px">
          <table class="table table-compact editor-table">
            <thead>
              <tr>
                <th>Aplicar</th>
                <th>Campo</th>
                <th>Valor</th>
                <th>Origem do valor</th>
              </tr>
            </thead>
            <tbody>
              @for (row of setForm.rows; track row.key) {
                <tr>
                  <td>
                    <label class="checkbox">
                      <input type="checkbox" [(ngModel)]="row.applied" />
                      <span class="sr-only">Aplicar {{ row.label }}</span>
                    </label>
                  </td>
                  <td>
                    <div class="cell-label">
                      <span class="strong">{{ row.label }}</span>
                      <span class="mono row-key">{{ row.key }}</span>
                      <span class="tiny muted">{{ row.hint }}</span>
                    </div>
                  </td>
                  <td>
                    @if (row.kind === 'option') {
                      <select class="select" [(ngModel)]="row.option">
                        @for (option of optionChoices(row); track option.value) {
                          <option [value]="option.value">{{ option.label }}</option>
                        }
                      </select>
                    } @else {
                      <input class="input" type="number" step="0.01" [(ngModel)]="row.num" [placeholder]="row.nullable ? 'vazio = nenhum / desligar' : row.unit" />
                      @if (row.unit) {
                        <span class="tiny muted">{{ row.unit }}</span>
                      }
                    }
                  </td>
                  <td>
                    <select class="select" [(ngModel)]="row.origin">
                      @for (option of originOptions; track option.value) {
                        <option [value]="option.value">{{ option.label }}</option>
                      }
                    </select>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        @if (setForm.name.trim() === '') {
          <p class="error-text">Dê um nome ao conjunto — ele é o que aparece na auditoria.</p>
        }
        @if (setForm.scope !== 'company' && setForm.scopeId === '') {
          <p class="error-text">Selecione o alvo do escopo: sem alvo o conjunto não se aplica a ninguém.</p>
        }
        @if (setRangeInvalid()) {
          <p class="error-text">A competência final não pode ser anterior à inicial.</p>
        }
        @if (invalidRows().length) {
          <p class="error-text">
            Campos marcados sem valor obrigatório: {{ invalidRows().join(', ') }}. Preencha ou desmarque.
          </p>
        }

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="closeSetForm()">Cancelar</button>
          <button type="button" class="btn btn-primary" [disabled]="!canSaveSet() || busy" (click)="saveSet()">
            @if (busy) {
              <span class="spinner"></span>
            }
            {{ setForm.id ? 'Salvar alterações' : 'Criar conjunto' }}
          </button>
        </div>
      </olerite-modal>
    }

    @if (deleteTarget(); as target) {
      <olerite-modal size="narrow" title="Excluir conjunto de parâmetros" [subtitle]="target.name" (closed)="deleteTarget.set(null)">
        <div class="banner banner-warning">
          <olerite-icon name="alerta" [size]="16" />
          <span>
            Ao remover, os {{ overrideCount(target) }} campo(s) deste conjunto voltam ao valor padrão ou ao valor do
            conjunto anterior na ordem de resolução. Folhas já calculadas não mudam.
          </span>
        </div>
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="deleteTarget.set(null)">Cancelar</button>
          <button type="button" class="btn btn-danger" [disabled]="busy" (click)="confirmDeleteSet(target)">
            <olerite-icon name="lixeira" [size]="14" />
            Excluir conjunto
          </button>
        </div>
      </olerite-modal>
    }

    <!-- Editor de rubrica -->
    @if (rubricForm) {
      <olerite-modal
        [title]="rubricForm.id ? 'Editar rubrica' : 'Nova rubrica'"
        subtitle="A incidência abaixo é uma declaração nossa: marque apenas o que estiver comprovado."
        (closed)="closeRubricForm()"
      >
        <div class="form-grid">
          <label class="field">
            <span class="field-label">Código *</span>
            <input class="input mono" type="text" [(ngModel)]="rubricForm.code" placeholder="Ex.: HE100" />
          </label>
          <label class="field">
            <span class="field-label">Descrição *</span>
            <input class="input" type="text" [(ngModel)]="rubricForm.description" placeholder="Como aparece no recibo" />
          </label>
          <label class="field">
            <span class="field-label">Natureza</span>
            <select class="select" [(ngModel)]="rubricForm.nature">
              @for (option of natureOptions; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span class="field-label">Forma de cálculo</span>
            <select class="select" [(ngModel)]="rubricForm.calcType">
              @for (option of calcTypeOptions; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span class="field-label">Valor fixo (R$)</span>
            <input class="input" type="number" step="0.01" [(ngModel)]="rubricForm.amount" placeholder="vazio = não usa" />
          </label>
          <label class="field">
            <span class="field-label">Percentual (%)</span>
            <input class="input" type="number" step="0.01" [(ngModel)]="rubricForm.percent" placeholder="vazio = não usa" />
          </label>
          <label class="field">
            <span class="field-label">Escopo</span>
            <select class="select" [ngModel]="rubricForm.scope" (ngModelChange)="changeRubricScope($event)">
              @for (option of scopeOptions; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span class="field-label">{{ targetLabel(rubricForm.scope) }} {{ rubricForm.scope === 'company' ? '' : '*' }}</span>
            @if (rubricForm.scope === 'company') {
              <input class="input" type="text" [value]="companyName()" disabled />
            } @else {
              <select class="select" [ngModel]="rubricForm.scopeId" (ngModelChange)="rubricForm.scopeId = $event">
                <option value="">Selecione…</option>
                @for (option of targetOptions(rubricForm.scope); track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            }
          </label>
          <label class="field">
            <span class="field-label">Origem da informação</span>
            <select class="select" [(ngModel)]="rubricForm.source">
              @for (option of originOptions; track option.value) {
                <option [value]="option.value">{{ option.label }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span class="field-label">Ordem no recibo</span>
            <input class="input" type="number" step="1" [(ngModel)]="rubricForm.orderIndex" />
          </label>
        </div>

        <hr class="divider" />

        <h4>Incidência declarada</h4>
        <p class="hint">
          O motor hoje decide incidência pelo código da rubrica. Esta marcação é o rascunho da regra: deixe desmarcado
          quando o recibo não mostrar o campo dentro da base.
        </p>
        <div class="row wrap" style="margin-top: 10px">
          <label class="checkbox">
            <input type="checkbox" [(ngModel)]="rubricForm.inss" />
            <span>Compõe base de INSS</span>
          </label>
          <label class="checkbox">
            <input type="checkbox" [(ngModel)]="rubricForm.irrf" />
            <span>Compõe base de IRRF</span>
          </label>
          <label class="checkbox">
            <input type="checkbox" [(ngModel)]="rubricForm.fgts" />
            <span>Compõe base de FGTS</span>
          </label>
          <label class="checkbox">
            <input type="checkbox" [(ngModel)]="rubricForm.isActive" />
            <span>Rubrica ativa</span>
          </label>
        </div>

        @if (rubricForm.code.trim() === '') {
          <p class="error-text">Informe o código — é por ele que a rubrica é identificada no recibo.</p>
        }
        @if (rubricForm.description.trim() === '') {
          <p class="error-text">Informe a descrição exatamente como ela aparece no recibo.</p>
        }
        @if (rubricForm.scope !== 'company' && rubricForm.scopeId === '') {
          <p class="error-text">Selecione o alvo do escopo da rubrica.</p>
        }

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="closeRubricForm()">Cancelar</button>
          <button type="button" class="btn btn-primary" [disabled]="!canSaveRubric() || busy" (click)="saveRubric()">
            @if (busy) {
              <span class="spinner"></span>
            }
            {{ rubricForm.id ? 'Salvar rubrica' : 'Criar rubrica' }}
          </button>
        </div>
      </olerite-modal>
    }

    @if (rubricTarget(); as target) {
      <olerite-modal size="narrow" title="Excluir rubrica" [subtitle]="target.code + ' — ' + target.description" (closed)="rubricTarget.set(null)">
        <div class="banner banner-warning">
          <olerite-icon name="alerta" [size]="16" />
          <span>
            Rubricas já lançadas em folhas calculadas continuam nos recibos gerados. A exclusão só remove o modelo
            para os próximos cálculos.
          </span>
        </div>
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="rubricTarget.set(null)">Cancelar</button>
          <button type="button" class="btn btn-danger" [disabled]="busy" (click)="confirmDeleteRubric(target)">
            <olerite-icon name="lixeira" [size]="14" />
            Excluir rubrica
          </button>
        </div>
      </olerite-modal>
    }
  `,
})
export class RulesScreenComponent implements OnInit {
  readonly data = inject(DataService);
  private readonly payroll = inject(PayrollService);
  private readonly toast = inject(ToastService);

  /** Atalhos: permitem abrir a tela já posicionada numa aba/competência. */
  readonly initialTab = input<string>('');
  readonly initialCompetency = input<string>('');

  readonly PAYROLL_STEPS = PAYROLL_STEPS;
  readonly inssSetName = INSS_NAME;
  readonly originOptions = ORIGIN_OPTIONS;
  readonly scopeOptions = SCOPE_VALUES.map((value) => ({ value, label: SCOPE_LABELS[value] }));
  readonly natureOptions = Object.entries(NATURE_LABELS).map(([value, label]) => ({ value, label }));
  readonly calcTypeOptions = Object.entries(CALC_TYPE_LABELS).map(([value, label]) => ({ value, label }));

  readonly tab = signal<TabKey>('current');
  readonly competency = signal<string>(todayCompetency());
  readonly projectId = signal<string>('');
  readonly employeeId = signal<string>('');
  readonly assignmentId = signal<string>('');
  readonly stepsOpen = signal(false);
  readonly setsFilter = signal<'all' | 'scope' | 'inss'>('all');

  readonly inssSetId = signal<string>('');
  readonly inssRows = signal<InssRowForm[]>([]);
  readonly inssOrigin = signal<ParameterOrigin>('manual');
  readonly inssSampleBase = signal<number>(0);

  readonly deleteTarget = signal<ParameterSet | null>(null);
  readonly rubricTarget = signal<RubricTemplate | null>(null);

  setForm: ParameterSetForm | null = null;
  rubricForm: RubricForm | null = null;
  busy = false;

  readonly db = computed(() => this.data.db());
  readonly modeLabel = computed(() => (this.data.mode() === 'supabase' ? 'Supabase (empresa)' : 'demonstração local'));

  /** Atalhos de competência: as que já têm período/folha cadastrados, mais a que está em inspeção. */
  readonly competencies = computed(() => {
    const known = this.payroll.knownCompetencies();
    return known.includes(this.competency()) ? known : [this.competency(), ...known];
  });

  readonly projects = computed(() =>
    this.db()
      .projects.filter((project) => project.companyId === this.data.companyId())
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  readonly employees = computed(() =>
    this.db()
      .employees.filter((employee) => employee.companyId === this.data.companyId())
      .sort((a, b) => a.fullName.localeCompare(b.fullName)),
  );

  readonly scopedEmployees = computed(() => {
    const projectId = this.projectId();
    if (!projectId) return this.employees();
    const ids = new Set(
      this.db()
        .assignments.filter((assignment) => assignment.projectId === projectId)
        .map((assignment) => assignment.employeeId),
    );
    return this.employees().filter((employee) => ids.has(employee.id));
  });

  readonly scopedAssignments = computed(() => {
    const projectId = this.projectId();
    const employeeId = this.employeeId();
    return this.db()
      .assignments.filter((assignment) => assignment.projectId === projectId && assignment.employeeId === employeeId)
      .sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  });

  readonly allSets = computed(() =>
    this.db()
      .parameterSets.filter((set) => set.companyId === this.data.companyId())
      .slice()
      .sort((a, b) => SCOPE_WEIGHT[a.scope] - SCOPE_WEIGHT[b.scope] || a.priority - b.priority),
  );

  /** Conjuntos válidos na competência escolhida (todos os escopos) — é o que a aba de listas mostra. */
  readonly setsInCompetency = computed(() => this.allSets().filter((set) => setAppliesTo(set, this.competency())));

  readonly sets = computed(() => {
    const filter = this.setsFilter();
    return this.setsInCompetency().filter((set) => {
      if (filter === 'scope') return this.inScope(set);
      if (filter === 'inss') return 'inssBrackets' in set.overrides;
      return true;
    });
  });

  /** Conjuntos que a resolução usaria para o escopo inspecionado, já na ordem de aplicação. */
  readonly applicableSets = computed(() => {
    const competency = this.competency();
    return orderedSets(
      competency,
      collectParameters(competency, this.allSets(), {
        projectId: this.projectId() || undefined,
        employeeId: this.employeeId() || undefined,
        assignmentId: this.assignmentId() || undefined,
      }),
    );
  });

  readonly resolved = computed(() => resolveParameters(this.competency(), this.applicableSets()));

  /**
   * Quem definiu cada valor. Vem do motor (`parameterSources`), então a tela não pode
   * atribuir a procedência a um conjunto que a mesclagem não usou.
   */
  readonly winners = computed(() => parameterSources(this.competency(), this.applicableSets()));

  readonly auditRows = computed<AuditRow[]>(() => {
    const resolved = this.resolved();
    const winners = this.winners();
    return AUDIT_FIELDS.map((field) => {
      const winner = winners[field.key] ?? null;
      return {
        key: field.key,
        label: field.label,
        display: this.displayValue(field, resolved[field.key]),
        origin: this.originFor(field.key),
        note: field.hint,
        definedBy: winner ? winner.name : null,
        definedScope: winner ? winner.scope : null,
      };
    });
  });

  readonly overriddenCount = computed(() => this.auditRows().filter((row) => row.definedBy !== null).length);
  readonly defaultCount = computed(() => this.auditRows().length - this.overriddenCount());
  readonly pendingRules = () => UNKNOWN_RULES;

  readonly rubrics = computed(() =>
    this.db()
      .rubrics.filter((rubric) => rubric.companyId === this.data.companyId())
      .sort((a, b) => a.orderIndex - b.orderIndex || a.code.localeCompare(b.code)),
  );

  // --------------------------------------------------------------------- INSS

  readonly inssSetOptions = computed(() =>
    this.allSets().filter((set) => set.scope === 'company' || 'inssBrackets' in set.overrides),
  );

  readonly inssSet = computed(() => {
    const id = this.inssSetId();
    const options = this.inssSetOptions();
    return options.find((set) => set.id === id) ?? options[0] ?? null;
  });

  readonly observedBracketCount = () => OBSERVED_INSS_BRACKETS.length;
  readonly lastObservedCeiling = () => OBSERVED_INSS_BRACKETS[OBSERVED_INSS_BRACKETS.length - 1].to ?? 0;

  readonly inssBrackets = computed<InssBracket[]>(() =>
    this.inssRows().map((row) => ({
      from: row.from ?? 0,
      to: row.to,
      rate: row.rate ?? 0,
      rounding: row.rounding,
    })),
  );

  readonly inssPreview = computed(() => progressiveContribution(this.inssSampleBase(), this.inssBrackets()));

  readonly effectiveRate = computed(() => {
    const base = this.inssSampleBase();
    if (!base) return '0,00';
    return money((this.inssPreview().amount / base) * 100);
  });

  /** Contiguidade, sobreposição e limites — o que a tabela oficial não permite quebrar. */
  readonly inssIssues = computed<string[]>(() => {
    const rows = this.inssRows();
    const issues: string[] = [];
    rows.forEach((row, index) => {
      const from = row.from ?? 0;
      const rate = row.rate;
      if (rate === null || !Number.isFinite(rate) || rate < 0 || rate > 100) {
        issues.push(`Faixa ${index + 1}: alíquota deve estar entre 0 e 100%.`);
      }
      if (row.to !== null && row.to <= from) {
        issues.push(`Faixa ${index + 1}: o limite superior precisa ser maior que “a partir de”.`);
      }
    });
    const sorted = rows
      .map((row, index) => ({ index, from: row.from ?? 0, to: row.to }))
      .sort((a, b) => a.from - b.from);
    if (sorted.length && sorted[0].from > 0) {
      issues.push(`Nenhum valor da base cai abaixo de R$ ${money(sorted[0].from)}: a primeira faixa deveria começar em 0.`);
    }
    for (let i = 1; i < sorted.length; i += 1) {
      const previous = sorted[i - 1];
      const current = sorted[i];
      if (previous.to === null) {
        issues.push(`Faixa ${previous.index + 1} sem teto, mas existe a faixa ${current.index + 1} — a segunda nunca será alcançada.`);
        break;
      }
      if (current.from > previous.to) {
        issues.push(
          `Intervalo sem cobertura entre R$ ${money(previous.to)} e R$ ${money(current.from)}: parte da base ficaria sem desconto.`,
        );
      }
      if (current.from < previous.to) {
        issues.push(`Sobreposição de faixas em R$ ${money(current.from)}: o motor somaria a mesma fatia duas vezes.`);
      }
    }
    const last = sorted[sorted.length - 1];
    if (last && last.to === null) {
      issues.push('A última faixa está sem teto: a prévia nunca acusará base acima da tabela.');
    }
    return issues;
  });

  // ----------------------------------------------------------------Lifecycle

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();

    const requested = this.initialCompetency().trim();
    if (this.looksLikeCompetency(requested)) this.competency.set(requested);

    const tab = this.initialTab().trim();
    if (tab === 'sets' || tab === 'inss' || tab === 'pending' || tab === 'current') this.tab.set(tab);

    if (!this.inssSampleBase()) this.inssSampleBase.set(this.resolved().monthlySalary);
    this.pickInssSet();
  }

  // ----------------------------------------------------------- escopo / aba

  private looksLikeCompetency(value: string): boolean {
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  }

  pickProject(value: string): void {
    this.projectId.set(value);
    this.employeeId.set('');
    this.assignmentId.set('');
  }

  pickEmployee(value: string): void {
    this.employeeId.set(value);
    this.assignmentId.set('');
  }

  clearScope(): void {
    this.projectId.set('');
    this.employeeId.set('');
    this.assignmentId.set('');
  }

  scopeSummary(): string {
    const parts = [this.companyName()];
    if (this.projectId()) parts.push(this.projectName(this.projectId()));
    if (this.employeeId()) parts.push(this.employeeName(this.employeeId()));
    if (this.assignmentId()) parts.push(`alocação ${this.assignmentLabel(this.assignmentId())}`);
    return parts.join(' → ');
  }

  inScope(set: ParameterSet): boolean {
    if (set.scope === 'company') return true;
    if (set.scope === 'project') return set.scopeId === this.projectId();
    if (set.scope === 'employee') return set.scopeId === this.employeeId();
    return set.scopeId === this.assignmentId();
  }

  // ------------------------------------------------------------- rótulos

  scopeLabel(scope: ScopeLevel | null): string {
    return scope ? SCOPE_LABELS[scope] : '—';
  }

  scopeBadge(scope: ScopeLevel | null): string {
    switch (scope) {
      case 'company':
        return 'badge-info';
      case 'project':
        return 'badge-success';
      case 'employee':
        return 'badge-lav';
      case 'assignment':
        return 'badge-warning';
      default:
        return 'badge-neutral';
    }
  }

  scopeName(set: ParameterSet): string {
    return this.scopeNameById(set.scope, set.scopeId);
  }

  scopeNameById(scope: ScopeLevel, scopeId: string): string {
    if (scope === 'company') return this.companyName();
    if (scope === 'project') return scopeId ? this.projectName(scopeId) : 'selecione um projeto';
    if (scope === 'employee') return scopeId ? this.employeeName(scopeId) : 'selecione um funcionário';
    return scopeId ? this.assignmentLabel(scopeId) : 'selecione uma alocação';
  }

  targetLabel(scope: ScopeLevel): string {
    switch (scope) {
      case 'project':
        return 'Projeto';
      case 'employee':
        return 'Funcionário';
      case 'assignment':
        return 'Alocação';
      default:
        return 'Empresa';
    }
  }

  targetOptions(scope: ScopeLevel): { value: string; label: string }[] {
    switch (scope) {
      case 'project':
        return this.projects().map((project) => ({ value: project.id, label: project.name }));
      case 'employee':
        return this.employees().map((employee) => ({ value: employee.id, label: `${employee.fullName} (${employee.registration})` }));
      case 'assignment':
        return this.db()
          .assignments.filter((assignment) => assignment.isActive)
          .map((assignment) => ({ value: assignment.id, label: this.assignmentLabel(assignment.id) }));
      default:
        return [];
    }
  }

  originFor(key: keyof PayrollParameters): ParameterOrigin {
    return this.resolved().origins?.[key] ?? OBSERVED_PARAMETERS.origins?.[key] ?? 'manual';
  }

  displayValue(field: FieldSpec, value: unknown): string {
    switch (field.kind) {
      case 'option':
      case 'rounding':
        return field.optionLabels[String(value)] ?? String(value ?? '—');
      case 'brackets':
        return Array.isArray(value) ? `${value.length} faixa(s)` : 'sem tabela';
      case 'list':
        return Array.isArray(value) ? `${value.length} lançamento(s)` : '0 lançamento(s)';
      case 'number':
      case 'nullable':
        return this.formatNumber(field, value);
      default:
        return this.formatNumber(field, value);
    }
  }

  private formatNumber(field: FieldSpec, value: unknown): string {
    if (value === null || value === undefined) return 'nenhum / desligado';
    if (typeof value !== 'number' || !Number.isFinite(value)) return String(value);
    if (field.kind === 'option' || field.kind === 'rounding') return String(value);
    return field.unit === 'R$' ? `R$ ${money(value)}` : `${plain(value)}${field.unit ? ` ${field.unit}` : ''}`;
  }

  private projectName(projectId: string): string {
    return this.db().projects.find((project) => project.id === projectId)?.name ?? 'projeto removido';
  }

  private employeeName(employeeId: string): string {
    const employee = this.db().employees.find((row) => row.id === employeeId);
    return employee ? `${employee.fullName} (${employee.registration})` : 'funcionário removido';
  }

  assignmentLabel(assignmentId: string): string {
    const assignment = this.db().assignments.find((row) => row.id === assignmentId);
    if (!assignment) return 'alocação removida';
    const employee = this.db().employees.find((row) => row.id === assignment.employeeId);
    return `${employee?.registration ?? '?'} · ${this.projectName(assignment.projectId)}`;
  }

  companyName(): string {
    return this.db().companies.find((company) => company.id === this.data.companyId())?.name ?? '—';
  }

  validity(set: ParameterSet): string {
    const from = set.competencyFrom;
    const to = set.competencyTo;
    if (!from && !to) return 'todas as competências';
    const format = (value: string | null | undefined) => (value ? value : 'sem limite');
    return `${format(from)} → ${format(to)}`;
  }

  overrideCount(set: ParameterSet): number {
    return Object.keys(set.overrides).length;
  }

  originsOf(set: ParameterSet): ParameterOrigin[] {
    return [...new Set(Object.values(set.origins).filter((origin): origin is ParameterOrigin => !!origin))];
  }

  // ------------------------------------------------------- conjunto: CRUD

  openNewSet(): void {
    this.setForm = blankSetForm();
    this.setForm.scopeId = this.data.companyId() ?? '';
  }

  openEditSet(set: ParameterSet): void {
    const form = blankSetForm();
    form.id = set.id;
    form.scope = set.scope;
    form.scopeId = set.scopeId;
    form.name = set.name;
    form.competencyFrom = set.competencyFrom ?? '';
    form.competencyTo = set.competencyTo ?? '';
    form.priority = set.priority;
    form.notes = set.notes ?? '';
    for (const row of form.rows) {
      if (!(row.key in set.overrides)) continue;
      row.applied = true;
      const value = set.overrides[row.key];
      if (row.kind === 'option') row.option = String(value ?? row.option);
      else row.num = value === null || value === undefined ? null : toNumber(value);
      row.origin = set.origins[row.key] ?? 'manual';
    }
    this.setForm = form;
  }

  closeSetForm(): void {
    this.setForm = null;
  }

  changeSetScope(scope: ScopeLevel): void {
    if (!this.setForm) return;
    this.setForm.scope = scope;
    this.setForm.scopeId = scope === 'company' ? (this.data.companyId() ?? '') : '';
  }

  appliedCount(): number {
    return this.setForm ? this.setForm.rows.filter((row) => row.applied).length : 0;
  }

  clearApplied(): void {
    if (!this.setForm) return;
    this.setForm.rows.forEach((row) => {
      row.applied = false;
    });
  }

  /** Copia a resolução atual para as linhas marcadas, sem inventar origem. */
  applyResolvedToForm(): void {
    if (!this.setForm) return;
    const resolved = this.resolved();
    const winners = this.winners();
    for (const row of this.setForm.rows) {
      const winner = winners[row.key];
      row.applied = !!winner;
      if (!winner) continue;
      const value = resolved[row.key];
      if (row.kind === 'option') row.option = String(value ?? row.option);
      else row.num = value === null || value === undefined ? null : toNumber(value);
      row.origin = resolved.origins?.[row.key] ?? 'manual';
    }
    this.toast.info('Valores vigentes copiados para o editor — revise antes de salvar.');
  }

  optionChoices(row: OverrideRow): { value: string; label: string }[] {
    return row.options.map((value) => ({ value, label: row.optionLabels[value] ?? value }));
  }

  setRangeInvalid(): boolean {
    const form = this.setForm;
    return !!form && form.competencyFrom !== '' && form.competencyTo !== '' && form.competencyTo < form.competencyFrom;
  }

  /** Campos marcados sem valor obrigatório: salvar isso deixaria o cálculo com `undefined`. */
  invalidRows(): string[] {
    const form = this.setForm;
    if (!form) return [];
    return form.rows
      .filter((row) => row.applied && row.kind === 'number' && row.num === null)
      .map((row) => row.label);
  }

  canSaveSet(): boolean {
    const form = this.setForm;
    if (!form) return false;
    if (form.name.trim() === '') return false;
    if (form.scope !== 'company' && form.scopeId === '') return false;
    if (this.setRangeInvalid()) return false;
    return this.invalidRows().length === 0;
  }

  private buildOverrides(rows: OverrideRow[]): {
    overrides: Partial<Record<keyof PayrollParameters, unknown>>;
    origins: Partial<Record<keyof PayrollParameters, ParameterOrigin>>;
  } {
    const overrides: Partial<Record<keyof PayrollParameters, unknown>> = {};
    const origins: Partial<Record<keyof PayrollParameters, ParameterOrigin>> = {};
    for (const row of rows) {
      if (!row.applied) continue;
      if (row.kind === 'option') {
        if (!row.options.includes(row.option)) continue;
        overrides[row.key] = row.option;
      } else {
        overrides[row.key] = row.num;
      }
      origins[row.key] = row.origin;
    }
    return { overrides, origins };
  }

  async saveSet(): Promise<void> {
    const form = this.setForm;
    if (!form || !this.canSaveSet()) return;
    this.busy = true;
    try {
      const existing = form.id ? this.allSets().find((set) => set.id === form.id) : undefined;
      const { overrides, origins } = this.buildOverrides(form.rows);
      const set: ParameterSet = {
        id: form.id ?? crypto.randomUUID(),
        companyId: existing?.companyId ?? this.data.companyId() ?? '',
        scope: form.scope,
        scopeId: form.scope === 'company' ? (this.data.companyId() ?? '') : form.scopeId,
        name: form.name.trim(),
        competencyFrom: form.competencyFrom === '' ? null : form.competencyFrom,
        competencyTo: form.competencyTo === '' ? null : form.competencyTo,
        priority: form.priority ?? 0,
        overrides,
        origins,
        notes: optionalText(form.notes),
      };
      await this.data.save('parameterSets', set);
      this.toast.success(`Conjunto “${set.name}” salvo com ${Object.keys(overrides).length} override(s).`);
      this.setForm = null;
      if ('inssBrackets' in overrides && set.id === this.inssSet()?.id) this.resetInssRows();
    } catch (err) {
      this.fail(err, 'Falha ao salvar o conjunto de parâmetros.');
    } finally {
      this.busy = false;
    }
  }

  /** Duplicar mantém os valores e troca a origem por manual: a cópia é hipótese nova, não recibo. */
  async duplicateSet(set: ParameterSet): Promise<void> {
    this.busy = true;
    try {
      const clone: ParameterSet = {
        ...structuredClone(set),
        id: crypto.randomUUID(),
        name: `${set.name} (cópia)`,
        priority: set.priority + 1,
        origins: Object.fromEntries(Object.keys(set.overrides).map((key) => [key, 'manual' as ParameterOrigin])) as Partial<
          Record<keyof PayrollParameters, ParameterOrigin>
        >,
        notes: optionalText(`Cópia editável de “${set.name}”: origens marcadas como preenchimento manual.`),
      };
      await this.data.save('parameterSets', clone);
      this.toast.success('Conjunto duplicado com origem manual.');
    } catch (err) {
      this.fail(err, 'Falha ao duplicar o conjunto.');
    } finally {
      this.busy = false;
    }
  }

  async confirmDeleteSet(set: ParameterSet): Promise<void> {
    this.busy = true;
    try {
      await this.data.remove('parameterSets', set.id);
      this.toast.success(`Conjunto “${set.name}” removido.`);
      this.deleteTarget.set(null);
      if (this.inssSetOptions().length === 0) this.inssRows.set([]);
      else this.pickInssSet();
    } catch (err) {
      this.fail(err, 'Falha ao excluir o conjunto.');
    } finally {
      this.busy = false;
    }
  }

  // ---------------------------------------------------------- tabela de INSS

  roundingOptions(): { value: MoneyRounding; label: string }[] {
    return [
      { value: 'truncate', label: ROUNDING_LABELS.truncate },
      { value: 'round', label: ROUNDING_LABELS.round },
    ];
  }

  pickInssSet(id?: string): void {
    const options = this.inssSetOptions();
    const target = options.find((set) => set.id === (id ?? this.inssSetId())) ?? options[0] ?? null;
    if (!target) {
      this.inssSetId.set('');
      this.inssRows.set([]);
      return;
    }
    this.inssSetId.set(target.id);
    const stored = target.overrides['inssBrackets'];
    this.inssRows.set(rowsFromBrackets(Array.isArray(stored) ? (stored as InssBracket[]) : []));
    this.inssOrigin.set(target.origins['inssBrackets'] ?? 'manual');
  }

  resetInssRows(): void {
    this.pickInssSet(this.inssSetId());
  }

  addInssRow(): void {
    this.inssRows.update((rows) => [...rows, blankInssRow(rows[rows.length - 1] ?? null)]);
  }

  removeInssRow(index: number): void {
    this.inssRows.update((rows) => rows.filter((_, position) => position !== index));
  }

  async saveInssTable(): Promise<void> {
    const set = this.inssSet();
    if (!set) return;
    this.busy = true;
    try {
      const next: ParameterSet = {
        ...structuredClone(set),
        overrides: { ...set.overrides, inssBrackets: this.inssBrackets() },
        origins: { ...set.origins, inssBrackets: this.inssOrigin() },
      };
      await this.data.save('parameterSets', next);
      this.toast.success(`Tabela de INSS salva em “${next.name}” (${this.inssBrackets().length} faixas).`);
    } catch (err) {
      this.fail(err, 'Falha ao salvar a tabela de INSS.');
    } finally {
      this.busy = false;
    }
  }

  async createInssSet(): Promise<void> {
    this.busy = true;
    try {
      const set: ParameterSet = {
        id: crypto.randomUUID(),
        companyId: this.data.companyId() ?? '',
        scope: 'company',
        scopeId: this.data.companyId() ?? '',
        name: INSS_NAME,
        competencyFrom: null,
        competencyTo: null,
        priority: 0,
        overrides: { inssBrackets: structuredClone(OBSERVED_INSS_BRACKETS) },
        origins: { inssBrackets: 'receipt' },
        notes: `Faixas que reproduzem os três recibos (${money(0)} a ${money(this.lastObservedCeiling())}). Demais faixas da tabela oficial ainda não comprovadas.`,
      };
      await this.data.save('parameterSets', set);
      this.toast.success('Tabela INSS da empresa criada a partir das faixas dos recibos.');
      this.pickInssSet(set.id);
    } catch (err) {
      this.fail(err, 'Falha ao criar a tabela de INSS.');
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------- rubricas

  openNewRubric(): void {
    this.rubricForm = blankRubricForm();
    this.rubricForm.scopeId = this.data.companyId() ?? '';
    this.tab.set('pending');
  }

  openEditRubric(rubric: RubricTemplate): void {
    this.rubricForm = {
      id: rubric.id,
      code: rubric.code,
      description: rubric.description,
      scope: rubric.scope,
      scopeId: rubric.scopeId,
      nature: rubric.nature,
      calcType: rubric.calcType,
      amount: rubric.amount,
      percent: rubric.percent,
      inss: rubric.incidences.inss,
      irrf: rubric.incidences.irrf,
      fgts: rubric.incidences.fgts,
      source: rubric.source,
      orderIndex: rubric.orderIndex,
      isActive: rubric.isActive,
    };
  }

  closeRubricForm(): void {
    this.rubricForm = null;
  }

  changeRubricScope(scope: ScopeLevel): void {
    if (!this.rubricForm) return;
    this.rubricForm.scope = scope;
    this.rubricForm.scopeId = scope === 'company' ? (this.data.companyId() ?? '') : '';
  }

  canSaveRubric(): boolean {
    const form = this.rubricForm;
    if (!form) return false;
    if (form.code.trim() === '' || form.description.trim() === '') return false;
    return form.scope === 'company' || form.scopeId !== '';
  }

  async saveRubric(): Promise<void> {
    const form = this.rubricForm;
    if (!form || !this.canSaveRubric()) return;
    this.busy = true;
    try {
      const existing = form.id ? this.db().rubrics.find((rubric) => rubric.id === form.id) : undefined;
      const rubric: RubricTemplate = {
        id: form.id ?? crypto.randomUUID(),
        companyId: existing?.companyId ?? this.data.companyId() ?? '',
        scope: form.scope,
        scopeId: form.scope === 'company' ? (this.data.companyId() ?? '') : form.scopeId,
        code: form.code.trim().toUpperCase(),
        description: form.description.trim(),
        nature: form.nature,
        calcType: form.calcType,
        amount: form.amount,
        percent: form.percent,
        incidences: { inss: form.inss, irrf: form.irrf, fgts: form.fgts },
        source: form.source,
        orderIndex: form.orderIndex ?? 100,
        isActive: form.isActive,
      };
      await this.data.save('rubrics', rubric);
      this.toast.success(`Rubrica ${rubric.code} salva.`);
      this.rubricForm = null;
    } catch (err) {
      this.fail(err, 'Falha ao salvar a rubrica.');
    } finally {
      this.busy = false;
    }
  }

  async toggleRubric(rubric: RubricTemplate): Promise<void> {
    this.busy = true;
    try {
      await this.data.save('rubrics', { ...rubric, isActive: !rubric.isActive });
      this.toast.info(`Rubrica ${rubric.code} agora está ${rubric.isActive ? 'inativa' : 'ativa'}.`);
    } catch (err) {
      this.fail(err, 'Falha ao alterar a rubrica.');
    } finally {
      this.busy = false;
    }
  }

  async confirmDeleteRubric(rubric: RubricTemplate): Promise<void> {
    this.busy = true;
    try {
      await this.data.remove('rubrics', rubric.id);
      this.toast.success(`Rubrica ${rubric.code} removida dos modelos.`);
      this.rubricTarget.set(null);
    } catch (err) {
      this.fail(err, 'Falha ao excluir a rubrica.');
    } finally {
      this.busy = false;
    }
  }

  natureLabel(nature: 'earning' | 'deduction' | 'informative'): string {
    return NATURE_LABELS[nature];
  }

  natureBadge(nature: 'earning' | 'deduction' | 'informative'): string {
    switch (nature) {
      case 'earning':
        return 'badge-success';
      case 'deduction':
        return 'badge-danger';
      default:
        return 'badge-info';
    }
  }

  calcLabel(calcType: RubricCalcType): string {
    return CALC_TYPE_LABELS[calcType];
  }

  percentText(value: number | null): string {
    return value === null ? '—' : `${plain(value)}%`;
  }

  incidenceCells(rubric: RubricTemplate): { label: string; on: boolean }[] {
    return [
      { label: 'INSS', on: rubric.incidences.inss },
      { label: 'IRRF', on: rubric.incidences.irrf },
      { label: 'FGTS', on: rubric.incidences.fgts },
    ];
  }

  /** Rubrica que corresponde a uma regra pendente — só para ligar a lacuna ao cadastro. */
  rubricFor(topic: string): RubricTemplate | null {
    const needle = this.normalize(topic);
    return (
      this.rubrics().find(
        (rubric) => this.normalize(rubric.code) === needle || this.normalize(rubric.description).includes(needle),
      ) ?? null
    );
  }

  // -------------------------------------------------------------- utilidade

  /** Os card-estatísticos recebem string: o componente de estatística não formata número. */
  numText(value: number): string {
    return String(value);
  }

  /** Formata em pt-BR para as linhas de texto do template. */
  amount(value: number): string {
    return money(value);
  }

  private normalize(value: string): string {
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  private fail(err: unknown, fallback: string): void {
    this.toast.error(err instanceof Error ? err.message : fallback);
  }
}
