import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService, type RunTotals } from '../../core/data/payroll.service';
import { RUN_STATUS_LABELS, type PayrollRun, type Project, type RunStatus } from '../../core/domain/models';
import { todayCompetency } from '../../core/payroll/calendar';
import {
  EmptyStateComponent,
  HeaderActionsDirective,
  ModalComponent,
  ModalFooterDirective,
  PageHeaderComponent,
  StatCardComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { ToastService } from '../../shared/notifications/toast.service';
import { BrlPipe, CompetencyPipe, DateBrPipe } from '../../shared/pipes/format.pipes';

/** Uma linha da tabela de folhas: a folha + o projeto + os totais apurados. */
interface RunRow {
  run: PayrollRun;
  project: Project | null;
  totals: RunTotals;
}

/** Folha que exige confirmação antes de ser sobrescrita. */
interface OverwriteTarget {
  project: Project;
  competency: string;
  run: PayrollRun;
}

const STATUS_BADGES: Record<RunStatus, string> = {
  draft: 'badge badge-neutral badge-dot',
  calculated: 'badge badge-info badge-dot',
  reviewed: 'badge badge-success badge-dot',
  closed: 'badge badge-lav',
};

type StatusChoice = 'all' | RunStatus;

const STATUS_FILTERS: { value: StatusChoice; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'draft', label: 'Rascunho' },
  { value: 'calculated', label: 'Calculadas' },
  { value: 'reviewed', label: 'Conferidas' },
  { value: 'closed', label: 'Fechadas' },
];

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function cents(value: number): string {
  return `${Math.round(value * 100).toLocaleString('pt-BR')} centavos`;
}

/** ISO (data ou data-hora) em formato legível: 2026-10-20T18:00:00 → 20/10/2026 às 18:00. */
function stamp(value: string): string {
  const [date, time] = (value ?? '').split('T');
  const readable = date ? date.split('-').reverse().join('/') : '—';
  return time ? `${readable} às ${time.slice(0, 5)}` : readable;
}

/**
 * Lista de folhas calculadas, com o gatilho de geração por projeto + competência.
 * A tela não paga ninguém: apura os valores e entrega a folha para conferência do RH.
 */
