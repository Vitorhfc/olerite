import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService, type LinePreview } from '../../core/data/payroll.service';
import {
  ITEM_SOURCE_LABELS,
  ORIGIN_LABELS,
  RUN_STATUS_LABELS,
  type Company,
  type ParameterOrigin,
  type PayrollItem,
  type PayrollLine,
  type PayrollParameters,
} from '../../core/domain/models';
import { EmptyStateComponent } from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { BrlPipe, CompetencyPipe } from '../../shared/pipes/format.pipes';

/** Parâmetros que o rodapé do holerite declara a origem. */
const PARAM_LINES: { key: keyof PayrollParameters; label: string; format: (p: PayrollParameters) => string }[] = [
  { key: 'monthlySalary', label: 'Salário-base mensal', format: (p) => p.monthlySalary.toFixed(2) },
  { key: 'payableDays', label: 'Dias pagáveis do ciclo', format: (p) => `${p.payableDays}/${p.proportionalityDivisor}` },
  { key: 'hourDivisor', label: 'Divisor de horas', format: (p) => String(p.hourDivisor) },
  { key: 'lateMultiplier', label: 'Multiplicador de atraso', format: (p) => String(p.lateMultiplier) },
  {
    key: 'dsrFactor',
    label: 'Fator de DSR',
    format: (p) => (p.dsrMode === 'calendar' ? 'calendário do ciclo' : String(p.dsrFactor)),
  },
  { key: 'vtPercent', label: 'Percentual de VT', format: (p) => `${p.vtPercent}%` },
  { key: 'inssBrackets', label: 'Faixas de INSS', format: (p) => `${p.inssBrackets.length} faixa(s) cadastrada(s)` },
  { key: 'fgtsPercent', label: 'Percentual de FGTS', format: (p) => `${p.fgtsPercent}%` },
  { key: 'irrfBase', label: 'Base de IRRF', format: (p) => (p.irrfBase === null ? 'não informada' : p.irrfBase.toFixed(2)) },
];

/**
 * Holerite de um funcionário, no formato do documento em papel, pronto para imprimir.
 * Além dos valores, cada rubrica expande a fórmula usada e a origem do número — é assim
 * que o RH confirma o cálculo contra o recibo real.
 */
