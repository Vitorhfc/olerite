import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { todayCompetency } from '../../core/payroll/calendar';
import { DataService } from '../../core/data/data.service';
import { PayrollService } from '../../core/data/payroll.service';
import type {
  Assignment,
  Company,
  ParameterOrigin,
  PayrollParameters,
  Project,
  ProjectStatus,
  PayrollRun,
} from '../../core/domain/models';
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
import { BrlPipe, CompetencyPipe, DateBrPipe } from '../../shared/pipes/format.pipes';

const STATUS_LABELS: Record<ProjectStatus, string> = {
  active: 'Ativo',
  paused: 'Pausado',
  closed: 'Encerrado',
};

const STATUS_BADGES: Record<ProjectStatus, string> = {
  active: 'badge badge-success badge-dot',
  paused: 'badge badge-warning',
  closed: 'badge badge-neutral',
};

/** Estado do formulário de criação/edição. Datas vazias entram como string ''. */
interface ProjectForm {
  id: string | null;
  name: string;
  code: string;
  clientName: string;
  description: string;
  status: ProjectStatus;
  startsOn: string;
  endsOn: string;
}

/** Estado do mini-formulário de nova alocação no painel de detalhe. */
interface AllocationForm {
  employeeId: string;
  jobFunction: string;
  workdayLabel: string;
  startsOn: string;
  endsOn: string;
}

function blankProject(): ProjectForm {
  return { id: null, name: '', code: '', clientName: '', description: '', status: 'active', startsOn: '', endsOn: '' };
}