@Component({
  selector: 'olerite-runs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    HeaderActionsDirective,
    StatCardComponent,
    EmptyStateComponent,
    ModalComponent,
    ModalFooterDirective,
    IconComponent,
    BrlPipe,
    CompetencyPipe,
    DateBrPipe,
  ],
  styles: [
    `
      .toolbar {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
      }
      .scope {
        display: flex;
        align-items: flex-end;
        gap: 12px;
        flex-wrap: wrap;
      }
      .scope .field {
        min-width: 230px;
      }
      .scope .field--narrow {
        min-width: 150px;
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
      .project-cell {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .project-code {
        font-family: var(--mono);
        font-size: 0.72rem;
        color: var(--muted);
      }
      .actions {
        display: flex;
        justify-content: flex-end;
        gap: 6px;
      }
      .steps {
        display: grid;
        gap: 12px;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        margin-top: 6px;
        width: 100%;
      }
      .step {
        display: flex;
        gap: 11px;
        align-items: flex-start;
        text-align: left;
        background: var(--panel);
        border: 1px solid var(--line);
        border-radius: var(--radius);
        padding: 14px;
      }
      .step-index {
        width: 26px;
        height: 26px;
        flex: none;
        border-radius: 50%;
        display: grid;
        place-items: center;
        background: var(--brand-100);
        color: var(--brand-800);
        font-size: 0.8rem;
        font-weight: 660;
      }

      /* Hierarquia do resumo: o número manda, o rótulo só identifica. */
      .kpi-strip ::ng-deep .stat-label {
        font-size: 0.66rem;
        font-weight: 600;
        letter-spacing: 0.09em;
        color: var(--muted);
      }
      .kpi-strip ::ng-deep .stat-value {
        font-size: 1.4rem;
        font-weight: 680;
      }
      .kpi-strip ::ng-deep .stat-hint {
        font-size: 0.72rem;
        line-height: 1.35;
      }
    `,
  ],
  template: `
    <olerite-page-header
      title="Cálculo da folha"
      icon="folha"
      eyebrow="Valores de pagamento"
      description="Escolha projeto e competência para apurar o pagamento de quem está alocado; a folha segue para conferência do RH contra o recibo real."
    >
      <div oleriteHeaderActions class="scope">
        <label class="field">
          <span class="field-label">Projeto</span>
          <select class="select" [ngModel]="projectId()" (ngModelChange)="projectId.set($event)">
            <option value="">Selecione o projeto…</option>
            @for (project of projects(); track project.id) {
              <option [value]="project.id">{{ project.name }}</option>
            }
          </select>
        </label>
        <label class="field field--narrow">
          <span class="field-label">Competência</span>
          <select class="select" [ngModel]="competency()" (ngModelChange)="competency.set($event)">
            @for (option of competencies(); track option) {
              <option [value]="option">{{ option | competency }}</option>
            }
          </select>
        </label>
        <button type="button" class="btn btn-primary" [disabled]="busy() || !projectId()" (click)="askGenerate()">
          @if (busy()) {
            <span class="spinner"></span>
          } @else {
            <olerite-icon name="relampago" [size]="15" />
          }
          Gerar folha
        </button>
      </div>
    </olerite-page-header>

    @if (projects().length === 0) {
      <div class="banner banner-warning">
        <olerite-icon name="alerta" [size]="16" />
        <span>Nenhum projeto cadastrado nesta empresa. Sem projeto não existe alocação, ponto nem folha.</span>
      </div>
    }

    @if (targetRun()) {
      <div class="banner banner-info">
        <olerite-icon name="folha" [size]="16" />
        <span>
          {{ selectedProject()?.name }} · {{ competency() | competency }}:
          @if (targetRun(); as run) {
            {{ totalsOf(run.id).headcount }} funcionário(s) alocado(s), líquido {{ totalsOf(run.id).net | brl }} ·
            status {{ runStatusLabel(run.status) }}
          } @else {
            ainda sem folha calculada nesta competência.
          }
        </span>
      </div>
    }

    <section class="grid grid-4 kpi-strip">
      <olerite-stat label="Folhas no filtro" [value]="str(rows().length)" [hint]="scopeHint()" />
      <olerite-stat label="Efetivo apurado" [value]="str(kpis().headcount)" hint="Linhas calculadas nas folhas do filtro" tone="info" />
      <olerite-stat label="Vencimentos" [value]="kpis().gross | brl" hint="Total bruto do filtro" />
      <olerite-stat label="Descontos" [value]="kpis().discounts | brl" hint="INSS, IRRF, VT e atrasos" tone="warning" />
      <olerite-stat label="Líquido apurado" [value]="kpis().net | brl" hint="Soma do que cada funcionário receberia" tone="success" />
      <olerite-stat label="INSS da folha" [value]="kpis().inss | brl" hint="Retido dos funcionários" />
      <olerite-stat label="FGTS (encargo)" [value]="kpis().fgts | brl" hint="Depósito da empresa: não sai do líquido" tone="lavender" />
      <olerite-stat label="Custo total" [value]="kpis().cost | brl" hint="Vencimentos somados a INSS e FGTS" />
    </section>

    <div class="toolbar">
      <div class="search">
        <olerite-icon name="busca" [size]="15" />
        <input
          class="input"
          type="search"
          placeholder="Buscar por projeto, código ou competência"
          [ngModel]="search()"
          (ngModelChange)="search.set($event)"
        />
      </div>
      <label class="row nowrap">
        <span class="hint">Projeto</span>
        <select class="select" style="width:auto" [ngModel]="projectFilter()" (ngModelChange)="projectFilter.set($event)">
          <option value="all">Todos</option>
          @for (project of projects(); track project.id) {
            <option [value]="project.id">{{ project.name }}</option>
          }
        </select>
      </label>
      @for (option of statusFilters; track option.value) {
        <button
          type="button"
          class="chip"
          [attr.aria-pressed]="statusFilter() === option.value"
          (click)="statusFilter.set(option.value)"
        >
          {{ option.label }}
        </button>
      }
      <span class="hint">{{ rows().length }} de {{ runs().length }} folha(s)</span>
    </div>

    @if (runs().length === 0) {
      <olerite-empty
        icon="◇"
        title="Nenhuma folha calculada ainda"
        description="A folha só sai depois que a base está completa. Siga a ordem abaixo e volte aqui para gerar os valores."
      >
        <div class="steps">
          <a class="step" routerLink="/projetos">
            <span class="step-index">1</span>
            <span>
              <strong class="small">Cadastrar projeto</strong>
              <p class="tiny muted">O projeto reúne a equipe e carrega o recebimento padrão.</p>
            </span>
          </a>
          <a class="step" routerLink="/funcionarios">
            <span class="step-index">2</span>
            <span>
              <strong class="small">Alocar funcionário</strong>
              <p class="tiny muted">Vínculo ativo por projeto e competência é o que entra na folha.</p>
            </span>
          </a>
          <a class="step" routerLink="/ponto">
            <span class="step-index">3</span>
            <span>
              <strong class="small">Lançar o espelho de ponto</strong>
              <p class="tiny muted">Atrasos, horas extras e DSR vêm do ponto apurado do ciclo.</p>
            </span>
          </a>
        </div>
      </olerite-empty>
    } @else if (rows().length === 0) {
      <olerite-empty
        icon="○"
        title="Nenhuma folha neste filtro"
        description="Limpe a busca ou o filtro de status para ver as folhas já calculadas."
      >
        <button type="button" class="btn btn-soft btn-sm" (click)="clearFilters()">
          <olerite-icon name="reload" [size]="14" />
          Limpar filtros
        </button>
      </olerite-empty>
    } @else {
      <section class="card card--pad0">
        <div class="table-wrap">
          <table class="table table-clickable">
            <thead>
              <tr>
                <th>Projeto</th>
                <th>Competência</th>
                <th>Status</th>
                <th class="right">Efetivo</th>
                <th class="right">Vencimentos</th>
                <th class="right">Descontos</th>
                <th class="right">Líquido</th>
                <th class="right">FGTS</th>
                <th>Criado em</th>
                <th class="right">Ações</th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.run.id) {
                <tr
                  tabindex="0"
                  (click)="openRun(row.run)"
                  (keydown.enter)="openRun(row.run)"
                  [title]="'Abrir a folha de ' + (row.project?.name ?? 'projeto') + ' em ' + row.run.competency"
                >
                  <td>
                    <div class="project-cell">
                      <span class="strong">{{ row.project?.name ?? 'Projeto removido' }}</span>
                      @if (row.project?.code; as code) {
                        <span class="project-code">{{ code }}</span>
                      }
                    </div>
                  </td>
                  <td class="nowrap">{{ row.run.competency | competency }}</td>
                  <td>
                    <span [class]="statusBadge(row.run.status)" [title]="closeHint(row.run)">
                      {{ runStatusLabel(row.run.status) }}
                    </span>
                  </td>
                  <td class="right num">{{ row.totals.headcount }}</td>
                  <td class="right num">{{ row.totals.gross | brl }}</td>
                  <td class="right num">{{ row.totals.discounts | brl }}</td>
                  <td class="right num strong">{{ row.totals.net | brl }}</td>
                  <td class="right num">{{ row.totals.fgts | brl }}</td>
                  <td class="nowrap muted small">{{ row.run.createdAt | dateBr }}</td>
                  <td class="right">
                    <div class="actions">
                      <a class="btn btn-sm btn-soft" [routerLink]="['/folha', row.run.id]" (click)="$event.stopPropagation()">
                        <olerite-icon name="seta" [size]="13" />
                        Abrir
                      </a>
                      @if (row.run.status === 'closed') {
                        <button
                          type="button"
                          class="btn btn-sm"
                          [disabled]="busy()"
                          title="Devolve a folha para conferência"
                          (click)="reopen(row.run); $event.stopPropagation()"
                        >
                          <olerite-icon name="reload" [size]="13" />
                          Reabrir
                        </button>
                      } @else {
                        <button
                          type="button"
                          class="btn btn-sm"
                          [disabled]="busy()"
                          title="Fecha a folha e bloqueia a edição"
                          (click)="closeRun(row.run); $event.stopPropagation()"
                        >
                          <olerite-icon name="check" [size]="13" />
                          Fechar
                        </button>
                      }
                      <button
                        type="button"
                        class="btn btn-ghost btn-icon"
                        title="Excluir folha"
                        (click)="deleteTarget.set(row.run); $event.stopPropagation()"
                      >
                        <olerite-icon name="lixeira" [size]="14" />
                      </button>
                    </div>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="card-footer row-between">
          <span class="hint">
            Diferença consolidada do filtro: vencimentos {{ kpis().gross | brl }} menos descontos {{ kpis().discounts | brl }} =
            líquido {{ kpis().net | brl }} ({{ deltaText() }}).
          </span>
          <span class="hint">Clique em uma linha para abrir a conferência da folha.</span>
        </div>
      </section>
    }

    @if (overwriteTarget()) {
      <olerite-modal
        size="narrow"
        title="Folha já conferida"
        [subtitle]="overwriteLabel()"
        (closed)="overwriteTarget.set(null)"
      >
        <div class="banner banner-danger">
          <olerite-icon name="alerta" [size]="16" />
          <span>
            Recalcular recria todas as linhas e descarta os ajustes manuais guardados nesta folha
            ({{ overwriteStatus() }}). O ponto e os parâmetros são lidos de novo do estado atual.
          </span>
        </div>
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="overwriteTarget.set(null)">Cancelar</button>
          <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="confirmOverwrite()">
            <olerite-icon name="reload" [size]="14" />
            Recalcular mesmo assim
          </button>
        </div>
      </olerite-modal>
    }

    @if (deleteTarget(); as run) {
      <olerite-modal size="narrow" title="Excluir folha" [subtitle]="deleteSubtitle(run)" (closed)="deleteTarget.set(null)">
        <div class="banner banner-warning">
          <olerite-icon name="alerta" [size]="16" />
          <span>
            A exclusão remove {{ totalsOf(run.id).headcount }} linha(s) de holerite e as rubricas calculadas. Projetos,
            funcionários, parâmetros e espelhos de ponto continuam intactos.
          </span>
        </div>
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="deleteTarget.set(null)">Cancelar</button>
          <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="confirmDelete(run)">
            <olerite-icon name="lixeira" [size]="14" />
            Excluir folha
          </button>
        </div>
      </olerite-modal>
    }
  `,
})
export class RunsScreenComponent implements OnInit {
  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly statusFilters = STATUS_FILTERS;
  readonly runStatusLabel = (status: RunStatus): string => RUN_STATUS_LABELS[status];

