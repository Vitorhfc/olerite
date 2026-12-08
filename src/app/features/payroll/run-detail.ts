import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService, type LinePreview } from '../../core/data/payroll.service';
import {
  ITEM_SOURCE_LABELS,
  RUN_STATUS_LABELS,
  type ItemSource,
  type LineStatus,
  type ParameterOrigin,
  type PayrollItem,
  type PayrollLine,
  type PayrollParameters,
  type PayrollPeriod,
  type PayrollRun,
  type Project,
} from '../../core/domain/models';
import { PAYROLL_STEPS } from '../../core/payroll/engine';
import { HOLERITE_VECTORS } from '../../core/payroll/holerite-vectors';
import { ExcelService } from '../../core/spreadsheet/excel.service';
import {
  EmptyStateComponent,
  HeaderActionsDirective,
  ModalComponent,
  ModalFooterDirective,
  OriginChipComponent,
  PageHeaderComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { ToastService } from '../../shared/notifications/toast.service';
import { BrlPipe, CompetencyPipe } from '../../shared/pipes/format.pipes';

const RUN_STATUS_BADGES: Record<string, string> = {
  draft: 'badge badge-neutral badge-dot',
  calculated: 'badge badge-info badge-dot',
  reviewed: 'badge badge-success badge-dot',
  closed: 'badge badge-lav',
};

const LINE_STATUS_LABELS: Record<LineStatus, string> = {
  pending: 'Pendente',
  reviewed: 'Conferido',
  locked: 'Trancado',
};

const LINE_STATUS_BADGES: Record<LineStatus, string> = {
  pending: 'badge badge-warning badge-dot',
  reviewed: 'badge badge-success badge-dot',
  locked: 'badge badge-neutral',
};

const NATURE_LABELS: Record<PayrollItem['nature'], string> = {
  earning: 'Vencimento',
  deduction: 'Desconto',
  informative: 'Informativo',
};

const NATURE_BADGES: Record<PayrollItem['nature'], string> = {
  earning: 'badge badge-success',
  deduction: 'badge badge-danger',
  informative: 'badge badge-info',
};

const SOURCE_BADGES: Record<ItemSource, string> = {
  formula: 'badge badge-info',
  imported: 'badge badge-warning',
  manual: 'badge badge-neutral',
  receipt: 'badge badge-success',
};

const BASE_CODES = new Set(['SALARIO', 'BONUS', 'DSR_HE', 'ATRASO', 'AFAST_PREV']);

/** Os vetores sintéticos pertencem a esta matrícula de demonstração: é a única linha com comparação de referência. */
const RECEIPT_SAMPLE_REGISTRATION = 'DEMO-001';

type ReceiptKey = 'gross' | 'discounts' | 'net' | 'inss' | 'fgts';

interface ReceiptField {
  key: ReceiptKey;
  label: string;
  hint: string;
}

const RECEIPT_FIELDS: ReceiptField[] = [
  { key: 'gross', label: 'Total de vencimentos do recibo', hint: 'Some as verbas do holerite de papel.' },
  { key: 'discounts', label: 'Total de descontos do recibo', hint: 'INSS, VT, VR, IRRF e demais retenções.' },
  { key: 'net', label: 'Líquido do recibo', hint: 'O valor que o funcionário recebeu.' },
  { key: 'inss', label: 'INSS do recibo', hint: 'Deixe em branco se o recibo não destaca.' },
  { key: 'fgts', label: 'FGTS do recibo', hint: 'Encargo informativo, normalmente no rodapé.' },
];

interface ReceiptForm {
  gross: string;
  discounts: string;
  net: string;
  inss: string;
  fgts: string;
}

type SortKey = 'name' | 'gross' | 'discounts' | 'net';

const SORT_LABELS: Record<SortKey, string> = {
  name: 'nome',
  gross: 'vencimentos',
  discounts: 'descontos',
  net: 'líquido',
};

/** Parâmetros mostrados no rastreio, com valor efetivo e origem documentada. */
const TRACKED_PARAMS: { key: keyof PayrollParameters; label: string; format: (params: PayrollParameters) => string }[] = [
  { key: 'monthlySalary', label: 'Salário-base', format: (p) => p.monthlySalary.toFixed(2) },
  {
    key: 'payableDays',
    label: 'Dias pagáveis',
    format: (p) => `${p.payableDays}/${p.proportionalityDivisor} dias`,
  },
  { key: 'hourDivisor', label: 'Divisor de horas', format: (p) => String(p.hourDivisor) },
  { key: 'lateMultiplier', label: 'Multiplicador de atraso', format: (p) => String(p.lateMultiplier) },
  {
    key: 'dsrFactor',
    label: 'Fator de DSR',
    format: (p) => (p.dsrMode === 'calendar' ? 'modo calendário (domingos / dias úteis)' : String(p.dsrFactor)),
  },
  { key: 'vtPercent', label: 'Percentual de VT', format: (p) => `${p.vtPercent}%` },
  { key: 'vrAmount', label: 'Vale-refeição', format: (p) => (p.vrAmount === null ? 'não lançado' : p.vrAmount.toFixed(2)) },
  { key: 'bonusAmount', label: 'Bônus', format: (p) => (p.bonusAmount === null ? 'não lançado' : p.bonusAmount.toFixed(2)) },
  { key: 'inssBrackets', label: 'Faixas de INSS', format: (p) => `${p.inssBrackets.length} faixa(s)` },
  { key: 'fgtsPercent', label: 'FGTS', format: (p) => `${p.fgtsPercent}%` },
  { key: 'irrfBase', label: 'Base de IRRF', format: (p) => (p.irrfBase === null ? 'não informada' : p.irrfBase.toFixed(2)) },
];

function blankReceipt(): ReceiptForm {
  return { gross: '', discounts: '', net: '', inss: '', fgts: '' };
}

/** Rubricas que entram na base de INSS/FGTS: ajustá-las não reencadeia os descontos. */
function composesBase(code: string): boolean {
  return code.startsWith('HE_') || BASE_CODES.has(code);
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function centsOf(delta: number): string {
  return `${Math.round(delta * 100).toLocaleString('pt-BR')} centavos`;
}

/** ISO (data ou data-hora) em formato legível: 2026-10-20T18:00:00 → 20/10/2026 às 18:00. */
function stamp(value: string): string {
  const [date, time] = (value ?? '').split('T');
  const readable = date ? date.split('-').reverse().join('/') : '—';
  return time ? `${readable} às ${time.slice(0, 5)}` : readable;
}

/**
 * Folha de um projeto numa competência: linhas calculadas, rubricas com fórmula e origem,
 * conferência contra o recibo real e ajuste manual. Folha fechada bloqueia toda a edição.
 */
@Component({
  selector: 'olerite-run-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    HeaderActionsDirective,
    EmptyStateComponent,
    ModalComponent,
    ModalFooterDirective,
    OriginChipComponent,
    IconComponent,
    BrlPipe,
    CompetencyPipe,
  ],
  styles: `
    .head-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 14px;
    }
    .metric {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .metric-label {
      font-size: 0.64rem;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      font-weight: 600;
      color: var(--muted);
    }
    .metric-value {
      font-family: var(--mono);
      font-size: 1.2rem;
      font-weight: 680;
      color: var(--brand-800);
    }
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
    th.sortable {
      cursor: pointer;
      user-select: none;
    }
    th.sortable:hover {
      color: var(--brand-700);
    }
    th.is-sorted {
      color: var(--brand-800);
    }
    .issues {
      display: grid;
      gap: 10px;
      grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
    }
    .panel {
      position: sticky;
      top: 16px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      max-height: calc(100vh - 130px);
      overflow: auto;
    }
    .rubric {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 11px 13px;
      background: var(--panel-alt);
    }
    .rubric[data-adjusted='true'] {
      border-color: var(--line-strong);
      background: var(--butter);
    }
    .rubric-code {
      font-family: var(--mono);
      font-size: 0.74rem;
      font-weight: 660;
      color: var(--brand-800);
      letter-spacing: 0.04em;
    }
    .rule {
      font-family: var(--mono);
      font-size: 0.74rem;
      color: var(--ink-soft);
      word-break: break-word;
    }
    .adjust {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      margin-top: 10px;
      flex-wrap: wrap;
    }
    .adjust .field {
      min-width: 130px;
      flex: 1;
    }
    .trace {
      font-family: var(--mono);
      font-size: 0.78rem;
      color: var(--ink-soft);
      margin: 0;
      padding-left: 18px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .steps {
      margin: 0;
      padding-left: 20px;
      font-size: 0.82rem;
      color: var(--ink-soft);
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .param-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 0;
      border-bottom: 1px solid var(--line);
    }
    .param-line:last-of-type {
      border-bottom: none;
    }
    .cmp-row {
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) repeat(3, minmax(86px, 0.6fr));
      gap: 10px;
      align-items: baseline;
      padding: 10px 0;
      border-bottom: 1px solid var(--line);
    }
    .cmp-head {
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      font-weight: 620;
    }
    .diff {
      color: var(--danger);
      font-weight: 660;
    }
    .diff[data-zero='true'] {
      color: var(--success);
      font-weight: 560;
    }
    @media (max-width: 1100px) {
      .panel {
        position: static;
        max-height: none;
      }
    }
  `,
  template: `
    @let run = runRef();
    @if (!run) {
      <olerite-empty
        icon="○"
        title="Folha não encontrada"
        description="Este endereço não aponta para nenhuma folha calculada. Ela pode ter sido excluída junto com o projeto."
      >
        <a class="btn btn-soft" routerLink="/folha">
          <olerite-icon name="folha" [size]="15" />
          Voltar para o cálculo da folha
        </a>
      </olerite-empty>
    } @else {
      <olerite-page-header [title]="project()?.name ?? 'Projeto removido'" icon="folha" eyebrow="Folha calculada" [description]="headerHint(run)">
        <div oleriteHeaderActions class="row wrap">
          <a class="btn btn-soft" routerLink="/planilhas">
            <olerite-icon name="baixar" [size]="14" />
            Exportar planilha
          </a>
          <button type="button" class="btn" [disabled]="locked() || busy()" (click)="askRecalc()">
            <olerite-icon name="reload" [size]="14" />
            Recalcular tudo
          </button>
          @if (run.status === 'closed') {
            <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="reopen()">
              <olerite-icon name="editar" [size]="14" />
              Reabrir folha
            </button>
          } @else {
            <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="askClose()">
              <olerite-icon name="check" [size]="14" />
              Fechar folha
            </button>
          }
          <a class="btn btn-ghost" routerLink="/folha">Voltar</a>
        </div>
      </olerite-page-header>

      <section class="card">
        <div class="head-grid">
          <div class="metric">
            <span class="metric-label">Competência</span>
            <span class="metric-value">{{ run.competency | competency }}</span>
          </div>
          <div class="metric">
            <span class="metric-label">Status</span>
            <span><span [class]="statusBadge(run.status)" [title]="closeHint(run)">{{ statusLabel(run.status) }}</span></span>
          </div>
          <div class="metric">
            <span class="metric-label">Efetivo</span>
            <span class="metric-value">{{ totals().headcount }}</span>
          </div>
          <div class="metric">
            <span class="metric-label">Vencimentos</span>
            <span class="metric-value">{{ totals().gross | brl }}</span>
          </div>
          <div class="metric">
            <span class="metric-label">Descontos</span>
            <span class="metric-value">{{ totals().discounts | brl }}</span>
          </div>
          <div class="metric">
            <span class="metric-label">Líquido</span>
            <span class="metric-value">{{ totals().net | brl }}</span>
          </div>
          <div class="metric">
            <span class="metric-label">INSS da folha</span>
            <span class="metric-value">{{ totals().inss | brl }}</span>
          </div>
          <div class="metric">
            <span class="metric-label">FGTS (encargo)</span>
            <span class="metric-value">{{ totals().fgts | brl }}</span>
          </div>
        </div>
        <hr class="divider" />
        <p class="tiny muted">{{ cycleText(run) }}</p>
      </section>

      @if (locked()) {
        <div class="banner banner-info">
          <olerite-icon name="conexao" [size]="16" />
          <span>Folha fechada: recálculo, ajustes de rubrica e status de linha estão bloqueados. Reabra para editar.</span>
        </div>
      }

      <section class="card card--pad0">
        <header class="card-header">
          <h2>Avisos consolidados da folha</h2>
          <span class="hint">{{ issues().length }} ponto(s) de atenção</span>
        </header>
        <div class="card-body">
          @if (issues().length === 0) {
            <div class="banner banner-success">
              <olerite-icon name="check" [size]="16" />
              <span>Todas as linhas foram conferidas, nenhuma rubrica de base foi ajustada e o motor não apontou pendência.</span>
            </div>
          } @else {
            <div class="issues">
              @for (issue of issues(); track issue.code) {
                <div
                  class="banner"
                  [class.banner-warning]="issue.tone === 'warning'"
                  [class.banner-info]="issue.tone === 'info'"
                >
                  <olerite-icon name="alerta" [size]="15" />
                  <span>
                    <strong class="small">{{ issue.title }}</strong>
                    <span class="tiny muted"> — {{ issue.detail }}</span>
                  </span>
                </div>
              }
            </div>
          }
        </div>
      </section>

      <div class="toolbar">
        <div class="search">
          <olerite-icon name="busca" [size]="15" />
          <input
            class="input"
            type="search"
            placeholder="Buscar por nome ou matrícula"
            [ngModel]="search()"
            (ngModelChange)="search.set($event)"
          />
        </div>
        @for (option of statusChoices; track option.value) {
          <button
            type="button"
            class="chip"
            [attr.aria-pressed]="lineFilter() === option.value"
            (click)="lineFilter.set(option.value)"
          >
            {{ option.label }}
          </button>
        }
        <span class="hint">{{ lines().length }} de {{ allLines().length }} linha(s) · ordenado por {{ sortHint() }}</span>
      </div>

      <div class="split">
        <section class="card card--pad0">
          <div class="table-wrap">
            <table class="table table-clickable">
              <thead>
                <tr>
                  <th>Matrícula</th>
                  <th>Nome</th>
                  <th>Cargo</th>
                  <th>Situação</th>
                  <th class="right sortable" [class.is-sorted]="sortKey() === 'gross'" (click)="toggleSort('gross')">Vencimentos</th>
                  <th class="right sortable" [class.is-sorted]="sortKey() === 'discounts'" (click)="toggleSort('discounts')">Descontos</th>
                  <th class="right sortable" [class.is-sorted]="sortKey() === 'net'" (click)="toggleSort('net')">Líquido</th>
                  <th class="right">Base INSS</th>
                  <th class="right">FGTS</th>
                  <th>Status da linha</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (line of lines(); track line.id) {
                  <tr
                    [class.is-selected]="selectedId() === line.id"
                    tabindex="0"
                    (click)="select(line.id)"
                    (keydown.enter)="select(line.id)"
                  >
                    <td class="num">{{ line.registration }}</td>
                    <td class="strong">{{ line.employeeName }}</td>
                    <td class="muted">{{ line.roleTitle ?? '—' }}</td>
                    <td class="nowrap">{{ situation(line) }}</td>
                    <td class="right num">{{ line.gross | brl }}</td>
                    <td class="right num">{{ line.discounts | brl }}</td>
                    <td class="right num strong">{{ line.net | brl }}</td>
                    <td class="right num muted">{{ line.inssBase | brl }}</td>
                    <td class="right num muted">{{ line.fgtsAmount | brl }}</td>
                    <td>
                      <span [class]="lineBadge(line.status)">{{ lineLabel(line.status) }}</span>
                      @if (hasAdjustment(line)) {
                        <span class="badge badge-warning" title="Ajuste manual aplicado nesta linha">ajustada</span>
                      }
                    </td>
                    <td class="right">
                      <a
                        class="btn btn-ghost btn-icon"
                        [title]="'Abrir holerite de ' + line.employeeName"
                        [routerLink]="['/holerite', line.id]"
                        (click)="$event.stopPropagation()"
                      >
                        <olerite-icon name="document" [size]="14" />
                      </a>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="11">
                      <div class="empty">
                        <div class="empty-icon">○</div>
                        <strong>Nenhuma linha nesta seleção</strong>
                        <p class="small">{{ emptyTableHint() }}</p>
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <div class="card-footer row-between">
            <span class="hint">Clique em uma linha para ver rubricas, conferir o recibo e ajustar valores.</span>
            <span class="hint">Líquido listado: {{ listedNet() | brl }}</span>
          </div>
        </section>

        <aside class="panel">
          @let line = selectedLine();
          @if (!line) {
            <div class="card">
              <olerite-empty
                icon="◇"
                title="Sem linha selecionada"
                description="Escolha um funcionário na tabela para abrir as rubricas, a conferência contra o recibo e o rastreio do cálculo."
              />
            </div>
          } @else {
            <div class="card stack-sm">
              <div class="row-between">
                <div class="stack-sm" style="min-width:0">
                  <h3 class="truncate">{{ line.employeeName }}</h3>
                  <span class="tiny muted mono">{{ line.registration }} · {{ line.roleTitle ?? 'sem cargo registrado' }}</span>
                </div>
                <span [class]="lineBadge(line.status)">{{ lineLabel(line.status) }}</span>
              </div>
              <div class="row wrap">
                <a class="btn btn-sm btn-soft" [routerLink]="['/holerite', line.id]">
                  <olerite-icon name="document" [size]="14" />
                  Abrir holerite
                </a>
                <button type="button" class="btn btn-sm" [disabled]="locked() || busy()" (click)="openReceipt(line)">
                  <olerite-icon name="check" [size]="14" />
                  Conferir contra o recibo
                </button>
                <button type="button" class="btn btn-sm btn-ghost" [disabled]="locked() || busy()" (click)="recalcLine(line)">
                  <olerite-icon name="reload" [size]="14" />
                  Recalcular linha
                </button>
              </div>
            </div>

            <div class="card card--pad0">
              <header class="card-header">
                <div class="tabs">
                  <button type="button" class="tab" [attr.aria-selected]="tab() === 'items'" (click)="tab.set('items')">Rubricas</button>
                  <button type="button" class="tab" [attr.aria-selected]="tab() === 'trace'" (click)="tab.set('trace')">
                    Ver rastreio do cálculo
                  </button>
                </div>
                <span class="hint">{{ tab() === 'items' ? line.items.length : PAYROLL_STEPS.length }} itens</span>
              </header>

              <div class="card-body stack">
                @if (tab() === 'items') {
                  <p class="hint">
                    Cada rubrica traz a fórmula usada e a origem do número. O ajuste manual substitui só o valor daquela
                    rubrica — INSS e FGTS permanecem apurados sobre a base do ciclo.
                  </p>

                  @for (item of line.items; track item.code) {
                    <article class="rubric" [attr.data-adjusted]="isAdjusted(line, item.code) ? 'true' : 'false'">
                      <div class="row-between">
                        <div class="stack-sm" style="min-width:0">
                          <span class="rubric-code">{{ item.code }}</span>
                          <span class="small strong">{{ item.description }}</span>
                        </div>
                        <div class="stack-sm right">
                          <span class="mono strong">{{ item.amount | brl }}</span>
                          @if (item.unit) {
                            <span class="tiny muted">{{ item.unit }}</span>
                          }
                        </div>
                      </div>

                      <div class="row wrap" style="margin-top:8px">
                        <span [class]="natureBadge(item.nature)">{{ natureLabel(item.nature) }}</span>
                        <span [class]="sourceBadge(item.source)" [title]="sourceHint(item.source)">{{ sourceLabel(item.source) }}</span>
                        @if (itemOrigin(item.code); as origin) {
                          <olerite-origin [origin]="origin" />
                        }
                        @if (composesBaseFlag(item.code)) {
                          <span class="badge badge-lav">compõe a base</span>
                        }
                        @if (isAdjusted(line, item.code)) {
                          <span class="badge badge-warning">corrigido pelo RH</span>
                        }
                      </div>

                      <p class="rule" style="margin-top:8px">{{ item.rule }}</p>

                      <div class="adjust">
                        <label class="field">
                          <span class="field-label">Ajuste manual (R$)</span>
                          <input
                            class="input mono"
                            type="text"
                            inputmode="decimal"
                            [placeholder]="item.amount.toFixed(2)"
                            [disabled]="locked()"
                            [ngModel]="adjustValue(item.code)"
                            (ngModelChange)="setAdjustValue(item.code, $event)"
                          />
                        </label>
                        <button
                          type="button"
                          class="btn btn-sm btn-primary"
                          [disabled]="locked() || busy() || adjustValue(item.code) === ''"
                          (click)="applyAdjustment(line, item)"
                        >
                          Aplicar ajuste
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          [disabled]="locked() || busy() || !isAdjusted(line, item.code)"
                          (click)="clearAdjustment(line, item)"
                        >
                          Limpar ajuste
                        </button>
                      </div>

                      @if (composesBaseFlag(item.code)) {
                        <p class="hint" style="margin-top:8px">
                          {{ item.description }} compõe a base de INSS e FGTS. Ajustar manualmente não recalcula o INSS nem
                          o FGTS em cascata: confira o recibo desta linha antes de fechar.
                        </p>
                      }
                    </article>
                  } @empty {
                    <p class="hint">Esta linha não tem rubricas gravadas. Recalcule a linha para recriar o cálculo.</p>
                  }

                  <hr class="divider" />
                  <div class="stack-sm">
                    <span class="metric-label">Status da linha</span>
                    <div class="row wrap">
                      @for (option of lineStatusChoices; track option.value) {
                        <button
                          type="button"
                          class="chip"
                          [attr.aria-pressed]="line.status === option.value"
                          [disabled]="locked() || busy()"
                          (click)="changeLineStatus(line, option.value)"
                        >
                          {{ option.label }}
                        </button>
                      }
                    </div>
                    <p class="hint">Trancado mantém o valor calculado e impede novos ajustes nesta linha.</p>
                  </div>
                } @else {
                  @if (selectedPreview(); as preview) {
                    <div class="stack-sm">
                      <h4>Passos do cálculo</h4>
                      <ol class="steps">
                        @for (step of PAYROLL_STEPS; track step) {
                          <li>{{ step }}</li>
                        }
                      </ol>
                    </div>

                    <div class="stack-sm">
                      <h4>Rastreio desta linha</h4>
                      <ol class="trace">
                        @for (entry of preview.calculation.trace; track $index) {
                          <li>{{ entry }}</li>
                        }
                      </ol>
                    </div>

                    @if (preview.calculation.warnings.length) {
                      <div class="stack-sm">
                        <h4>Alertas do motor para esta linha</h4>
                        @for (warning of preview.calculation.warnings; track warning.code) {
                          <div class="banner banner-warning">
                            <olerite-icon name="alerta" [size]="15" />
                            <span>{{ warning.message }}</span>
                          </div>
                        }
                      </div>
                    }

                    <div class="stack-sm">
                      <h4>Origem dos parâmetros usados</h4>
                      @for (row of originRows(preview); track row.key) {
                        <div class="param-line">
                          <span class="small">{{ row.label }}</span>
                          <span class="row nowrap">
                            <span class="mono small">{{ row.value }}</span>
                            <olerite-origin [origin]="row.origin" />
                          </span>
                        </div>
                      }
                      <p class="hint">
                        Valor-hora {{ preview.calculation.hourlyRate.toFixed(6) }} · base de INSS
                        {{ preview.calculation.inssBase | brl }} · líquido calculado {{ preview.calculation.net | brl }}.
                      </p>
                    </div>
                  } @else {
                    <p class="hint">
                      A alocação desta linha não existe mais, então o rastreio não pode ser refeito. Os valores persistidos
                      continuam disponíveis na tabela e no holerite.
                    </p>
                  }
                }
              </div>
            </div>
          }
        </aside>
      </div>
    }

    @if (receiptTarget(); as target) {
      <olerite-modal size="wide" title="Conferir contra valores de referência" [subtitle]="target.name + ' · matrícula ' + target.registration" (closed)="receiptTarget.set(null)">
        <p class="hint">
          Digite os totais como aparecem no recibo em papel. A comparação mostra a diferença em centavos e não altera
          nada: para corrigir o cálculo use o ajuste manual por rubrica.
        </p>

        @if (reference(); as vector) {
          <div class="banner banner-info" style="margin: 14px 0">
            <olerite-icon name="document" [size]="15" />
            <span class="grow">Valores sintéticos de referência para esta competência: {{ vector.label }}.</span>
            <button type="button" class="btn btn-sm" (click)="useReference()">
              <olerite-icon name="baixar" [size]="13" />
              Preencher com o recibo de referência
            </button>
          </div>
        }

        <div class="form-grid">
          @for (field of receiptFields; track field.key) {
            <label class="field">
              <span class="field-label">{{ field.label }}</span>
              <input
                class="input mono"
                type="text"
                inputmode="decimal"
                placeholder="0,00"
                [ngModel]="receiptForm()[field.key]"
                (ngModelChange)="setReceiptValue(field.key, $event)"
              />
              <span class="hint">{{ field.hint }}</span>
            </label>
          }
        </div>

        @if (comparison().length) {
          <div style="margin-top:16px">
            <div class="cmp-row">
              <span class="cmp-head">Total</span>
              <span class="cmp-head right">Recibo</span>
              <span class="cmp-head right">Calculado</span>
              <span class="cmp-head right">Diferença</span>
            </div>
            @for (row of comparison(); track row.key) {
              <div class="cmp-row">
                <span class="small strong">
                  {{ row.label }}
                  @if (row.affectsBase) {
                    <span class="badge badge-lav">compõe a base</span>
                  }
                </span>
                <span class="mono right">{{ row.expected | brl }}</span>
                <span class="mono right">{{ row.calculated | brl }}</span>
                <span class="mono right diff" [attr.data-zero]="row.delta === 0 ? 'true' : 'false'">
                  {{ row.delta | brl }}
                  <span class="tiny muted">{{ cents(row.delta) }}</span>
                </span>
              </div>
            }
            @if (hasBaseDiff()) {
              <div class="banner banner-warning" style="margin-top:12px">
                <olerite-icon name="alerta" [size]="15" />
                <span>
                  A divergência atinge um total que compõe a base de INSS/FGTS. Ajustar apenas essa rubrica não reequilibra
                  os descontos: confira o INSS e o FGTS desta linha depois do ajuste.
                </span>
              </div>
            }
          </div>
        } @else {
          <p class="hint" style="margin-top:14px">Preencha pelo menos um total para ver a comparação.</p>
        }

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="clearReceiptForm()">Limpar campos</button>
          <button type="button" class="btn btn-soft" [disabled]="!comparison().length || locked()" (click)="markReviewed(target.id)">
            <olerite-icon name="check" [size]="14" />
            Marcar linha como conferida
          </button>
          <button type="button" class="btn" (click)="receiptTarget.set(null)">Fechar</button>
        </div>
      </olerite-modal>
    }

    @if (recalcConfirm()) {
      <olerite-modal size="narrow" title="Recalcular toda a folha" [subtitle]="scopeLabel()" (closed)="recalcConfirm.set(false)">
        <div class="banner banner-danger">
          <olerite-icon name="alerta" [size]="16" />
          <span>
            Recalcular recria as linhas a partir do ponto e dos parâmetros de hoje e descarta os ajustes manuais guardados
            nesta folha. O status de conferência de cada linha permanece.
          </span>
        </div>
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="recalcConfirm.set(false)">Cancelar</button>
          <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="confirmRecalc()">
            <olerite-icon name="reload" [size]="14" />
            Recalcular tudo
          </button>
        </div>
      </olerite-modal>
    }

    @if (closeConfirm()) {
      <olerite-modal size="narrow" title="Fechar a folha" [subtitle]="scopeLabel()" (closed)="closeConfirm.set(false)">
        <div class="banner banner-warning">
          <olerite-icon name="alerta" [size]="16" />
          <span>
            Depois de fechada, a folha não aceita recálculo, ajuste de rubrica nem mudança de status de linha. Hoje há
            {{ pendingCount() }} linha(s) pendentes de conferência.
          </span>
        </div>
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="closeConfirm.set(false)">Cancelar</button>
          <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="confirmClose()">
            <olerite-icon name="check" [size]="14" />
            Fechar folha
          </button>
        </div>
      </olerite-modal>
    }
  `,
})
export class RunDetailComponent implements OnInit {
  /** Recebido da rota via withComponentInputBinding. */
  readonly runId = input<string>('');

  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly toast = inject(ToastService);

  readonly receiptFields = RECEIPT_FIELDS;
  readonly PAYROLL_STEPS = PAYROLL_STEPS;
  readonly statusChoices: { value: 'all' | LineStatus; label: string }[] = [
    { value: 'all', label: 'Todas as linhas' },
    { value: 'pending', label: 'Pendentes' },
    { value: 'reviewed', label: 'Conferidas' },
    { value: 'locked', label: 'Trancadas' },
  ];
  readonly lineStatusChoices: { value: LineStatus; label: string }[] = [
    { value: 'pending', label: 'Pendente' },
    { value: 'reviewed', label: 'Conferido' },
    { value: 'locked', label: 'Trancado' },
  ];

  readonly busy = signal(false);
  readonly search = signal('');
  readonly lineFilter = signal<'all' | LineStatus>('all');
  readonly sortKey = signal<SortKey>('name');
  readonly sortDesc = signal(false);
  readonly selectedId = signal<string | null>(null);
  readonly tab = signal<'items' | 'trace'>('items');
  readonly adjustValues = signal<Record<string, string>>({});
  readonly recalcConfirm = signal(false);
  readonly closeConfirm = signal(false);

  /** Linha aberta no modal de conferência (id + rótulos, para não depender do estado da folha). */
  readonly receiptTarget = signal<{ id: string; name: string; registration: string } | null>(null);
  readonly receiptForm = signal<ReceiptForm>(blankReceipt());

  readonly db = computed(() => this.data.db());

  readonly runRef = computed<PayrollRun | undefined>(() => {
    const id = this.runId();
    return id ? this.payroll.runOf(id) : undefined;
  });

  readonly project = computed<Project | null>(() => {
    const run = this.runRef();
    if (!run) return null;
    return this.db().projects.find((project) => project.id === run.projectId) ?? null;
  });

  readonly period = computed<PayrollPeriod | undefined>(() => {
    const run = this.runRef();
    if (!run) return undefined;
    return this.db().periods.find((period) => period.id === run.periodId) ?? this.payroll.periodFor(run.competency);
  });

  readonly allLines = computed<PayrollLine[]>(() => {
    const run = this.runRef();
    return run ? this.payroll.linesOf(run.id) : [];
  });

  readonly totals = computed(() => {
    const run = this.runRef();
    if (!run) return { headcount: 0, gross: 0, discounts: 0, net: 0, fgts: 0, inss: 0 };
    return this.payroll.totalsOfRun(run.id);
  });

  readonly locked = computed(() => this.runRef()?.status === 'closed');

  readonly lines = computed<PayrollLine[]>(() => {
    const query = normalize(this.search());
    const filter = this.lineFilter();
    const key = this.sortKey();
    const desc = this.sortDesc();
    return this.allLines()
      .filter((line) => (filter === 'all' ? true : line.status === filter))
      .filter((line) =>
        query === ''
          ? true
          : [line.employeeName, line.registration, line.roleTitle ?? ''].some((field) => normalize(field).includes(query)),
      )
      .sort((a, b) => {
        const order = key === 'name' ? a.employeeName.localeCompare(b.employeeName) : a[key] - b[key];
        return desc ? -order : order;
      });
  });

  readonly selectedLine = computed<PayrollLine | null>(() => {
    const lines = this.allLines();
    const id = this.selectedId();
    const chosen = id ? lines.find((line) => line.id === id) : undefined;
    return chosen ?? lines[0] ?? null;
  });

  readonly selectedPreview = computed<LinePreview | null>(() => {
    const line = this.selectedLine();
    const run = this.runRef();
    if (!line || !run) return null;
    return this.payroll.preview(line.assignmentId, run.competency);
  });

  /** Diferença entre o recibo — digitado agora ou importado antes — e os valores persistidos da linha. */
  readonly comparison = computed(() => {
    const target = this.receiptTarget();
    const form = this.receiptForm();
    if (!target) return [];
    const receipt: Partial<Record<ReceiptKey, number>> = {};
    for (const field of RECEIPT_FIELDS) {
      const value = ExcelService.toNumber(form[field.key]);
      if (value !== null) receipt[field.key] = value;
    }
    return this.payroll.compareWithReceipt(target.id, receipt);
  });

  /**
   * Totais sintéticos de referência para a competência (vetores de teste).
   * Só faz sentido para a matrícula analisada na inversão — nas demais linhas fica oculto.
   */
  readonly reference = computed(() => {
    const target = this.receiptTarget();
    const run = this.runRef();
    if (!target || !run || target.registration !== RECEIPT_SAMPLE_REGISTRATION) return null;
    return HOLERITE_VECTORS.find((vector) => vector.competency === run.competency) ?? null;
  });

  readonly issues = computed(() => {
    const run = this.runRef();
    const lines = this.allLines();
    const list: { code: string; title: string; detail: string; tone: string }[] = [];

    const adjusted = lines.filter((line) => this.hasAdjustment(line));
    if (adjusted.length) {
      list.push({
        code: 'adjusted',
        title: `${adjusted.length} linha(s) com divergência ajustada`,
        detail: 'Ajuste manual aplicado: INSS e FGTS não são reencadeados a partir da rubrica corrigida.',
        tone: 'warning',
      });
    }

    const pending = lines.filter((line) => line.status === 'pending');
    if (pending.length) {
      list.push({
        code: 'pending',
        title: `${pending.length} linha(s) pendentes de conferência`,
        detail: 'Compare contra os documentos oficiais antes de fechar a folha.',
        tone: 'info',
      });
    }

    const withoutIrrfBase = lines.filter((line) => line.irrfBase === null || line.irrfBase === undefined);
    if (withoutIrrfBase.length) {
      list.push({
        code: 'irrf',
        title: `${withoutIrrfBase.length} linha(s) com IRRF sem base`,
        detail: 'A fórmula da base de IRRF não é comprovada pelos recibos: o motor não presume nada.',
        tone: 'warning',
      });
    }

    if (run && lines.length && lines.length <= 120) {
      const codes = new Map<string, { message: string; count: number }>();
      for (const line of lines) {
        const preview = this.payroll.preview(line.assignmentId, run.competency);
        for (const warning of preview?.calculation.warnings ?? []) {
          const current = codes.get(warning.code);
          if (current) current.count += 1;
          else codes.set(warning.code, { message: warning.message, count: 1 });
        }
      }
      for (const [code, entry] of codes) {
        list.push({
          code: `motor-${code}`,
          title: `${entry.count} linha(s) com alerta do motor`,
          detail: entry.message,
          tone: 'info',
        });
      }
    }

    return list;
  });

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
  }

  // ------------------------------------------------------------ cabeçalho

  statusLabel(status: PayrollRun['status']): string {
    return RUN_STATUS_LABELS[status];
  }

  statusBadge(status: PayrollRun['status']): string {
    return RUN_STATUS_BADGES[status] ?? 'badge badge-neutral';
  }

  closeHint(run: PayrollRun): string {
    return run.closedAt ? `Fechada em ${stamp(run.closedAt)}` : 'Edição liberada';
  }

  headerHint(run: PayrollRun): string {
    return `Valores apurados pelo motor a partir do ponto e dos parâmetros vigentes — conferir cada linha contra os documentos oficiais antes de fechar. Status: ${RUN_STATUS_LABELS[run.status]}.`;
  }

  cycleText(run: PayrollRun): string {
    const period = this.period();
    if (!period) return `Competência ${run.competency} sem período cadastrado: o ciclo foi presumido pelo mês civil.`;
    const close = period.closeOn ? `fechamento em ${stamp(period.closeOn)}` : 'sem data de fechamento';
    return (
      `Ciclo de apuração: ${stamp(period.startsOn)} até ${stamp(period.endsOn)} · ${close} · ` +
      `${period.businessDays} dias úteis e ${period.sundays} domingo(s) · folha gerada em ${stamp(run.createdAt)}.`
    );
  }

  scopeLabel(): string {
    const run = this.runRef();
    return run ? `${this.project()?.name ?? 'Projeto'} · ${run.competency}` : '';
  }

  situation(line: PayrollLine): string {
    const employee = this.db().employees.find((row) => row.id === line.employeeId);
    if (employee?.terminationDate) return 'Desligado';
    const assignment = this.db().assignments.find((row) => row.id === line.assignmentId);
    if (assignment && !assignment.isActive) return 'Vínculo encerrado';
    return 'Ativo';
  }

  emptyTableHint(): string {
    if (this.allLines().length === 0) {
      return 'A folha foi gerada sem funcionários alocados nesta competência. Aloque o time em Projetos e recalcule.';
    }
    return 'Ajuste a busca ou o filtro de status para encontrar a linha.';
  }

  // ------------------------------------------------------------ tabela

  lineLabel(status: LineStatus): string {
    return LINE_STATUS_LABELS[status];
  }

  lineBadge(status: LineStatus): string {
    return LINE_STATUS_BADGES[status];
  }

  natureLabel(nature: PayrollItem['nature']): string {
    return NATURE_LABELS[nature];
  }

  natureBadge(nature: PayrollItem['nature']): string {
    return NATURE_BADGES[nature];
  }

  sourceLabel(source: ItemSource): string {
    return ITEM_SOURCE_LABELS[source];
  }

  sourceBadge(source: ItemSource): string {
    return SOURCE_BADGES[source];
  }

  sourceHint(source: ItemSource): string {
    return source === 'formula'
      ? 'Valor apurado por fórmula do motor de cálculo'
      : `Valor ${ITEM_SOURCE_LABELS[source].toLowerCase()} no cadastro, não por fórmula`;
  }

  composesBaseFlag(code: string): boolean {
    return composesBase(code);
  }

  /** Origem documental da rubrica, lida do recálculo ao vivo (preview) quando disponível. */
  itemOrigin(code: string): ParameterOrigin | null {
    const item = this.selectedPreview()?.calculation.items.find((entry) => entry.code === code);
    return item ? item.origin : null;
  }

  toggleSort(key: SortKey): void {
    if (this.sortKey() === key) {
      this.sortDesc.update((value) => !value);
      return;
    }
    this.sortKey.set(key);
    this.sortDesc.set(key !== 'name');
  }

  sortHint(): string {
    return `${SORT_LABELS[this.sortKey()]} (${this.sortDesc() ? 'decrescente' : 'crescente'})`;
  }

  listedNet(): number {
    return Math.round(this.lines().reduce((acc, line) => acc + line.net, 0) * 100) / 100;
  }

  pendingCount(): number {
    return this.allLines().filter((line) => line.status === 'pending').length;
  }

  select(lineId: string): void {
    this.selectedId.set(lineId);
    this.adjustValues.set({});
    this.tab.set('items');
  }

  // ------------------------------------------------------------ rubricas

  hasAdjustment(line: PayrollLine): boolean {
    return Object.keys(line.adjustments ?? {}).length > 0;
  }

  isAdjusted(line: PayrollLine, code: string): boolean {
    return line.adjustments ? Object.prototype.hasOwnProperty.call(line.adjustments, code) : false;
  }

  adjustValue(code: string): string {
    return this.adjustValues()[code] ?? '';
  }

  setAdjustValue(code: string, value: string): void {
    this.adjustValues.update((current) => ({ ...current, [code]: value }));
  }

  applyAdjustment(line: PayrollLine, item: PayrollItem): void {
    const amount = ExcelService.toNumber(this.adjustValue(item.code));
    if (amount === null) {
      this.toast.error('Valor do ajuste inválido. Use 1234,56 ou R$ 1.234,56.');
      return;
    }
    void this.writeAdjustment(line, item, amount);
  }

  clearAdjustment(line: PayrollLine, item: PayrollItem): void {
    void this.writeAdjustment(line, item, null);
  }

  private async writeAdjustment(line: PayrollLine, item: PayrollItem, amount: number | null): Promise<void> {
    this.busy.set(true);
    try {
      await this.payroll.setAdjustment(line.id, item.code, amount);
      this.adjustValues.set({});
      const lineRefreshed = this.payroll.lineOf(line.id);
      const back = lineRefreshed ? ` Líquido agora ${lineRefreshed.net.toFixed(2)} R$.` : '';
      this.toast.success(
        amount === null
          ? `${item.description} voltou ao valor calculado.${back}`
          : `${item.description} ajustado para ${amount.toFixed(2)}.${composesBase(item.code) ? ' Rubrica de base ajustada: confira INSS e FGTS.' : ''}`,
      );
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao gravar o ajuste da rubrica.');
    } finally {
      this.busy.set(false);
    }
  }

  async recalcLine(line: PayrollLine): Promise<void> {
    this.busy.set(true);
    try {
      await this.payroll.recalculateLine(line.id);
      this.adjustValues.set({});
      this.toast.success(`Linha de ${line.employeeName} recalculada com o ponto e os parâmetros de hoje.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao recalcular a linha.');
    } finally {
      this.busy.set(false);
    }
  }

  async changeLineStatus(line: PayrollLine, status: LineStatus): Promise<void> {
    this.busy.set(true);
    try {
      await this.payroll.setLineStatus(line.id, status);
      this.toast.success(`${line.employeeName}: linha marcada como ${LINE_STATUS_LABELS[status].toLowerCase()}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao atualizar o status da linha.');
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------ conferência

  openReceipt(line: PayrollLine): void {
    this.receiptForm.set(blankReceipt());
    this.receiptTarget.set({ id: line.id, name: line.employeeName, registration: line.registration });
  }

  /** Preenche o formulário com os totais comprovados do recibo da competência. */
  useReference(): void {
    const expected = this.reference()?.expected;
    if (!expected) return;
    this.receiptForm.set({
      gross: this.field(expected.gross),
      discounts: this.field(expected.discounts),
      net: this.field(expected.net),
      inss: this.field(expected.inss),
      fgts: this.field(expected.fgts),
    });
    this.toast.info('Totais do recibo de referência aplicados no formulário.');
  }

  private field(value: number | undefined): string {
    return value === undefined ? '' : value.toFixed(2).replace('.', ',');
  }

  setReceiptValue(key: ReceiptKey, value: string): void {
    this.receiptForm.update((current) => ({ ...current, [key]: value }));
  }

  clearReceiptForm(): void {
    this.receiptForm.set(blankReceipt());
  }

  hasBaseDiff(): boolean {
    return this.comparison().some((row) => row.affectsBase && row.delta !== 0);
  }

  cents(delta: number): string {
    return centsOf(delta);
  }

  async markReviewed(lineId: string): Promise<void> {
    const line = this.payroll.lineOf(lineId);
    if (line) await this.changeLineStatus(line, 'reviewed');
    this.receiptTarget.set(null);
  }

  originRows(preview: LinePreview): { key: string; label: string; value: string; origin: ParameterOrigin }[] {
    const origins: Partial<Record<keyof PayrollParameters, ParameterOrigin>> = preview.parameters.origins ?? {};
    return TRACKED_PARAMS.map((entry) => ({
      key: entry.key,
      label: entry.label,
      value: entry.format(preview.parameters),
      origin: origins[entry.key] ?? 'manual',
    }));
  }

  // ------------------------------------------------------------ folha

  askRecalc(): void {
    this.recalcConfirm.set(true);
  }

  async confirmRecalc(): Promise<void> {
    const run = this.runRef();
    if (!run) return;
    this.busy.set(true);
    this.recalcConfirm.set(false);
    try {
      const { headcount } = await this.payroll.generateRun(run.projectId, run.competency);
      this.adjustValues.set({});
      this.toast.success(`Folha recalculada: ${headcount} funcionário(s) em ${run.competency}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao recalcular a folha.');
    } finally {
      this.busy.set(false);
    }
  }

  askClose(): void {
    this.closeConfirm.set(true);
  }

  async confirmClose(): Promise<void> {
    const run = this.runRef();
    if (!run) return;
    this.busy.set(true);
    this.closeConfirm.set(false);
    try {
      await this.payroll.setRunStatus(run.id, 'closed');
      this.toast.success('Folha fechada: edição bloqueada até a reabertura.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao fechar a folha.');
    } finally {
      this.busy.set(false);
    }
  }

  async reopen(): Promise<void> {
    const run = this.runRef();
    if (!run) return;
    this.busy.set(true);
    try {
      await this.payroll.setRunStatus(run.id, 'calculated');
      this.toast.success('Folha reaberta para conferência.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao reabrir a folha.');
    } finally {
      this.busy.set(false);
    }
  }
}