function blankAllocation(): AllocationForm {
  return { employeeId: '', jobFunction: '', workdayLabel: '', startsOn: new Date().toISOString().slice(0, 10), endsOn: '' };
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function text(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

@Component({
  selector: 'olerite-projects',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    ModalComponent,
    ModalFooterDirective,
    EmptyStateComponent,
    StatCardComponent,
    OriginChipComponent,
    IconComponent,
    BrlPipe,
    DateBrPipe,
    CompetencyPipe,
  ],
  styles: [
    `
      .grid-cards {
        display: grid;
        gap: 16px;
        grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
      }
      .project-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        cursor: pointer;
        height: 100%;
        transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
      }
      .project-card:hover {
        border-color: var(--brand-300);
        box-shadow: var(--shadow);
      }
      .project-card.is-open {
        border-color: var(--brand-500);
        box-shadow: 0 0 0 2px var(--brand-100);
      }
      .project-code {
        font-family: var(--mono);
        font-size: 0.74rem;
        color: var(--muted);
        letter-spacing: 0.05em;
      }
      .card-tools {
        display: flex;
        gap: 6px;
      }
      .param-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 9px 0;
        border-bottom: 1px solid var(--line);
      }
      .param-row:last-of-type {
        border-bottom: none;
      }
      .param-label {
        font-size: 0.76rem;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        font-weight: 620;
        color: var(--muted);
      }
      .bracket-line {
        font-size: 0.78rem;
        color: var(--ink-soft);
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
        min-width: 220px;
        max-width: 380px;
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
    `,
  ],
  template: `
    <olerite-page-header
      title="Projetos"
      icon="projetos"
      eyebrow="Cadastro"
      description="Cada projeto reúne seus funcionários alocados e carrega o recebimento padrão da equipe. Ajustes por funcionário são feitos em Regras e parâmetros."
    >
      <button type="button" oleriteHeaderActions class="btn btn-primary" (click)="openNew()">
        <olerite-icon name="mais" [size]="15" />
        Novo projeto
      </button>
    </olerite-page-header>

    <section class="grid grid-4">
      <olerite-stat label="Projetos" [value]="toStr(projects().length)" [hint]="company()?.name ?? 'Sem empresa carregada'" />
      <olerite-stat
        label="Ativos"
        [value]="toStr(countByStatus('active'))"
        hint="Projetos em andamento"
        tone="success"
      />
      <olerite-stat
        label="Efetivo alocado"
        [value]="toStr(activeHeadcount())"
        hint="Alocações ativas em todos os projetos"
        tone="info"
      />
      <olerite-stat
        label="Folhas geradas"
        [value]="toStr(runs().length)"
        hint="Última competência: {{ lastCompetency() | competency }}"
        tone="lavender"
      />
    </section>

    <div class="toolbar">
      <div class="search">
        <olerite-icon name="busca" [size]="15" />
        <input class="input" type="search" placeholder="Buscar por nome, código ou cliente" [ngModel]="search()" (ngModelChange)="search.set($event)" />
      </div>
      @for (option of statusOptions; track option.value) {
        <button
          type="button"
          class="chip"
          [attr.aria-pressed]="statusFilter() === option.value"
          (click)="statusFilter.set(option.value)"
        >
          {{ option.label }}
        </button>
      }
      <span class="hint">{{ filtered().length }} de {{ projects().length }} projeto(s)</span>
    </div>

    @if (filtered().length === 0) {
      <olerite-empty icon="◇" title="Nenhum projeto encontrado" description="Ajuste a busca ou o filtro, ou cadastre um novo projeto.">
        <button type="button" class="btn btn-soft" (click)="openNew()">
          <olerite-icon name="mais" [size]="15" />
          Novo projeto
        </button>
      </olerite-empty>
    } @else {
      <div class="grid-cards">
        @for (project of filtered(); track project.id) {
          <article
            class="card project-card"
            [class.is-open]="selectedId() === project.id"
            (click)="select(project.id)"
            (keydown.enter)="select(project.id)"
            tabindex="0"
          >
            <div class="row-between">
              <div class="stack-sm" style="min-width:0">
                @if (project.code) {
                  <span class="project-code">{{ project.code }}</span>
                }
                <h3 class="truncate">{{ project.name }}</h3>
              </div>
              <span class="card-tools">
                <button type="button" class="btn btn-ghost btn-icon" title="Editar projeto" (click)="openEdit(project); $event.stopPropagation()">
                  <olerite-icon name="editar" [size]="15" />
                </button>
                <button type="button" class="btn btn-ghost btn-icon" title="Excluir projeto" (click)="askDelete(project); $event.stopPropagation()">
                  <olerite-icon name="lixeira" [size]="15" />
                </button>
              </span>
            </div>

            <span>
              <span [class]="statusBadge(project.status)">{{ statusLabel(project.status) }}</span>
            </span>

            @if (project.clientName) {
              <p class="small soft truncate">Cliente: {{ project.clientName }}</p>
            }
            @if (project.description) {
              <p class="small muted truncate">{{ project.description }}</p>
            }

            <hr class="divider" />

            <div class="row-between">
              <span class="small soft"><strong class="num">{{ assignedCount(project.id) }}</strong> alocado(s)</span>
              @if (lastRunOf(project.id); as run) {
                <span class="small muted nowrap">Último líquido: <strong class="num">{{ lastRunNet(run) | brl }}</strong> · {{ run.competency | competency }}</span>
              } @else {
                <span class="small muted">Sem folha calculada</span>
              }
            </div>
            <div class="row-between">
              @if (project.startsOn || project.endsOn) {
                <span class="tiny muted">{{ project.startsOn ? (project.startsOn | dateBr) : '—' }} até {{ project.endsOn ? (project.endsOn | dateBr) : 'em aberto' }}</span>
              } @else {
                <span></span>
              }
              <span class="small strong">{{ selectedId() === project.id ? 'Detalhe aberto' : 'Abrir detalhe' }}</span>
            </div>
          </article>
        }
      </div>
    }

    @let project = selected();
    @if (project) {
      <section class="card card--pad0">
        <header class="card-header">
          <div class="row wrap">
            <h2>{{ project.name }}</h2>
            @if (project.code) {
              <span class="badge badge-neutral mono">{{ project.code }}</span>
            }
            <span [class]="statusBadge(project.status)">{{ statusLabel(project.status) }}</span>
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm" (click)="openEdit(project)">
              <olerite-icon name="editar" [size]="14" />
              Editar
            </button>
            <button type="button" class="btn btn-sm btn-ghost" (click)="selectedId.set(null)">Fechar detalhe</button>
          </div>
        </header>

        <div class="card-body">
          <div class="grid grid-2">
            <!-- Equipe alocada -->
            <div class="stack">
              <h4>Equipe alocada no projeto</h4>
              @if (assignmentsOf(project.id).length === 0) {
                <p class="hint">Nenhum funcionário alocado ainda. Use o formulário abaixo para vincular o primeiro.</p>
              } @else {
                <div class="table-wrap">
                  <table class="table table-compact">
                    <thead>
                      <tr>
                        <th>Matrícula</th>
                        <th>Nome</th>
                        <th>Função</th>
                        <th>Jornada</th>
                        <th>Início</th>
                        <th>Término</th>
                        <th>Status</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (assignment of assignmentsOf(project.id); track assignment.id) {
                        <tr>
                          <td class="num">{{ employeeOf(assignment.employeeId)?.registration ?? '—' }}</td>
                          <td>{{ employeeOf(assignment.employeeId)?.fullName ?? 'Funcionário removido' }}</td>
                          <td>{{ assignment.jobFunction ?? '—' }}</td>
                          <td>{{ assignment.workdayLabel ?? '—' }}</td>
                          <td class="nowrap">{{ assignment.startsOn | dateBr }}</td>
                          <td class="nowrap">{{ assignment.endsOn ? (assignment.endsOn | dateBr) : '—' }}</td>
                          <td>
                            @if (assignment.isActive) {
                              <span class="badge badge-success">Ativa</span>
                            } @else {
                              <span class="badge badge-neutral">Encerrada</span>
                            }
                          </td>
                          <td class="right">
                            <button type="button" class="btn btn-ghost btn-icon" title="Remover alocação" (click)="removeAssignment(assignment)">
                              <olerite-icon name="lixeira" [size]="14" />
                            </button>
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }

              <div class="card card--flat card--tinted">
                <div class="stack-sm">
                  <h4>Nova alocação</h4>
                  @if (freeEmployees(project.id).length === 0) {
                    <p class="hint">Todos os funcionários do cadastro já estão vinculados a este projeto.</p>
                  } @else {
                    <div class="form-grid">
                      <label class="field">
                        <span class="field-label">Funcionário</span>
                        <select class="select" [(ngModel)]="allocationForm.employeeId">
                          <option value="">Selecione…</option>
                          @for (employee of freeEmployees(project.id); track employee.id) {
                            <option [value]="employee.id">{{ employee.registration }} · {{ employee.fullName }}</option>
                          }
                        </select>
                      </label>
                      <label class="field">
                        <span class="field-label">Função no projeto</span>
                        <input class="input" type="text" placeholder="Ex.: Auxiliar de serviços gerais" [(ngModel)]="allocationForm.jobFunction" />
                      </label>
                      <label class="field">
                        <span class="field-label">Jornada</span>
                        <input class="input" type="text" placeholder="Ex.: 22h às 04h · 12x36" [(ngModel)]="allocationForm.workdayLabel" />
                      </label>
                      <label class="field">
                        <span class="field-label">Início</span>
                        <input class="input" type="date" [(ngModel)]="allocationForm.startsOn" />
                      </label>
                      <label class="field">
                        <span class="field-label">Término (opcional)</span>
                        <input class="input" type="date" [(ngModel)]="allocationForm.endsOn" />
                      </label>
                    </div>
                    @if (allocationError()) {
                      <p class="error-text">{{ allocationError() }}</p>
                    }
                    <div class="row-end">
                      <button type="button" class="btn btn-primary btn-sm" (click)="addAssignment(project)">
                        <olerite-icon name="mais" [size]="14" />
                        Alocar no projeto
                      </button>
                    </div>
                  }
                </div>
              </div>
            </div>

            <!-- Recebimento padrão -->
            <div class="stack">
              <div class="row-between">
                <h4>Recebimento padrão do projeto</h4>
                <label class="row nowrap">
                  <span class="hint">Competência</span>
                  <select class="select" style="width:auto" [ngModel]="competency()" (ngModelChange)="competency.set($event)">
                    @for (option of competencies(); track option) {
                      <option [value]="option">{{ option | competency }}</option>
                    }
                  </select>
                </label>
              </div>

              @if (scopeParameters(); as params) {
                <div>
                  <div class="param-row">
                    <div class="stack-sm">
                      <span class="param-label">Salário-base</span>
                      <span class="mono strong">{{ params.monthlySalary | brl }}</span>
                    </div>
                    <olerite-origin [origin]="originOf(params, 'monthlySalary')" />
                  </div>
                  <div class="param-row">
                    <div class="stack-sm">
                      <span class="param-label">Divisor de horas</span>
                      <span class="mono strong">{{ params.hourDivisor }}</span>
                    </div>
                    <olerite-origin [origin]="originOf(params, 'hourDivisor')" />
                  </div>
                  <div class="param-row">
                    <div class="stack-sm">
                      <span class="param-label">Dia do ciclo</span>
                      <span class="mono strong">{{ params.payableDays }}/{{ params.proportionalityDivisor }} dias · fecha no dia {{ cycleDay() }}</span>
                    </div>
                    <olerite-origin [origin]="originOf(params, 'payableDays')" />
                  </div>
                  <div class="param-row">
                    <div class="stack-sm">
                      <span class="param-label">VT (percentual sobre o salário pago)</span>
                      <span class="mono strong">{{ params.vtPercent }}%</span>
                    </div>
                    <olerite-origin [origin]="originOf(params, 'vtPercent')" />
                  </div>
                  <div class="param-row">
                    <div class="stack-sm">
                      <span class="param-label">Fator DSR sobre hora extra</span>
                      <span class="mono strong">{{ params.dsrFactor === null ? 'Desligado (modo calendário)' : params.dsrFactor }}</span>
                    </div>
                    <olerite-origin [origin]="originOf(params, 'dsrFactor')" />
                  </div>
                  <div class="param-row">
                    <div class="stack-sm grow">
                      <span class="param-label">Faixas de INSS</span>
                      @for (bracket of params.inssBrackets; track bracket.from) {
                        <span class="bracket-line mono">
                          {{ bracket.from | brl }} até {{ bracket.to === null ? 'sem teto' : (bracket.to | brl) }} · {{ bracket.rate }}%
                        </span>
                      }
                    </div>
                    <olerite-origin [origin]="originOf(params, 'inssBrackets')" />
                  </div>
                </div>
                <p class="hint">
                  Estes são os parâmetros efetivos da empresa + projeto na competência escolhida. Overrides por funcionário
                  aparecem quando existe conjunto no escopo "Funcionário" ou "Funcionário no projeto".
                </p>
                <a class="btn btn-soft btn-sm" routerLink="/regras">
                  <olerite-icon name="regras" [size]="14" />
                  Editar regras e parâmetros
                </a>
              }
            </div>
          </div>
        </div>
      </section>
    }

    <!-- Modal de criação/edição -->
    @if (form) {
      <olerite-modal
        [title]="form.id ? 'Editar projeto' : 'Novo projeto'"
        subtitle="Dados do projeto. Nome é obrigatório."
        (closed)="closeForm()"
      >
        <div class="form-grid">
          <label class="field">
            <span class="field-label">Nome *</span>
            <input class="input" [class.invalid]="form.id === null && form.name.trim() === ''" type="text" [(ngModel)]="form.name" placeholder="Ex.: Condominio Aurora" />
          </label>
          <label class="field">
            <span class="field-label">Código</span>
            <input class="input" type="text" [(ngModel)]="form.code" placeholder="Ex.: AUR-01" />
          </label>
          <label class="field">
            <span class="field-label">Cliente</span>
            <input class="input" type="text" [(ngModel)]="form.clientName" />
          </label>
          <label class="field">
            <span class="field-label">Status</span>
            <select class="select" [(ngModel)]="form.status">
              <option value="active">Ativo</option>
              <option value="paused">Pausado</option>
              <option value="closed">Encerrado</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Início</span>
            <input class="input" type="date" [(ngModel)]="form.startsOn" />
          </label>
          <label class="field">
            <span class="field-label">Término</span>
            <input class="input" [class.invalid]="endsBeforeStart()" type="date" [(ngModel)]="form.endsOn" />
          </label>
        </div>
        <label class="field" style="margin-top: 14px">
          <span class="field-label">Descrição</span>
          <textarea class="textarea" [(ngModel)]="form.description" placeholder="Escopo da equipe, turnos, particularidades do acerto…"></textarea>
        </label>

        @if (form.name.trim() === '') {
          <p class="error-text">Informe o nome do projeto.</p>
        }
        @if (endsBeforeStart()) {
          <p class="error-text">A data de término não pode ser anterior à data de início.</p>
        }

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="closeForm()">Cancelar</button>
          <button type="button" class="btn btn-primary" [disabled]="!canSave() || busy" (click)="saveProject(form)">
            @if (busy) {
              <span class="spinner"></span>
            }
            {{ form.id ? 'Salvar alterações' : 'Criar projeto' }}
          </button>
        </div>
      </olerite-modal>
    }

    <!-- Modal de exclusão -->
    @if (deleteTarget) {
      <olerite-modal size="narrow" title="Excluir projeto" [subtitle]="deleteTarget.name" (closed)="deleteTarget = null">
        @if (deleteTarget.id && deleteHasRuns(deleteTarget.id)) {
          <div class="banner banner-danger">
            <olerite-icon name="alerta" [size]="16" />
            <span>Este projeto possui folha calculada. Apague as folhas correspondentes em Cálculo da folha antes de excluí-lo.</span>
          </div>
        } @else {
          <div class="banner banner-warning">
            <olerite-icon name="alerta" [size]="16" />
            <span>
              A exclusão remove {{ deleteAssignmentCount(deleteTarget.id) }} alocação(ões) de funcionários deste projeto.
              O cadastro dos funcionários é preservado.
            </span>
          </div>
        }
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="deleteTarget = null">Cancelar</button>
          <button
            type="button"
            class="btn btn-danger"
            [disabled]="!deleteTarget.id || deleteHasRuns(deleteTarget.id) || busy"
            (click)="confirmDelete(deleteTarget)"
          >
            <olerite-icon name="lixeira" [size]="14" />
            Excluir definitivamente
          </button>
        </div>
      </olerite-modal>
    }
  `,
})
export class ProjectsScreenComponent implements OnInit {
  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly toast = inject(ToastService);

  readonly statusOptions = [
    { value: 'all' as const, label: 'Todos' },
    { value: 'active' as const, label: 'Ativos' },
    { value: 'paused' as const, label: 'Pausados' },
    { value: 'closed' as const, label: 'Encerrados' },
  ];

  readonly search = signal('');
  readonly statusFilter = signal<'all' | ProjectStatus>('all');
  readonly selectedId = signal<string | null>(null);
  readonly competency = signal<string>('');
  readonly allocationErrorSignal = signal<string | null>(null);

  form: ProjectForm | null = null;
  deleteTarget: Project | null = null;
  allocationForm: AllocationForm = blankAllocation();
  busy = false;

  readonly db = computed(() => this.data.db());
  readonly company = computed<Company | null>(() => this.db().companies[0] ?? null);
  readonly projects = computed(() => this.db().projects.filter((project) => project.companyId === this.data.companyId()));
  readonly runs = computed(() => this.db().runs);

  readonly filtered = computed(() => {
    const query = normalize(this.search());
    const status = this.statusFilter();
    return this.projects()
      .filter((project) => (status === 'all' ? true : project.status === status))
      .filter((project) =>
        query === ''
          ? true
          : [project.name, project.code ?? '', project.clientName ?? ''].some((field) => normalize(field).includes(query)),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly selected = computed(() => this.projects().find((project) => project.id === this.selectedId()) ?? null);

  readonly competencies = computed(() => {
    const known = this.payroll.knownCompetencies();
    return known.length ? known : [todayCompetency()];
  });

  /** Parâmetros efetivos do projeto (escopo empresa + projeto, sem override de funcionário). */
  readonly scopeParameters = computed<PayrollParameters | null>(() => {
    const project = this.selected();
    if (!project) return null;
    return this.payroll.parametersFor(this.projectScope(project), this.competency() || todayCompetency());
  });

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
    if (!this.competency()) this.competency.set(this.competencies()[0] ?? todayCompetency());
  }

  // ------------------------------------------------------------- agregados

  countByStatus(status: ProjectStatus): number {
    return this.projects().filter((project) => project.status === status).length;
  }

  toStr(value: number): string {
    return String(value);
  }

  activeHeadcount(): number {
    const ids = new Set(this.projects().map((project) => project.id));
    return this.db().assignments.filter((assignment) => assignment.isActive && ids.has(assignment.projectId)).length;
  }

  lastCompetency(): string | null {
    const list = this.competencies();
    return list.length ? list[0] : null;
  }

  assignedCount(projectId: string): number {
    return this.db().assignments.filter((assignment) => assignment.projectId === projectId && assignment.isActive).length;
  }

  lastRunOf(projectId: string): PayrollRun | null {
    const runs = this.db()
      .runs.filter((run) => run.projectId === projectId)
      .sort((a, b) => b.competency.localeCompare(a.competency));
    return runs[0] ?? null;
  }

  lastRunNet(run: PayrollRun): number {
    return this.payroll.totalsOfRun(run.id).net;
  }

  assignmentsOf(projectId: string): Assignment[] {
    return this.db()
      .assignments.filter((assignment) => assignment.projectId === projectId)
      .sort((a, b) => (a.isActive === b.isActive ? a.startsOn.localeCompare(b.startsOn) : a.isActive ? -1 : 1));
  }

  employeeOf(employeeId: string) {
    return this.db().employees.find((employee) => employee.id === employeeId) ?? null;
  }

  freeEmployees(projectId: string) {
    const used = new Set(
      this.db()
        .assignments.filter((assignment) => assignment.projectId === projectId && assignment.isActive)
        .map((assignment) => assignment.employeeId),
    );
    return this.db()
      .employees.filter((employee) => employee.companyId === this.data.companyId() && !used.has(employee.id))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  cycleDay(): number | string {
    return this.company()?.fiscalDay ?? '—';
  }

  statusLabel(status: ProjectStatus): string {
    return STATUS_LABELS[status];
  }

  statusBadge(status: ProjectStatus): string {
    return STATUS_BADGES[status];
  }

  originOf(params: PayrollParameters, key: keyof PayrollParameters): ParameterOrigin {
    return params.origins?.[key] ?? 'manual';
  }

  // ------------------------------------------------------------- formulário

  openNew(): void {
    this.form = blankProject();
  }

  openEdit(project: Project): void {
    this.form = {
      id: project.id,
      name: project.name,
      code: project.code ?? '',
      clientName: project.clientName ?? '',
      description: project.description ?? '',
      status: project.status,
      startsOn: project.startsOn ?? '',
      endsOn: project.endsOn ?? '',
    };
  }

  closeForm(): void {
    this.form = null;
  }

  endsBeforeStart(): boolean {
    const form = this.form;
    return !!form && form.startsOn !== '' && form.endsOn !== '' && form.endsOn < form.startsOn;
  }

  canSave(): boolean {
    const form = this.form;
    return !!form && form.name.trim() !== '' && !this.endsBeforeStart();
  }

  async saveProject(form: ProjectForm): Promise<void> {
    if (!this.canSave()) return;
    this.busy = true;
    try {
      const existing = form.id ? this.projects().find((project) => project.id === form.id) : undefined;
      const project: Project = {
        id: form.id ?? crypto.randomUUID(),
        companyId: existing?.companyId ?? this.data.companyId() ?? '',
        name: form.name.trim(),
        code: text(form.code),
        description: text(form.description),
        status: form.status,
        clientName: text(form.clientName),
        startsOn: form.startsOn === '' ? null : form.startsOn,
        endsOn: form.endsOn === '' ? null : form.endsOn,
      };
      await this.data.save('projects', project);
      this.toast.success(form.id ? 'Projeto atualizado.' : 'Projeto criado.');
      this.form = null;
      if (!form.id) this.selectedId.set(project.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao salvar o projeto.');
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------- exclusão

  askDelete(project: Project): void {
    this.deleteTarget = project;
  }

  deleteHasRuns(projectId: string): boolean {
    return this.db().runs.some((run) => run.projectId === projectId);
  }

  deleteAssignmentCount(projectId: string | null): number {
    if (!projectId) return 0;
    return this.db().assignments.filter((assignment) => assignment.projectId === projectId).length;
  }

  async confirmDelete(project: Project): Promise<void> {
    if (this.deleteHasRuns(project.id)) return;
    this.busy = true;
    try {
      for (const assignment of this.db().assignments.filter((row) => row.projectId === project.id)) {
        await this.data.remove('assignments', assignment.id);
      }
      await this.data.remove('projects', project.id);
      this.toast.success(`Projeto "${project.name}" excluído com suas alocações.`);
      this.deleteTarget = null;
      if (this.selectedId() === project.id) this.selectedId.set(null);
      await this.data.load();
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao excluir o projeto.');
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------- alocações

  select(projectId: string): void {
    this.selectedId.update((current) => (current === projectId ? null : projectId));
    this.allocationForm = blankAllocation();
    this.allocationErrorSignal.set(null);
  }

  allocationError(): string | null {
    return this.allocationErrorSignal();
  }

  async addAssignment(project: Project): Promise<void> {
    const form = this.allocationForm;
    if (!form.employeeId) {
      this.allocationErrorSignal.set('Selecione o funcionário que será alocado.');
      return;
    }
    if (form.startsOn === '') {
      this.allocationErrorSignal.set('Informe a data de início da alocação.');
      return;
    }
    if (form.endsOn !== '' && form.endsOn < form.startsOn) {
      this.allocationErrorSignal.set('O término da alocação não pode ser anterior ao início.');
      return;
    }
    if (
      this.db().assignments.some(
        (assignment) => assignment.projectId === project.id && assignment.employeeId === form.employeeId && assignment.isActive,
      )
    ) {
      this.allocationErrorSignal.set('Este funcionário já está alocado no projeto.');
      return;
    }

    const employee = this.employeeOf(form.employeeId);
    const assignment: Assignment = {
      id: crypto.randomUUID(),
      projectId: project.id,
      employeeId: form.employeeId,
      startsOn: form.startsOn,
      endsOn: form.endsOn === '' ? null : form.endsOn,
      isActive: true,
      workdayLabel: text(form.workdayLabel),
      jobFunction: text(form.jobFunction) ?? employee?.roleTitle ?? null,
    };
    this.busy = true;
    try {
      await this.data.save('assignments', assignment);
      this.toast.success(`${employee?.fullName ?? 'Funcionário'} alocado em ${project.name}.`);
      this.allocationForm = blankAllocation();
      this.allocationErrorSignal.set(null);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao alocar o funcionário.');
    } finally {
      this.busy = false;
    }
  }

  async removeAssignment(assignment: Assignment): Promise<void> {
    try {
      await this.data.remove('assignments', assignment.id);
      const employee = this.employeeOf(assignment.employeeId);
      this.toast.success(`Alocação de ${employee?.fullName ?? 'funcionário'} removida.`);
      await this.data.load();
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao remover a alocação.');
    }
  }

  /** Escopo artificial: faz parametersFor resolver apenas empresa + projeto. */
  private projectScope(project: Project): Assignment {
    return {
      id: '__project_scope__',
      projectId: project.id,
      employeeId: '__project_scope__',
      startsOn: '1900-01-01',
      isActive: true,
    };
  }
}