  readonly busy = signal(false);
  readonly projectId = signal('');
  readonly competency = signal('');
  readonly search = signal('');
  readonly projectFilter = signal<string>('all');
  readonly statusFilter = signal<StatusChoice>('all');
  readonly overwriteTarget = signal<OverwriteTarget | null>(null);
  readonly deleteTarget = signal<PayrollRun | null>(null);

  readonly db = computed(() => this.data.db());

  readonly projects = computed(() =>
    this.db()
      .projects.filter((project) => project.companyId === this.data.companyId())
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  readonly competencies = computed(() => {
    const known = this.payroll.knownCompetencies();
    const list = known.length ? known : [todayCompetency()];
    return list.includes(this.competency()) ? list : [...list, this.competency()].sort((a, b) => b.localeCompare(a));
  });

  readonly runs = computed(() =>
    [...this.db().runs].sort(
      (a, b) => b.competency.localeCompare(a.competency) || this.projectName(a.projectId).localeCompare(this.projectName(b.projectId)),
    ),
  );

  readonly rows = computed<RunRow[]>(() =>
    this.runs()
      .filter((run) => (this.projectFilter() === 'all' ? true : run.projectId === this.projectFilter()))
      .filter((run) => (this.statusFilter() === 'all' ? true : run.status === this.statusFilter()))
      .filter((run) => {
        const query = normalize(this.search());
        if (query === '') return true;
        return [this.projectName(run.projectId), run.projectId, run.competency]
          .filter((value) => value !== '')
          .some((value) => normalize(String(value)).includes(query));
      })
      .map((run) => ({
        run,
        project: this.db().projects.find((project) => project.id === run.projectId) ?? null,
        totals: this.payroll.totalsOfRun(run.id),
      })),
  );

  readonly kpis = computed(() => {
    const totals = this.rows().map((row) => row.totals);
    const add = (pick: (t: RunTotals) => number) => Math.round(totals.reduce((acc, t) => acc + pick(t), 0) * 100) / 100;
    const gross = add((t) => t.gross);
    const discounts = add((t) => t.discounts);
    return {
      headcount: add((t) => t.headcount),
      gross,
      discounts,
      net: add((t) => t.net),
      inss: add((t) => t.inss),
      fgts: add((t) => t.fgts),
      cost: Math.round((gross + add((t) => t.inss) + add((t) => t.fgts)) * 100) / 100,
    };
  });

  readonly selectedProject = computed(() => this.projects().find((project) => project.id === this.projectId()) ?? null);

  readonly targetRun = computed(() => {
    const project = this.selectedProject();
    const competency = this.competency();
    if (!project || !competency) return null;
    return this.db().runs.find((run) => run.projectId === project.id && run.competency === competency) ?? null;
  });

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
    if (!this.competency()) this.competency.set(this.payroll.knownCompetencies()[0] ?? todayCompetency());
    if (!this.projectId()) this.projectId.set(this.activeProject()?.id ?? '');
  }

