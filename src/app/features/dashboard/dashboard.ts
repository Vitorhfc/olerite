import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService } from '../../core/data/payroll.service';
import { RUN_STATUS_LABELS, type ParameterOrigin, type RunStatus } from '../../core/domain/models';
import { UNKNOWN_RULES } from '../../core/payroll/parameter-defaults';
import { PAYROLL_STEPS } from '../../core/payroll/engine';
import {
  EmptyStateComponent,
  HeaderActionsDirective,
  OriginChipComponent,
  PageHeaderComponent,
  StatCardComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { BrlPipe, CompetencyPipe } from '../../shared/pipes/format.pipes';

interface RunRow {
  id: string;
  project: string;
  competency: string;
  status: RunStatus;
  headcount: number;
  gross: number;
  discounts: number;
  net: number;
}

interface ChartBar {
  competency: string;
  net: number;
}

/**
 * Painel executivo. Lê tudo do snapshot do DataService/PayrollService,
 * então funciona igual em modo demo e Supabase.
 */
@Component({
  selector: 'olerite-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    PageHeaderComponent,
    HeaderActionsDirective,
    StatCardComponent,
    OriginChipComponent,
    EmptyStateComponent,
    IconComponent,
    BrlPipe,
    CompetencyPipe,
  ],
  styles: [
    `
      .kpis {
        display: grid;
        gap: 14px;
        grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      }
      .banner .close {
        margin-left: auto;
        border: none;
        background: transparent;
        color: inherit;
        font-size: 1.1rem;
        line-height: 1;
        cursor: pointer;
        padding: 0 4px;
      }
      .chart {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .bar-row {
        display: grid;
        grid-template-columns: 130px minmax(0, 1fr) 130px;
        align-items: center;
        gap: 14px;
      }
      .bar-track {
        height: 22px;
        border-radius: 999px;
        background: var(--brand-50);
        border: 1px solid var(--line);
        overflow: hidden;
      }
      .bar-fill {
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, var(--brand-400), var(--brand-600));
        min-width: 4px;
      }
      .bar-label {
        font-size: 0.82rem;
        color: var(--ink-soft);
      }
      .bar-value {
        text-align: right;
        font-size: 0.86rem;
        font-weight: 600;
        color: var(--brand-800);
      }
      .steps {
        display: grid;
        gap: 6px;
        margin: 0;
        padding-left: 22px;
        font-size: 0.86rem;
        color: var(--ink-soft);
      }
      .steps li::marker {
        color: var(--brand-600);
        font-weight: 700;
      }
      .rules {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .rule {
        border: 1px solid var(--line);
        border-radius: var(--radius-sm);
        padding: 11px 13px;
        background: var(--panel-alt);
      }
      .rule-head {
        display: flex;
        align-items: center;
        gap: 10px;
        margin-bottom: 4px;
      }
      .rule-topic {
        font-weight: 620;
        color: var(--brand-900);
      }
      .rule-guidance {
        font-size: 0.83rem;
        color: var(--muted);
      }
      .start-actions {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
    `,
  ],
  template: `
    <olerite-page-header
      eyebrow="Visão geral"
      icon="painel"
      [title]="companyName()"
      description="Valores de pagamento apurados a partir do ponto, dos parâmetros vigentes e das rubricas importadas. Nenhum pagamento é efetuado aqui."
    >
      <button class="btn btn-primary" oleriteHeaderActions routerLink="/folha">
        <olerite-icon name="folha" [size]="15" />
        Calcular folha
      </button>
      <button class="btn btn-soft" oleriteHeaderActions routerLink="/planilhas">
        <olerite-icon name="planilhas" [size]="15" />
        Importar / exportar planilhas
      </button>
    </olerite-page-header>

    @if (data.mode() === 'demo' && !bannerClosed()) {
      <div class="banner banner-warning">
        <olerite-icon name="alerta" [size]="17" />
        <div>
          <strong>Modo demonstração.</strong>
          Os dados de {{ companyName() }} estão apenas em memória e nada é salvo ao recarregar.
          <a routerLink="/conexao">Conectar ao Supabase</a> para persistir os lançamentos.
        </div>
        <button class="close" type="button" aria-label="Dispensar aviso" (click)="bannerClosed.set(true)">×</button>
      </div>
    }

    <section class="kpis">
      <olerite-stat
        label="Efetivo alocado"
        [value]="count(activeHeadcount())"
        [hint]="activeEmployeesHint()"
        tone="info"
      />
      <olerite-stat label="Projetos ativos" [value]="count(activeProjects())" [hint]="projectsHint()" tone="neutral" />
      <olerite-stat
        label="Líquido · {{ latestCompetency() | competency }}"
        [value]="netLatest() | brl"
        [hint]="latestHint()"
        tone="success"
      />
      <olerite-stat
        label="Encargo FGTS · {{ latestCompetency() | competency }}"
        [value]="fgtsLatest() | brl"
        hint="Calculado sobre a base, fora dos descontos do funcionário"
        tone="lavender"
      />
      <olerite-stat
        label="Linhas a conferir"
        [value]="count(pendingLines())"
        [hint]="pendingHint()"
        tone="warning"
      />
    </section>

    <section class="card card--pad0">
      <div class="card-header">
        <div>
          <h2>Folhas por competência</h2>
          <span class="muted small">Um fechamento por projeto e competência. Clique para abrir o detalhe.</span>
        </div>
        <span class="badge badge-neutral">{{ runRows().length }} folhas</span>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Projeto</th>
              <th>Competência</th>
              <th>Status</th>
              <th class="right">Efetivo</th>
              <th class="right">Vencimentos</th>
              <th class="right">Descontos</th>
              <th class="right">Líquido</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            @for (row of runRows(); track row.id) {
              <tr>
                <td class="strong">{{ row.project }}</td>
                <td>{{ row.competency | competency }}</td>
                <td><span class="badge" [class]="statusClass(row.status)">{{ statusLabel(row.status) }}</span></td>
                <td class="right num">{{ row.headcount }}</td>
                <td class="right num">{{ row.gross | brl }}</td>
                <td class="right num">{{ row.discounts | brl }}</td>
                <td class="right num strong">{{ row.net | brl }}</td>
                <td class="right">
                  <a class="btn btn-ghost btn-sm" [routerLink]="['/folha', row.id]">
                    Abrir
                    <olerite-icon name="seta" [size]="13" />
                  </a>
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="8">
                  <olerite-empty
                    icon="○"
                    title="Nenhuma folha gerada ainda"
                    description="Abra Cálculo da folha para gerar o primeiro fechamento por projeto."
                  />
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </section>

    <div class="grid grid-2">
      <section class="card">
        <div class="row-between" style="margin-bottom: 14px">
          <div>
            <h2>Líquido por competência</h2>
            <span class="muted small">Somatório da folha mais recente de cada projeto dentro da competência.</span>
          </div>
        </div>
        @if (chart().length) {
          <div class="chart">
            @for (bar of chart(); track bar.competency) {
              <div class="bar-row">
                <span class="bar-label">{{ bar.competency | competency }}</span>
                <span class="bar-track">
                  <span class="bar-fill" [style.width.%]="barPercent(bar.net)"></span>
                </span>
                <span class="bar-value num">{{ bar.net | brl }}</span>
              </div>
            }
          </div>
        } @else {
          <p class="muted small">Sem competência fechada para comparar.</p>
        }
      </section>

      <section class="card">
        <h2 style="margin-bottom: 12px">Como o cálculo é montado</h2>
        <ol class="steps">
          @for (step of steps; track step) {
            <li>{{ step }}</li>
          }
        </ol>
        <p class="hint" style="margin-top: 12px">
          Cada etapa usa apenas parâmetros cadastrados. Premissas sem documento não são presumidas.
        </p>
      </section>
    </div>

    <div class="grid grid-2">
      <section class="card">
        <div class="row-between" style="margin-bottom: 12px">
          <h2>Regras ainda não comprovadas</h2>
          <span class="badge badge-warning">{{ unknownRules.length }} pendências</span>
        </div>
        <p class="hint" style="margin-bottom: 14px">
          A empresa ainda não forneceu as regras oficiais. Estes pontos pedem confirmação antes de fechar a folha.
        </p>
        <div class="rules">
          @for (rule of unknownRules; track rule.topic) {
            <div class="rule">
              <div class="rule-head">
                <span class="rule-topic">{{ rule.topic }}</span>
                <olerite-origin [origin]="ruleOrigin(rule.topic)" />
              </div>
              <div class="rule-guidance">{{ rule.guidance }}</div>
            </div>
          }
        </div>
      </section>

      <section class="card card--tinted">
        <h2 style="margin-bottom: 12px">Primeiros passos</h2>
        @if (data.mode() === 'demo') {
          <p class="soft small" style="margin-bottom: 14px">
            Você está no modo demonstração, com os holerites de {{ companyName() }} já semeados. Para virar sistema de
            produção, conecte um projeto Supabase e aplique as migrations.
          </p>
          <div class="start-actions">
            <a class="btn btn-primary" routerLink="/conexao">
              <olerite-icon name="conexao" [size]="15" />
              Conectar ao Supabase
            </a>
            <a class="btn btn-soft" routerLink="/regras">
              <olerite-icon name="regras" [size]="15" />
              Revisar parâmetros e origens
            </a>
            <a class="btn btn-ghost" routerLink="/funcionarios">
              <olerite-icon name="funcionarios" [size]="15" />
              Conferir o efetivo alocado
            </a>
          </div>
        } @else {
          <p class="soft small" style="margin-bottom: 14px">
            Base conectada ao Supabase. As escritas são persistidas e sincronizadas por competência.
          </p>
          <div class="start-actions">
            <a class="btn btn-primary" routerLink="/folha">
              <olerite-icon name="folha" [size]="15" />
              Gerar folha do mês
            </a>
            <a class="btn btn-soft" routerLink="/planilhas">
              <olerite-icon name="enviar" [size]="15" />
              Importar espelho de ponto
            </a>
            <a class="btn btn-ghost" routerLink="/conexao">
              <olerite-icon name="conexao" [size]="15" />
              Ver status da conexão
            </a>
          </div>
        }
        <div class="divider" style="margin: 16px 0"></div>
        <div class="row-between">
          <span class="muted small">Dados carregados</span>
          <span class="badge badge-neutral mono">{{ loadedAtLabel() }}</span>
        </div>
      </section>
    </div>
  `,
})
export class DashboardComponent implements OnInit {
  readonly data = inject(DataService);
  private readonly payroll = inject(PayrollService);