@Component({
  selector: 'olerite-payslip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, EmptyStateComponent, IconComponent, BrlPipe, CompetencyPipe],
  styles: `
    .bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      flex-wrap: wrap;
    }
    .doc {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 26px 28px 20px;
      max-width: 960px;
      margin: 0 auto;
      color: var(--ink);
    }
    .doc-head {
      display: grid;
      grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr);
      gap: 18px;
      align-items: start;
      border-bottom: 2px solid var(--brand-700);
      padding-bottom: 14px;
    }
    .doc-company {
      font-size: 1.1rem;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--brand-900);
    }
    .doc-kind {
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.12em;
      font-weight: 660;
      color: var(--brand-700);
      margin-top: 2px;
    }
    .doc-meta {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 0.82rem;
      color: var(--ink-soft);
    }
    .emp {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 12px 18px;
      padding: 14px 0;
      border-bottom: 1px solid var(--line);
    }
    .cell-label {
      display: block;
      font-size: 0.66rem;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      font-weight: 660;
      color: var(--muted);
    }
    .cell-value {
      font-size: 0.9rem;
      font-weight: 600;
      color: var(--ink);
    }
    .cols {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 20px;
      padding-top: 16px;
    }
    .col-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      font-size: 0.74rem;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      font-weight: 700;
      color: var(--brand-800);
      border-bottom: 1px solid var(--line-strong);
      padding-bottom: 5px;
      margin-bottom: 4px;
    }
    .rub-row {
      display: grid;
      grid-template-columns: 22px minmax(0, 1fr) 96px 96px;
      gap: 8px;
      align-items: baseline;
      padding: 7px 0;
      border-bottom: 1px dashed var(--line);
      font-size: 0.86rem;
    }
    .rub-row:last-of-type {
      border-bottom: none;
    }
    .rub-name {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
    }
    .rub-code {
      font-family: var(--mono);
      font-size: 0.68rem;
      color: var(--muted);
      letter-spacing: 0.06em;
    }
    .ref {
      font-family: var(--mono);
      font-size: 0.76rem;
      color: var(--ink-soft);
      text-align: right;
    }
    .money {
      font-family: var(--mono);
      font-size: 0.86rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .toggle {
      border: 1px solid var(--line-strong);
      background: var(--panel-alt);
      color: var(--muted);
      border-radius: 50%;
      width: 30px;
      height: 30px;
      display: grid;
      place-items: center;
      font-size: 0.8rem;
      line-height: 1;
      cursor: pointer;
      padding: 0;
      flex: none;
    }
    .explain {
      grid-column: 2 / span 3;
      display: flex;
      flex-direction: column;
      gap: 3px;
      background: var(--brand-50);
      border-left: 2px solid var(--brand-300);
      border-radius: var(--radius-sm);
      padding: 7px 10px;
      font-size: 0.76rem;
      color: var(--ink-soft);
    }
    .explain .formula {
      font-family: var(--mono);
      font-size: 0.74rem;
      color: var(--brand-800);
      word-break: break-word;
    }
    .col-total {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 10px;
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--line-strong);
      font-size: 0.8rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      font-weight: 660;
      color: var(--brand-900);
    }
    .empty-col {
      font-size: 0.82rem;
      color: var(--muted);
      padding: 8px 0;
    }
    .net {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      margin-top: 18px;
      padding: 14px 16px;
      border-radius: var(--radius);
      background: linear-gradient(160deg, var(--brand-100), var(--panel) 75%);
      border: 1px solid var(--brand-200);
    }
    .net-label {
      font-size: 0.74rem;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      font-weight: 660;
      color: var(--brand-800);
    }
    .net-value {
      font-family: var(--mono);
      font-size: 1.5rem;
      font-weight: 700;
      color: var(--brand-900);
    }
    .bases {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 12px;
      margin-top: 16px;
    }
    .base {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 10px 12px;
      background: var(--panel-alt);
    }
    .base-value {
      font-family: var(--mono);
      font-size: 0.98rem;
      font-weight: 660;
      color: var(--brand-800);
    }
    .note {
      font-size: 0.74rem;
      color: var(--muted);
      margin-top: 4px;
    }
    .doc-foot {
      margin-top: 18px;
      padding-top: 12px;
      border-top: 1px solid var(--line-strong);
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 14px;
      font-size: 0.76rem;
      color: var(--ink-soft);
    }
    .foot-title {
      font-size: 0.68rem;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      font-weight: 660;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .origin-line {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      padding: 2px 0;
    }
    .disclaimer {
      margin-top: 14px;
      font-size: 0.7rem;
      color: var(--muted);
      text-align: center;
    }
    @media print {
      .doc {
        border: none;
        box-shadow: none;
        max-width: none;
        padding: 0;
      }
      .rub-row,
      .explain {
        break-inside: avoid;
      }
    }
  `,
  template: `
    @let line = lineRef();
    @if (!line) {
      <olerite-empty
        icon="○"
        title="Holerite não encontrado"
        description="O endereço não corresponde a uma linha de folha calculada. Ela pode ter sido recriada no último recálculo da folha."
      >
        <a class="btn btn-soft" routerLink="/folha">
          <olerite-icon name="folha" [size]="15" />
          Voltar para o cálculo da folha
        </a>
      </olerite-empty>
    } @else {
      <h1 class="sr-only">Apuração de valores de pagamento de {{ line.employeeName }} — {{ competency() | competency }}</h1>
      <div class="bar no-print">
        <div class="row wrap">
          <a class="btn btn-ghost" [routerLink]="['/folha', line.runId]">
            <olerite-icon name="seta" [size]="14" />
            Voltar para a folha
          </a>
          <button type="button" class="btn btn-soft" (click)="adjust()">
            <olerite-icon name="editar" [size]="14" />
            Ajustar valor
          </button>
          <button type="button" class="btn" (click)="toggleAll()">
            <olerite-icon name="regras" [size]="14" />
            {{ collapsed().length ? 'Expandir todas as fórmulas' : 'Recolher todas as fórmulas' }}
          </button>
        </div>
        <div class="row wrap">
          <span class="badge badge-neutral">{{ statusLabel(line.status) }}</span>
          @if (run()?.status === 'closed') {
            <span class="badge badge-lav">Folha fechada</span>
          } @else {
            <span class="badge badge-info">Folha {{ runStatusLabel() }}</span>
          }
          <button type="button" class="btn btn-primary" (click)="print()">
            <olerite-icon name="baixar" [size]="14" />
            Imprimir holerite
          </button>
        </div>
      </div>

      <article class="doc print-area">
        <header class="doc-head">
          <div>
            <div class="doc-company">{{ company()?.legalName ?? company()?.name ?? 'Empresa não cadastrada' }}</div>
            @if (company()?.taxId) {
              <div class="tiny muted">CNPJ {{ company()?.taxId }}</div>
            }
            <div class="doc-kind">Apuração de valores de pagamento</div>
          </div>
          <div class="doc-meta">
            <span>Competência: <strong>{{ competency() | competency }}</strong></span>
            <span>Projeto: <strong>{{ preview()?.project?.name ?? 'projeto removido' }}</strong></span>
            @if (preview()?.project?.code; as code) {
              <span class="mono tiny">{{ code }}</span>
            }
            <span>Ciclo de apuração: {{ cycleText() }}</span>
            @if (periodText()) {
              <span class="tiny muted">{{ periodText() }}</span>
            }
          </div>
        </header>

        <section class="emp">
          <div>
            <span class="cell-label">Matrícula</span>
            <span class="cell-value mono">{{ line.registration }}</span>
          </div>
          <div>
            <span class="cell-label">Nome</span>
            <span class="cell-value">{{ line.employeeName }}</span>
          </div>
          <div>
            <span class="cell-label">Cargo</span>
            <span class="cell-value">{{ line.roleTitle ?? preview()?.employee?.roleTitle ?? '—' }}</span>
          </div>
          <div>
            <span class="cell-label">Admissão</span>
            <span class="cell-value">{{ admissionText() }}</span>
          </div>
          <div>
            <span class="cell-label">Salário-base</span>
            <span class="cell-value">{{ baseSalary(line) | brl }}</span>
          </div>
          <div>
            <span class="cell-label">Referência de dias</span>
            <span class="cell-value mono">{{ daysReference(line) }}</span>
          </div>
          <div>
            <span class="cell-label">Jornada</span>
            <span class="cell-value">{{ preview()?.assignment?.workdayLabel ?? '—' }}</span>
          </div>
        </section>

        <section class="cols">
          <div>
            <div class="col-head">
              <span>Vencimentos (E)</span>
              <span class="mono">{{ earnings().length }} rubrica(s)</span>
            </div>
            @for (item of earnings(); track item.code) {
              <div class="rub-row">
                <button type="button" class="toggle no-print" (click)="toggle(item.code)" [attr.aria-label]="isVisible(item.code) ? 'Ocultar fórmula' : 'Mostrar fórmula'">
                  {{ isVisible(item.code) ? '–' : '+' }}
                </button>
                <span class="rub-name">
                  <span>{{ item.description }}</span>
                  <span class="rub-code">{{ item.code }}</span>
                </span>
                <span class="ref">{{ item.unit ?? '—' }}</span>
                <span class="money">{{ item.amount | brl }}</span>
                @if (isVisible(item.code)) {
                  <div class="explain">
                    <span class="formula">{{ item.rule }}</span>
                    <span>Origem: {{ originText(item) }}</span>
                  </div>
                }
              </div>
            } @empty {
              <p class="empty-col">Nenhum vencimento apurado nesta competência.</p>
            }
            <div class="col-total">
              <span>Total de vencimentos</span>
              <span class="mono">{{ line.gross | brl }}</span>
            </div>
          </div>

          <div>
            <div class="col-head">
              <span>Descontos (D)</span>
              <span class="mono">{{ deductions().length }} rubrica(s)</span>
            </div>
            @for (item of deductions(); track item.code) {
              <div class="rub-row">
                <button type="button" class="toggle no-print" (click)="toggle(item.code)" [attr.aria-label]="isVisible(item.code) ? 'Ocultar fórmula' : 'Mostrar fórmula'">
                  {{ isVisible(item.code) ? '–' : '+' }}
                </button>
                <span class="rub-name">
                  <span>{{ item.description }}</span>
                  <span class="rub-code">{{ item.code }}</span>
                </span>
                <span class="ref">{{ item.unit ?? '—' }}</span>
                <span class="money">{{ item.amount | brl }}</span>
                @if (isVisible(item.code)) {
                  <div class="explain">
                    <span class="formula">{{ item.rule }}</span>
                    <span>Origem: {{ originText(item) }}</span>
                  </div>
                }
              </div>
            } @empty {
              <p class="empty-col">Nenhum desconto apurado nesta competência.</p>
            }
            <div class="col-total">
              <span>Total de descontos</span>
              <span class="mono">{{ line.discounts | brl }}</span>
            </div>
          </div>
        </section>

        <section class="net">
          <div>
            <div class="net-label">Líquido dos valores apurados</div>
            <div class="tiny muted">Vencimentos {{ line.gross | brl }} menos descontos {{ line.discounts | brl }}</div>
          </div>
          <div class="net-value">{{ line.net | brl }}</div>
        </section>

        <section class="bases">
          <div class="base">
            <span class="cell-label">Base de INSS</span>
            <div class="base-value">{{ line.inssBase | brl }}</div>
            <p class="note">Vencimentos que compõem a base, menos os descontos que a reduzem. Desconto de INSS: {{ inssAmount() | brl }}.</p>
          </div>
          <div class="base">
            <span class="cell-label">Base de IRRF</span>
            <div class="base-value">{{ irrfBaseText() }}</div>
            <p class="note">{{ irrfNote() }}</p>
          </div>
          <div class="base">
            <span class="cell-label">FGTS do mês</span>
            <div class="base-value">{{ line.fgtsAmount | brl }}</div>
            <p class="note">
              Encargo informativo da empresa sobre a base {{ line.fgtsBase | brl }}. O FGTS NÃO é descontado do líquido do
              funcionário.
            </p>
          </div>
          @for (item of informative(); track item.code) {
            <div class="base">
              <span class="cell-label">{{ item.description }}</span>
              <div class="base-value">{{ item.amount | brl }}</div>
              @if (isVisible(item.code)) {
                <p class="note mono">{{ item.rule }}</p>
              }
            </div>
          }
        </section>

        <footer class="doc-foot">
          <div>
            <div class="foot-title">Bases de conversão</div>
            <div class="origin-line">
              <span>Valor-hora</span>
              <span class="mono">{{ hourlyText() }}</span>
            </div>
            <div class="origin-line">
              <span>Divisor de horas</span>
              <span class="mono">{{ preview()?.parameters?.hourDivisor ?? '—' }}</span>
            </div>
            <div class="origin-line">
              <span>Fator de DSR usado</span>
              <span class="mono">{{ dsrText() }}</span>
            </div>
            <div class="origin-line">
              <span>Salário {{ integral() ? 'integral' : 'proporcional' }}</span>
              <span class="mono">{{ daysReference(line) }}</span>
            </div>
          </div>
          <div>
            <div class="foot-title">Origem dos parâmetros aplicados</div>
            @for (row of originLines(); track row.key) {
              <div class="origin-line">
                <span>{{ row.label }} <span class="mono muted">{{ row.value }}</span></span>
                <span>{{ row.origin }}</span>
              </div>
            } @empty {
              <p class="note">Sem parâmetros rastreáveis: a alocação desta linha não existe mais.</p>
            }
          </div>
        </footer>

        <p class="disclaimer">
          Apuração interna de valores de pagamento gerada pelo Olerite. Não é comprovante de pagamento nem holerite
          oficial: confira contra o recibo real e ajuste as rubricas quando a fórmula não reproduzir o documento.
        </p>
      </article>
    }
  `,
})
export class PayslipComponent implements OnInit {
  /** Recebido da rota via withComponentInputBinding. */
  readonly lineId = input<string>('');

  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly router = inject(Router);