  // ------------------------------------------------------------ agregados

  str(value: number): string {
    return String(value);
  }

  totalsOf(runId: string): RunTotals {
    return this.payroll.totalsOfRun(runId);
  }

  scopeHint(): string {
    const parts = [this.projectFilter() === 'all' ? 'todos os projetos' : this.projectName(this.projectFilter())];
    parts.push(this.statusFilter() === 'all' ? 'todos os status' : RUN_STATUS_LABELS[this.statusFilter() as RunStatus]);
    return `Filtro atual: ${parts[0]} · ${parts[1]}`;
  }

  deltaText(): string {
    const kpis = this.kpis();
    const delta = kpis.gross - kpis.discounts - kpis.net;
    return Math.abs(delta) < 0.005 ? 'sem diferença' : `sobras de arredondamento: ${cents(delta)}`;
  }

  statusBadge(status: RunStatus): string {
    return STATUS_BADGES[status];
  }

  closeHint(run: PayrollRun): string {
    return run.closedAt ? `Folha fechada em ${stamp(run.closedAt)} — edição bloqueada` : RUN_STATUS_LABELS[run.status];
  }

  overwriteLabel(): string {
    const target = this.overwriteTarget();
    return target ? `${target.project.name} · ${target.competency}` : '';
  }

  /** Status da folha que será sobrescrita — lido do próprio alvo do modal. */
  overwriteStatus(): string {
    const target = this.overwriteTarget();
    return target ? RUN_STATUS_LABELS[target.run.status] : '';
  }