  readonly steps = PAYROLL_STEPS;
  readonly unknownRules = UNKNOWN_RULES;

  readonly bannerClosed = signal(false);

  /** Origem do parâmetro associado a cada regra pendente, para rastreabilidade na UI. */
  private readonly ruleOrigins: Record<string, ParameterOrigin> = {
    'Bônus': 'manual',
    'Vale-refeição': 'receipt',
    'Vale-transporte': 'inferred',
    'DSR': 'inferred',
    'Base de IRRF': 'imported',
    'FGTS de outubro': 'receipt',
    'Divisor 180': 'specification',
    'Tolerância e abonos': 'manual',
  };

  readonly companyName = computed(() => this.data.db().companies[0]?.name ?? 'Olerite');
  readonly latestCompetency = computed(() => this.payroll.knownCompetencies()[0] ?? '—');

  readonly activeHeadcount = computed(() => this.data.db().assignments.filter((a) => a.isActive).length);
  readonly activeEmployeesHint = computed(() => {
    const ids = new Set(this.data.db().assignments.filter((a) => a.isActive).map((a) => a.employeeId));
    return `${ids.size} funcionários com vínculo ativo`;
  });

  readonly activeProjects = computed(() => this.data.db().projects.filter((p) => p.status === 'active').length);
  readonly projectsHint = computed(() => {
    const total = this.data.db().projects.length;
    const closed = this.data.db().projects.filter((p) => p.status === 'closed').length;
    return `${total} projetos · ${closed} encerrados`;
  });

