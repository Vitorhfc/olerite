import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { todayCompetency } from '../../core/payroll/calendar';
import { DataService } from '../../core/data/data.service';
import { PayrollService, type LinePreview } from '../../core/data/payroll.service';
import { ExcelService, type SheetColumn } from '../../core/spreadsheet/excel.service';
import type { Assignment, Employee, ParameterOrigin, PayrollParameters, Project } from '../../core/domain/models';
import { ToastService } from '../../shared/notifications/toast.service';
import {
  EmptyStateComponent,
  ModalComponent,
  ModalFooterDirective,
  OriginChipComponent,
  PageHeaderComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { BrlPipe, CompetencyPipe, DateBrPipe } from '../../shared/pipes/format.pipes';

/** Estado do formulário de criação/edição. Campos opcionais vazios entram como string ''. */
interface EmployeeForm {
  id: string | null;
  registration: string;
  fullName: string;
  roleTitle: string;
  cpf: string;
  admissionDate: string;
  terminationDate: string;
  email: string;
  notes: string;
}

interface AllocationForm {
  projectId: string;
  jobFunction: string;
  workdayLabel: string;
  startsOn: string;
  endsOn: string;
}

const NATURE_LABELS: Record<'earning' | 'deduction' | 'informative', string> = {
  earning: 'Vencimento',
  deduction: 'Desconto',
  informative: 'Informativo',
};

const NATURE_BADGES: Record<'earning' | 'deduction' | 'informative', string> = {
  earning: 'badge badge-success',
  deduction: 'badge badge-danger',
  informative: 'badge badge-info',
};

const REGISTRATION_COLUMNS: SheetColumn[] = [
  { key: 'registration', label: 'Matrícula', width: 12 },
  { key: 'fullName', label: 'Nome completo', width: 32 },
  { key: 'roleTitle', label: 'Cargo', width: 24 },
  { key: 'cpf', label: 'CPF', width: 16 },
  { key: 'admissionDate', label: 'Admissão', width: 12 },
  { key: 'terminationDate', label: 'Desligamento', width: 14 },
  { key: 'email', label: 'E-mail', width: 28 },
  { key: 'situation', label: 'Situação', width: 12 },
  { key: 'projects', label: 'Projetos', width: 36 },
  { key: 'notes', label: 'Observações', width: 40 },
];

function blankEmployee(): EmployeeForm {
  return {
    id: null,
    registration: '',
    fullName: '',
    roleTitle: '',
    cpf: '',
    admissionDate: '',
    terminationDate: '',
    email: '',
    notes: '',
  };
}

function blankAllocation(): AllocationForm {
  return { projectId: '', jobFunction: '', workdayLabel: '', startsOn: new Date().toISOString().slice(0, 10), endsOn: '' };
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
  selector: 'olerite-employees',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    ModalComponent,
    ModalFooterDirective,
    EmptyStateComponent,
    OriginChipComponent,
    IconComponent,
    BrlPipe,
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
      .project-tag {
        display: inline-block;
        margin: 1px 4px 1px 0;
      }
      .param-line {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 0;
        border-bottom: 1px solid var(--line);
        font-size: 0.84rem;
      }
      .param-line:last-child {
        border-bottom: none;
      }
      .param-name {
        color: var(--muted);
        font-size: 0.76rem;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        font-weight: 620;
      }
      .alloc-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .total-row td {
        background: var(--panel-alt);
        font-weight: 640;
      }
    `,
  ],
  template: `
    <olerite-page-header
      title="Funcionários"
      icon="funcionarios"
      eyebrow="Cadastro"
      description="A base de pessoas da empresa. O recebimento é pensado por projeto: o mesmo funcionário pode ter valores diferentes em cada alocação."
    >
      <div class="row wrap" oleriteHeaderActions>
        <button type="button" class="btn" (click)="exportRegistration()">
          <olerite-icon name="baixar" [size]="15" />
          Baixar cadastro (Excel)
        </button>
        <button type="button" class="btn btn-primary" (click)="openNew()">
          <olerite-icon name="mais" [size]="15" />
          Novo funcionário
        </button>
      </div>
    </olerite-page-header>

    <div class="toolbar">
      <div class="search">
        <olerite-icon name="busca" [size]="15" />
        <input
          class="input"
          type="search"
          placeholder="Buscar por nome, matrícula ou CPF"
          [ngModel]="search()"
          (ngModelChange)="search.set($event)"
        />
      </div>
      <label class="row nowrap">
        <span class="hint">Projeto</span>
        <select class="select" style="width:auto" [ngModel]="projectFilter()" (ngModelChange)="projectFilter.set($event)">
          <option value="all">Todos os projetos</option>
          @for (project of projects(); track project.id) {
            <option [value]="project.id">{{ project.name }}</option>
          }
        </select>
      </label>
      @if (projectFilter() !== 'all') {
        <button type="button" class="btn btn-ghost btn-sm" (click)="projectFilter.set('all')">Limpar filtro</button>
      }
      <span class="hint">{{ filtered().length }} de {{ employees().length }} funcionário(s)</span>
    </div>

    @if (filtered().length === 0) {
      <olerite-empty icon="○" title="Nenhum funcionário encontrado" description="Cadastre o primeiro funcionário para começar a alocá-lo nos projetos.">
        <button type="button" class="btn btn-soft" (click)="openNew()">
          <olerite-icon name="mais" [size]="15" />
          Novo funcionário
        </button>
      </olerite-empty>
    } @else {
      <section class="card card--pad0">
        <div class="table-wrap">
          <table class="table table-clickable">
            <thead>
              <tr>
                <th>Matrícula</th>
                <th>Nome</th>
                <th>Cargo</th>
                <th>Admissão</th>
                <th>Desligamento</th>
                <th>Projetos</th>
                <th>Situação</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              @for (employee of filtered(); track employee.id) {
                <tr (click)="openDetail(employee.id)">
                  <td class="num">{{ employee.registration }}</td>
                  <td class="strong">{{ employee.fullName }}</td>
                  <td>{{ employee.roleTitle ?? '—' }}</td>
                  <td class="nowrap">{{ employee.admissionDate ? (employee.admissionDate | dateBr) : '—' }}</td>
                  <td class="nowrap">{{ employee.terminationDate ? (employee.terminationDate | dateBr) : '—' }}</td>
                  <td>
                    @for (name of projectNamesOf(employee.id); track name) {
                      <span class="badge badge-neutral project-tag">{{ name }}</span>
                    }
                    @if (projectNamesOf(employee.id).length === 0) {
                      <span class="muted small">sem alocação</span>
                    }
                  </td>
                  <td>
                    @if (employee.terminationDate) {
                      <span class="badge badge-neutral badge-dot">Desligado</span>
                    } @else {
                      <span class="badge badge-success badge-dot">Ativo</span>
                    }
                  </td>
                  <td class="right">
                    <span class="row-end">
                      <button type="button" class="btn btn-ghost btn-icon" title="Editar" (click)="openEdit(employee); $event.stopPropagation()">
                        <olerite-icon name="editar" [size]="14" />
                      </button>
                      <button type="button" class="btn btn-ghost btn-icon" title="Excluir" (click)="askDelete(employee); $event.stopPropagation()">
                        <olerite-icon name="lixeira" [size]="14" />
                      </button>
                      <olerite-icon name="seta" [size]="14" />
                    </span>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }

    <!-- Modal CRUD -->
    @if (form) {
      <olerite-modal
        [title]="form.id ? 'Editar funcionário' : 'Novo funcionário'"
        subtitle="Matrícula única na empresa. Campos opcionais podem ficar em branco."
        (closed)="closeForm()"
      >
        <div class="form-grid">
          <label class="field">
            <span class="field-label">Matrícula *</span>
            <input class="input" [class.invalid]="registrationDuplicated()" type="text" [(ngModel)]="form.registration" placeholder="Ex.: DEMO-001" />
          </label>
          <label class="field">
            <span class="field-label">Nome completo *</span>
            <input class="input" [class.invalid]="form.fullName.trim() === ''" type="text" [(ngModel)]="form.fullName" />
          </label>
          <label class="field">
            <span class="field-label">Cargo</span>
            <input class="input" type="text" [(ngModel)]="form.roleTitle" placeholder="Ex.: Auxiliar de serviços gerais" />
          </label>
          <label class="field">
            <span class="field-label">CPF</span>
            <input class="input" type="text" [(ngModel)]="form.cpf" placeholder="Somente números" />
          </label>
          <label class="field">
            <span class="field-label">Admissão</span>
            <input class="input" type="date" [(ngModel)]="form.admissionDate" />
          </label>
          <label class="field">
            <span class="field-label">Desligamento</span>
            <input class="input" [class.invalid]="terminationBeforeAdmission()" type="date" [(ngModel)]="form.terminationDate" />
          </label>
          <label class="field">
            <span class="field-label">E-mail</span>
            <input class="input" type="email" [(ngModel)]="form.email" placeholder="nome@empresa.com" />
          </label>
        </div>
        <label class="field" style="margin-top: 14px">
          <span class="field-label">Observações</span>
          <textarea class="textarea" [(ngModel)]="form.notes" placeholder="Acordos, restrições de jornada, particularidades do acerto…"></textarea>
        </label>

        @if (form.fullName.trim() === '') {
          <p class="error-text">Informe o nome completo do funcionário.</p>
        }
        @if (form.registration.trim() === '') {
          <p class="error-text">Informe a matrícula.</p>
        } @else if (registrationDuplicated()) {
          <p class="error-text">Já existe funcionário com esta matrícula na empresa.</p>
        }
        @if (terminationBeforeAdmission()) {
          <p class="error-text">A data de desligamento não pode ser anterior à admissão.</p>
        }
        @if (invalidEmail()) {
          <p class="error-text">E-mail inválido: use o formato nome@dominio.</p>
        }

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="closeForm()">Cancelar</button>
          <button type="button" class="btn btn-primary" [disabled]="!canSave() || busy" (click)="saveEmployee(form)">
            @if (busy) {
              <span class="spinner"></span>
            }
            {{ form.id ? 'Salvar alterações' : 'Cadastrar funcionário' }}
          </button>
        </div>
      </olerite-modal>
    }

    <!-- Confirmação de exclusão -->
    @if (deleteTarget) {
      <olerite-modal size="narrow" title="Excluir funcionário" [subtitle]="deleteTarget.fullName" (closed)="deleteTarget = null">
        @if (deleteTarget.id && hasPayrollLines(deleteTarget.id)) {
          <div class="banner banner-danger">
            <olerite-icon name="alerta" [size]="16" />
            <span>Este funcionário possui linhas em folhas calculadas. A exclusão fica bloqueada para não romper o histórico.</span>
          </div>
        } @else {
          <div class="banner banner-warning">
            <olerite-icon name="alerta" [size]="16" />
            <span>As {{ assignmentCount(deleteTarget.id) }} alocação(ões) em projetos também serão removidas.</span>
          </div>
        }
        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="deleteTarget = null">Cancelar</button>
          <button
            type="button"
            class="btn btn-danger"
            [disabled]="!deleteTarget.id || hasPayrollLines(deleteTarget.id!) || busy"
            (click)="confirmDelete(deleteTarget)"
          >
            <olerite-icon name="lixeira" [size]="14" />
            Excluir definitivamente
          </button>
        </div>
      </olerite-modal>
    }

    <!-- Detalhe do funcionário -->
    @let employee = detailEmployee();
    @if (employee) {
      <olerite-modal size="wide" [title]="employee.fullName" [subtitle]="'Matrícula ' + employee.registration + (employee.roleTitle ? ' · ' + employee.roleTitle : '')" (closed)="detailId.set(null)">
        <div class="stack">
          <!-- Alocações -->
          <section class="stack-sm">
            <h4>Alocações por projeto</h4>
            @if (detailAssignments().length === 0) {
              <p class="hint">Sem alocações. Vincule este funcionário a um projeto abaixo.</p>
            } @else {
              <div class="table-wrap">
                <table class="table table-compact">
                  <thead>
                    <tr>
                      <th>Projeto</th>
                      <th>Função</th>
                      <th>Jornada</th>
                      <th>Início</th>
                      <th>Término</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (assignment of detailAssignments(); track assignment.id) {
                      <tr>
                        <td class="strong">{{ projectName(assignment.projectId) }}</td>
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

            @if (freeProjects(employee.id).length > 0) {
              <div class="card card--flat card--tinted">
                <div class="form-grid">
                  <label class="field">
                    <span class="field-label">Projeto</span>
                    <select class="select" [(ngModel)]="allocationForm.projectId">
                      <option value="">Selecione…</option>
                      @for (project of freeProjects(employee.id); track project.id) {
                        <option [value]="project.id">{{ project.name }}</option>
                      }
                    </select>
                  </label>
                  <label class="field">
                    <span class="field-label">Função (opcional)</span>
                    <input class="input" type="text" [(ngModel)]="allocationForm.jobFunction" [placeholder]="employee.roleTitle ?? 'Função no projeto'" />
                  </label>
                  <label class="field">
                    <span class="field-label">Jornada (opcional)</span>
                    <input class="input" type="text" [(ngModel)]="allocationForm.workdayLabel" placeholder="Ex.: 08:00 às 17:00" />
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
                <div class="row-end" style="margin-top: 10px">
                  <button type="button" class="btn btn-primary btn-sm" (click)="addAssignment(employee)">
                    <olerite-icon name="mais" [size]="14" />
                    Alocar
                  </button>
                </div>
              </div>
            }
          </section>

          <hr class="divider" />

          <!-- Recebimento por projeto -->
          <section class="stack-sm">
            <div class="row-between">
              <h4>Recebimento por projeto — {{ detailCompetency() | competency }}</h4>
              <label class="row nowrap">
                <span class="hint">Competência</span>
                <select class="select" style="width:auto" [ngModel]="detailCompetency()" (ngModelChange)="detailCompetency.set($event)">
                  @for (option of competencies(); track option) {
                    <option [value]="option">{{ option | competency }}</option>
                  }
                </select>
              </label>
            </div>
            @if (detailAssignments().length >= 2) {
              <div class="banner banner-info">
                <olerite-icon name="alerta" [size]="16" />
                <span>O mesmo funcionário pode receber valores diferentes em projetos diferentes: cada coluna abaixo é a resolução de parâmetros daquela alocação.</span>
              </div>
            }
            @if (detailAssignments().length === 0) {
              <p class="hint">Aloque o funcionário em um projeto para comparar o recebimento.</p>
            } @else {
              <div class="grid grid-3">
                @for (entry of comparison(); track entry.assignment.id) {
                  <article class="card alloc-card">
                    <h3 class="truncate">{{ entry.projectName }}</h3>
                    <div class="param-line">
                      <span class="param-name">Salário</span>
                      <span class="row"><span class="mono strong">{{ entry.parameters.monthlySalary | brl }}</span><olerite-origin [origin]="originOf(entry.parameters, 'monthlySalary')" /></span>
                    </div>
                    <div class="param-line">
                      <span class="param-name">Divisor de horas</span>
                      <span class="row"><span class="mono strong">{{ entry.parameters.hourDivisor }}</span><olerite-origin [origin]="originOf(entry.parameters, 'hourDivisor')" /></span>
                    </div>
                    <div class="param-line">
                      <span class="param-name">VT</span>
                      <span class="row"><span class="mono strong">{{ entry.parameters.vtPercent }}%</span><olerite-origin [origin]="originOf(entry.parameters, 'vtPercent')" /></span>
                    </div>
                    <div class="param-line">
                      <span class="param-name">Fator DSR</span>
                      <span class="row"><span class="mono strong">{{ entry.parameters.dsrFactor ?? '—' }}</span><olerite-origin [origin]="originOf(entry.parameters, 'dsrFactor')" /></span>
                    </div>
                    <div class="param-line">
                      <span class="param-name">Bônus</span>
                      <span class="row"><span class="mono strong">{{ entry.parameters.bonusAmount | brl }}</span><olerite-origin [origin]="originOf(entry.parameters, 'bonusAmount')" /></span>
                    </div>
                    <div class="param-line">
                      <span class="param-name">VR</span>
                      <span class="row"><span class="mono strong">{{ entry.parameters.vrAmount | brl }}</span><olerite-origin [origin]="originOf(entry.parameters, 'vrAmount')" /></span>
                    </div>
                  </article>
                }
              </div>
              <p class="hint">
                <a routerLink="/regras">Editar regras e parâmetros</a> — os valores acima vêm dos conjuntos por escopo empresa → projeto → funcionário → alocação.
              </p>
            }
          </section>

          <hr class="divider" />

          <!-- Prévia de cálculo -->
          <section class="stack-sm">
            <div class="row-between wrap">
              <h4>Prévia de cálculo (não grava nada)</h4>
              <label class="row nowrap">
                <span class="hint">Alocação</span>
                <select class="select" style="width:auto" [ngModel]="previewAssignment()" (ngModelChange)="pickPreview($event)">
                  <option value="">Selecione…</option>
                  @for (assignment of detailAssignments(); track assignment.id) {
                    <option [value]="assignment.id">{{ projectName(assignment.projectId) }}</option>
                  }
                </select>
              </label>
            </div>

            @if (!previewAssignment()) {
              <p class="hint">Escolha uma alocação para ver a prévia dos valores na competência {{ detailCompetency() | competency }}.</p>
            } @else if (preview(); as result) {
              @if (!result.timeRecord) {
                <div class="banner banner-warning">
                  <olerite-icon name="alerta" [size]="16" />
                  <span>Sem ponto lançado nesta competência: a prévia usa apenas os parâmetros fixos (salário, VT, VR, bônus, INSS).</span>
                </div>
              }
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
                      <th>Código</th>
                      <th>Descrição</th>
                      <th>Natureza</th>
                      <th class="right">Valor</th>
                      <th>Regra utilizada</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (item of result.calculation.items; track $index) {
                      <tr>
                        <td class="mono">{{ item.code }}</td>
                        <td>{{ item.description }}</td>
                        <td><span [class]="natureBadge(item.nature)">{{ natureLabel(item.nature) }}</span></td>
                        <td class="right num">{{ item.amount | brl }}</td>
                        <td class="tiny muted">{{ item.rule }}</td>
                      </tr>
                    }
                    @if (result.calculation.items.length === 0) {
                      <tr>
                        <td colspan="5" class="center muted">Nenhuma rubrica gerada com os parâmetros atuais.</td>
                      </tr>
                    }
                  </tbody>
                  <tfoot>
                    <tr class="total-row">
                      <td colspan="3">Total de vencimentos</td>
                      <td class="right num">{{ result.calculation.gross | brl }}</td>
                      <td></td>
                    </tr>
                    <tr class="total-row">
                      <td colspan="3">Total de descontos</td>
                      <td class="right num">{{ result.calculation.discounts | brl }}</td>
                      <td></td>
                    </tr>
                    <tr class="total-row">
                      <td colspan="3">Líquido a pagar</td>
                      <td class="right num">{{ result.calculation.net | brl }}</td>
                      <td class="tiny muted">FGTS informativo: {{ result.calculation.fgtsAmount | brl }}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            } @else {
              <p class="hint">Não foi possível gerar a prévia para esta alocação.</p>
            }
          </section>
        </div>

        <div oleriteModalFooter class="row-end">
          <button type="button" class="btn btn-ghost" (click)="openEdit(employee)">
            <olerite-icon name="editar" [size]="14" />
            Editar cadastro
          </button>
          <button type="button" class="btn btn-primary" (click)="detailId.set(null)">Fechar</button>
        </div>
      </olerite-modal>
    }
  `,
})
export class EmployeesScreenComponent implements OnInit {
  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly excel = inject(ExcelService);
  private readonly toast = inject(ToastService);

  readonly search = signal('');
  readonly projectFilter = signal<string>('all');
  readonly detailId = signal<string | null>(null);
  readonly detailCompetency = signal<string>('');
  readonly previewAssignmentId = signal<string | null>(null);
  readonly allocationErrorSignal = signal<string | null>(null);

  form: EmployeeForm | null = null;
  deleteTarget: Employee | null = null;
  allocationForm: AllocationForm = blankAllocation();
  busy = false;

  readonly db = computed(() => this.data.db());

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

  readonly filtered = computed(() => {
    const query = normalize(this.search());
    const projectId = this.projectFilter();
    return this.employees().filter((employee) => {
      if (projectId !== 'all' && !this.hasAssignment(employee.id, projectId)) return false;
      if (query === '') return true;
      return [employee.fullName, employee.registration, employee.cpf ?? ''].some((field) =>
        normalize(field).includes(query),
      );
    });
  });

  readonly competencies = computed(() => {
    const known = this.payroll.knownCompetencies();
    return known.length ? known : [todayCompetency()];
  });

  readonly detailEmployee = computed(() => this.employees().find((employee) => employee.id === this.detailId()) ?? null);

  readonly detailAssignments = computed<Assignment[]>(() => {
    const id = this.detailId();
    if (!id) return [];
    return this.db()
      .assignments.filter((assignment) => assignment.employeeId === id)
      .sort((a, b) => (a.isActive === b.isActive ? b.startsOn.localeCompare(a.startsOn) : a.isActive ? -1 : 1));
  });

  /** Recebimento resolvido por alocação — evidencia a diferença entre projetos. */
  readonly comparison = computed(() =>
    this.detailAssignments().map((assignment) => ({
      assignment,
      projectName: this.projectName(assignment.projectId),
      parameters: this.payroll.parametersFor(assignment, this.detailCompetency() || todayCompetency()),
    })),
  );

  readonly preview = computed<LinePreview | null>(() => {
    const assignmentId = this.previewAssignmentId();
    if (!assignmentId) return null;
    return this.payroll.preview(assignmentId, this.detailCompetency() || todayCompetency());
  });

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
    const first = this.competencies()[0] ?? todayCompetency();
    if (!this.detailCompetency()) this.detailCompetency.set(first);
  }

  // --------------------------------------------------------------- cadastro

  openNew(): void {
    this.form = blankEmployee();
  }

  openEdit(employee: Employee): void {
    this.form = {
      id: employee.id,
      registration: employee.registration,
      fullName: employee.fullName,
      roleTitle: employee.roleTitle ?? '',
      cpf: employee.cpf ?? '',
      admissionDate: employee.admissionDate ?? '',
      terminationDate: employee.terminationDate ?? '',
      email: employee.email ?? '',
      notes: employee.notes ?? '',
    };
  }

  closeForm(): void {
    this.form = null;
  }

  registrationDuplicated(): boolean {
    const form = this.form;
    if (!form || form.registration.trim() === '') return false;
    const registration = form.registration.trim();
    return this.employees().some((employee) => employee.registration === registration && employee.id !== form.id);
  }

  terminationBeforeAdmission(): boolean {
    const form = this.form;
    return !!form && form.admissionDate !== '' && form.terminationDate !== '' && form.terminationDate < form.admissionDate;
  }

  invalidEmail(): boolean {
    const form = this.form;
    if (!form) return false;
    const email = form.email.trim();
    return email !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  }

  canSave(): boolean {
    const form = this.form;
    return (
      !!form &&
      form.fullName.trim() !== '' &&
      form.registration.trim() !== '' &&
      !this.registrationDuplicated() &&
      !this.terminationBeforeAdmission() &&
      !this.invalidEmail()
    );
  }

  async saveEmployee(form: EmployeeForm): Promise<void> {
    if (!this.canSave()) return;
    this.busy = true;
    try {
      const existing = form.id ? this.employees().find((employee) => employee.id === form.id) : undefined;
      const employee: Employee = {
        id: form.id ?? crypto.randomUUID(),
        companyId: existing?.companyId ?? this.data.companyId() ?? '',
        registration: form.registration.trim(),
        fullName: form.fullName.trim(),
        roleTitle: text(form.roleTitle),
        cpf: text(form.cpf),
        admissionDate: form.admissionDate === '' ? null : form.admissionDate,
        terminationDate: form.terminationDate === '' ? null : form.terminationDate,
        email: text(form.email),
        notes: text(form.notes),
      };
      await this.data.save('employees', employee);
      this.toast.success(form.id ? 'Cadastro atualizado.' : 'Funcionário cadastrado.');
      this.form = null;
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao salvar o funcionário.');
    } finally {
      this.busy = false;
    }
  }

  askDelete(employee: Employee): void {
    this.deleteTarget = employee;
  }

  assignmentCount(employeeId: string | null): number {
    if (!employeeId) return 0;
    return this.db().assignments.filter((assignment) => assignment.employeeId === employeeId).length;
  }

  hasPayrollLines(employeeId: string): boolean {
    return this.db().lines.some((line) => line.employeeId === employeeId);
  }

  async confirmDelete(employee: Employee): Promise<void> {
    if (this.hasPayrollLines(employee.id)) return;
    this.busy = true;
    try {
      for (const assignment of this.db().assignments.filter((row) => row.employeeId === employee.id)) {
        await this.data.remove('assignments', assignment.id);
      }
      await this.data.remove('employees', employee.id);
      this.toast.success(`${employee.fullName} removido do cadastro.`);
      this.deleteTarget = null;
      if (this.detailId() === employee.id) this.detailId.set(null);
      await this.data.load();
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao excluir o funcionário.');
    } finally {
      this.busy = false;
    }
  }

  // --------------------------------------------------------------- detalhe

  openDetail(employeeId: string): void {
    this.detailId.set(employeeId);
    const first = this.db().assignments.find((assignment) => assignment.employeeId === employeeId);
    this.previewAssignmentId.set(first?.id ?? null);
    this.allocationForm = blankAllocation();
    this.allocationErrorSignal.set(null);
  }

  pickPreview(value: string): void {
    this.previewAssignmentId.set(value === '' ? null : value);
  }

  previewAssignment(): string {
    return this.previewAssignmentId() ?? '';
  }

  allocationError(): string | null {
    return this.allocationErrorSignal();
  }

  projectName(projectId: string): string {
    return this.db().projects.find((project) => project.id === projectId)?.name ?? 'Projeto removido';
  }

  projectNamesOf(employeeId: string): string[] {
    return this.db()
      .assignments.filter((assignment) => assignment.employeeId === employeeId)
      .map((assignment) => this.projectName(assignment.projectId));
  }

  freeProjects(employeeId: string): Project[] {
    const used = new Set(
      this.db()
        .assignments.filter((assignment) => assignment.employeeId === employeeId && assignment.isActive)
        .map((assignment) => assignment.projectId),
    );
    return this.projects().filter((project) => !used.has(project.id));
  }

  async addAssignment(employee: Employee): Promise<void> {
    const form = this.allocationForm;
    if (!form.projectId) {
      this.allocationErrorSignal.set('Selecione o projeto.');
      return;
    }
    if (form.startsOn === '') {
      this.allocationErrorSignal.set('Informe a data de início da alocação.');
      return;
    }
    if (form.endsOn !== '' && form.endsOn < form.startsOn) {
      this.allocationErrorSignal.set('O término não pode ser anterior ao início.');
      return;
    }

    const assignment: Assignment = {
      id: crypto.randomUUID(),
      projectId: form.projectId,
      employeeId: employee.id,
      startsOn: form.startsOn,
      endsOn: form.endsOn === '' ? null : form.endsOn,
      isActive: true,
      workdayLabel: text(form.workdayLabel),
      jobFunction: text(form.jobFunction) ?? employee.roleTitle ?? null,
    };
    this.busy = true;
    try {
      await this.data.save('assignments', assignment);
      this.toast.success(`Alocado em ${this.projectName(assignment.projectId)}.`);
      this.allocationForm = blankAllocation();
      this.allocationErrorSignal.set(null);
      this.previewAssignmentId.set(assignment.id);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao alocar o funcionário.');
    } finally {
      this.busy = false;
    }
  }

  async removeAssignment(assignment: Assignment): Promise<void> {
    try {
      await this.data.remove('assignments', assignment.id);
      this.toast.success('Alocação removida.');
      if (this.previewAssignmentId() === assignment.id) this.previewAssignmentId.set(null);
      await this.data.load();
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao remover a alocação.');
    }
  }

  // --------------------------------------------------------------- utilidade

  originOf(params: PayrollParameters, key: keyof PayrollParameters): ParameterOrigin {
    return params.origins?.[key] ?? 'manual';
  }

  natureLabel(nature: 'earning' | 'deduction' | 'informative'): string {
    return NATURE_LABELS[nature];
  }

  natureBadge(nature: 'earning' | 'deduction' | 'informative'): string {
    return NATURE_BADGES[nature];
  }

  exportRegistration(): void {
    const rows = this.filtered().map((employee) => ({
      registration: employee.registration,
      fullName: employee.fullName,
      roleTitle: employee.roleTitle ?? '',
      cpf: employee.cpf ?? '',
      admissionDate: employee.admissionDate ?? '',
      terminationDate: employee.terminationDate ?? '',
      email: employee.email ?? '',
      situation: employee.terminationDate ? 'Desligado' : 'Ativo',
      projects: [...new Set(this.projectNamesOf(employee.id))].join(' · '),
      notes: employee.notes ?? '',
    }));
    this.excel.export({
      filename: 'olerite-cadastro-funcionarios.xlsx',
      sheets: [
        {
          name: 'Funcionários',
          columns: REGISTRATION_COLUMNS,
          rows,
          note: `Cadastro de funcionários exportado em ${new Date().toLocaleDateString('pt-BR')} — ${rows.length} registro(s).`,
        },
      ],
    });
    this.toast.success('Planilha do cadastro gerada no navegador.');
  }

  private hasAssignment(employeeId: string, projectId: string): boolean {
    return this.db().assignments.some((assignment) => assignment.employeeId === employeeId && assignment.projectId === projectId);
  }
}