  deleteSubtitle(run: PayrollRun): string {
    const project = this.db().projects.find((row) => row.id === run.projectId);
    return `${project?.name ?? 'Projeto'} · ${run.competency} · ${RUN_STATUS_LABELS[run.status]}`;
  }

  // ------------------------------------------------------------ geração

  askGenerate(): void {
    const project = this.selectedProject();
    const competency = this.competency();
    if (!project) {
      this.toast.info('Escolha o projeto antes de gerar a folha.');
      return;
    }
    if (!competency) {
      this.toast.info('Escolha a competência antes de gerar a folha.');
      return;
    }
    const existing = this.db().runs.find((run) => run.projectId === project.id && run.competency === competency);
    if (existing && (existing.status === 'reviewed' || existing.status === 'closed')) {
      this.overwriteTarget.set({ project, competency, run: existing });
      return;
    }
    void this.generate(project.id, competency);
  }

  confirmOverwrite(): void {
    const target = this.overwriteTarget();
    if (!target) return;
    void this.generate(target.project.id, target.competency);
  }

  async generate(projectId: string, competency: string): Promise<void> {
    this.busy.set(true);
    this.overwriteTarget.set(null);
    try {
      const { headcount } = await this.payroll.generateRun(projectId, competency);
      const project = this.projectName(projectId);
      this.toast.success(`Folha de ${project} · ${competency} calculada para ${headcount} funcionário(s).`);
      if (headcount === 0) {
        this.toast.info('Nenhum funcionário alocado nessa competência: confira Projetos, Funcionários e Ponto.');
      }
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao calcular a folha.');
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------ status

  async closeRun(run: PayrollRun): Promise<void> {
    const pending = this.payroll.linesOf(run.id).filter((line) => line.status === 'pending').length;
    this.busy.set(true);
    try {
      await this.payroll.setRunStatus(run.id, 'closed');
      this.toast.success(`Folha fechada e edição bloqueada.${pending ? ` ${pending} linha(s) ainda pendentes.` : ''}`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao fechar a folha.');
    } finally {
      this.busy.set(false);
    }
  }

  async reopen(run: PayrollRun): Promise<void> {
    this.busy.set(true);
    try {
      await this.payroll.setRunStatus(run.id, 'calculated');
      this.toast.success('Folha reaberta: ajustes e recálculo liberados.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao reabrir a folha.');
    } finally {
      this.busy.set(false);
    }
  }

  async confirmDelete(run: PayrollRun): Promise<void> {
    this.busy.set(true);
    try {
      await this.payroll.deleteRun(run.id);
      this.deleteTarget.set(null);
      await this.data.load();
      this.toast.success('Folha excluída. Ponto, parâmetros e cadastros continuam salvos.');
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao excluir a folha.');
    } finally {
      this.busy.set(false);
    }
  }

  clearFilters(): void {
    this.search.set('');
    this.projectFilter.set('all');
    this.statusFilter.set('all');
  }

  openRun(run: PayrollRun): void {
    void this.router.navigate(['/folha', run.id]);
  }

  // ------------------------------------------------------------ helpers

  private projectName(projectId: string): string {
    return this.db().projects.find((project) => project.id === projectId)?.name ?? 'Projeto removido';
  }

  private activeProject(): Project | null {
    const active = this.projects().filter((project) => project.status === 'active');
    return active[0] ?? this.projects()[0] ?? null;
  }
}