  readonly pendingLines = computed(() => this.data.db().lines.filter((l) => l.status === 'pending').length);
  readonly pendingHint = computed(() => {
    const rubrics = this.data.db().items.filter((i) => i.source !== 'formula').length;
    return `${rubrics} rubricas vindas de fora da fórmula`;
  });

  readonly runRows = computed<RunRow[]>(() => {
    const names = new Map(this.data.db().projects.map((p) => [p.id, p.name]));
    return [...this.data.db().runs]
      .sort(
        (a, b) =>
          b.competency.localeCompare(a.competency) ||
          (names.get(a.projectId) ?? '').localeCompare(names.get(b.projectId) ?? ''),
      )
      .map((run) => {
        const totals = this.payroll.totalsOfRun(run.id);
        return {
          id: run.id,
          project: names.get(run.projectId) ?? 'Projeto removido',
          competency: run.competency,
          status: run.status,
          ...totals,
        };
      });
  });

  readonly chart = computed<ChartBar[]>(() => {
    const competencies = [...new Set(this.data.db().runs.map((r) => r.competency))].sort();
    return competencies.map((competency) => ({ competency, net: this.netOfCompetency(competency) }));
  });

  private readonly maxNet = computed(() => Math.max(1, ...this.chart().map((b) => b.net)));

  readonly netLatest = computed(() => {
    const competency = this.latestCompetency();
    return competency === '—' ? 0 : this.netOfCompetency(competency);
  });

  readonly latestHint = computed(() => {
    const competency = this.latestCompetency();
    const runs = this.data.db().runs.filter((r) => r.competency === competency).length;
    return `${runs} projetos fechados nesta competência`;
  });

  readonly fgtsLatest = computed(() => {
    const competency = this.latestCompetency();
    if (competency === '—') return 0;
    const runIds = new Set(this.data.db().runs.filter((r) => r.competency === competency).map((r) => r.id));
    return round(this.data.db().lines.filter((l) => runIds.has(l.runId)).reduce((acc, l) => acc + l.fgtsAmount, 0));
  });

  ngOnInit(): void {
    if (!this.data.db().companies.length) void this.data.load();
  }

  barPercent(net: number): number {
    return Math.round((net / this.maxNet()) * 100);
  }

  count(value: number): string {
    return String(value);
  }

  ruleOrigin(topic: string): ParameterOrigin {
    return this.ruleOrigins[topic] ?? 'manual';
  }

  statusLabel(status: RunStatus): string {
    return RUN_STATUS_LABELS[status];
  }

  statusClass(status: RunStatus): string {
    switch (status) {
      case 'draft':
        return 'badge-neutral';
      case 'calculated':
        return 'badge-info';
      case 'reviewed':
        return 'badge-lav';
      case 'closed':
        return 'badge-success';
    }
  }

  loadedAtLabel(): string {
    const at = this.data.lastSync();
    return at ? at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
  }

  private netOfCompetency(competency: string): number {
    const runIds = new Set(this.data.db().runs.filter((r) => r.competency === competency).map((r) => r.id));
    return round(this.data.db().lines.filter((l) => runIds.has(l.runId)).reduce((acc, l) => acc + l.net, 0));
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