  /** Rubricas recolhidas: por padrão a fórmula e a origem ficam visíveis no documento. */
  readonly collapsed = signal<string[]>([]);

  readonly db = computed(() => this.data.db());

  readonly lineRef = computed<PayrollLine | undefined>(() => {
    const id = this.lineId();
    return id ? this.payroll.lineOf(id) : undefined;
  });

  readonly run = computed(() => {
    const line = this.lineRef();
    return line ? this.payroll.runOf(line.runId) : undefined;
  });

  /** Só para valor-hora, referência de dias, origem e rastreio — o documento usa os valores persistidos. */
  readonly preview = computed<LinePreview | null>(() => {
    const line = this.lineRef();
    const run = this.run();
    if (!line || !run) return null;
    return this.payroll.preview(line.assignmentId, run.competency);
  });

  readonly company = computed<Company | null>(() => {
    const companyId = this.preview()?.project.companyId ?? this.data.companyId();
    return this.db().companies.find((row) => row.id === companyId) ?? this.db().companies[0] ?? null;
  });

  readonly competency = computed(() => this.run()?.competency ?? this.preview()?.competency ?? '');

  readonly earnings = computed(() => this.filter('earning'));
  readonly deductions = computed(() => this.filter('deduction'));
  readonly informative = computed(() => this.filter('informative'));

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
  }

  // ------------------------------------------------------------ documento

  statusLabel(status: PayrollLine['status']): string {
    return status === 'reviewed' ? 'Linha conferida' : status === 'locked' ? 'Linha trancada' : 'Linha pendente de conferência';
  }

  runStatusLabel(): string {
    const status = this.run()?.status;
    return status ? RUN_STATUS_LABELS[status] : 'inexistente';
  }

  cycleText(): string {
    const period = this.period();
    if (!period) return 'mês civil da competência';
    return `${this.br(period.startsOn)} a ${this.br(period.endsOn)}`;
  }

  periodText(): string {
    const period = this.period();
    if (!period) return '';
    const close = period.closeOn ? ` · fechamento ${this.br(period.closeOn)}` : '';
    return `${period.businessDays} dias úteis e ${period.sundays} domingo(s) no ciclo${close}`;
  }

  baseSalary(line: PayrollLine): number {
    return this.itemAmount(line, 'SALARIO') ?? (this.preview()?.calculation.baseSalary ?? line.gross);
  }

  daysReference(line: PayrollLine): string {
    const unit = this.itemUnit(line, 'SALARIO');
    if (unit) return unit;
    const params = this.preview()?.parameters;
    return params ? `${params.payableDays}/${params.proportionalityDivisor} dias` : '—';
  }

  integral(): boolean {
    return !(this.preview()?.calculation.isProportional ?? false);
  }

  inssAmount(): number {
    const line = this.lineRef();
    return line ? this.itemAmount(line, 'INSS') ?? 0 : 0;
  }

  irrfBaseText(): string {
    const line = this.lineRef();
    if (!line) return '—';
    return line.irrfBase === null || line.irrfBase === undefined ? 'não comprovada' : line.irrfBase.toFixed(2);
  }

  irrfNote(): string {
    const line = this.lineRef();
    if (!line) return '';
    const irrf = this.itemAmount(line, 'IRRF');
    if (line.irrfBase !== null && line.irrfBase !== undefined) {
      return `Base importada do recibo${irrf === null ? ' — sem retenção destacada no documento' : ` — retenção de ${irrf.toFixed(2)} R$`}.`;
    }
    if (irrf !== null) {
      return 'A fórmula da base de IRRF não é comprovada pelos valores de referência: o valor retido foi importado do recibo e nada foi presumido.';
    }
    return 'Sem IRRF na competência e sem base informada — a fórmula da base segue pendente de comprovação.';
  }

  hourlyText(): string {
    const rate = this.preview()?.calculation.hourlyRate;
    return rate === undefined ? '—' : `${rate.toFixed(6)} por hora`;
  }

  admissionText(): string {
    const admission = this.preview()?.employee.admissionDate;
    return admission ? this.br(admission) : '—';
  }

  dsrText(): string {
    const calculation = this.preview()?.calculation;
    if (!calculation) return '—';
    if (calculation.dsrFactor === null || calculation.dsrFactor === undefined) {
      return this.item(this.lineRef(), 'DSR_HE') ? 'base não comprovada' : 'sem hora extra com DSR';
    }
    const mode = this.preview()?.parameters.dsrMode === 'calendar' ? 'modo calendário' : 'fator informado';
    return `${calculation.dsrFactor.toFixed(4)} (${mode})`;
  }

  originLines(): { key: string; label: string; value: string; origin: string }[] {
    const params = this.preview()?.parameters;
    if (!params) return [];
    const origins: Partial<Record<keyof PayrollParameters, ParameterOrigin>> = params.origins ?? {};
    return PARAM_LINES.map((entry) => ({
      key: String(entry.key),
      label: entry.label,
      value: entry.format(params),
      origin: ORIGIN_LABELS[origins[entry.key] ?? 'manual'],
    }));
  }

  // ------------------------------------------------------------ interação

  isVisible(code: string): boolean {
    return !this.collapsed().includes(code);
  }

  toggle(code: string): void {
    this.collapsed.update((list) => (list.includes(code) ? list.filter((row) => row !== code) : [...list, code]));
  }

  toggleAll(): void {
    const line = this.lineRef();
    if (!line) return;
    this.collapsed.set(this.collapsed().length ? [] : line.items.map((item) => item.code));
  }

  print(): void {
    window.print();
  }

  /** O ajuste acontece na folha, onde a rubrica e o recibo ficam lado a lado. */
  adjust(): void {
    const line = this.lineRef();
    if (line) void this.router.navigate(['/folha', line.runId]);
  }

  // ------------------------------------------------------------ helpers

  private filter(nature: PayrollItem['nature']): PayrollItem[] {
    return this.lineRef()?.items.filter((item) => item.nature === nature) ?? [];
  }

  private item(line: PayrollLine | undefined, code: string): PayrollItem | undefined {
    return line?.items.find((item) => item.code === code);
  }

  private itemAmount(line: PayrollLine, code: string): number | null {
    return this.item(line, code)?.amount ?? null;
  }

  private itemUnit(line: PayrollLine, code: string): string | null {
    return this.item(line, code)?.unit ?? null;
  }

  originText(item: PayrollItem): string {
    const engineOrigin = this.preview()?.calculation.items.find((entry) => entry.code === item.code)?.origin;
    const label = engineOrigin ? ORIGIN_LABELS[engineOrigin] : 'origem não rastreável';
    return `${label} · fonte ${ITEM_SOURCE_LABELS[item.source].toLowerCase()}`;
  }

  private period() {
    const run = this.run();
    if (!run) return undefined;
    return this.db().periods.find((row) => row.id === run.periodId) ?? this.payroll.periodFor(run.competency);
  }

  private br(value: string): string {
    return value.split('-').reverse().join('/');
  }
}
