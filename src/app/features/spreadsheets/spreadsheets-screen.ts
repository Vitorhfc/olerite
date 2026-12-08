import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DataService } from '../../core/data/data.service';
import { PayrollService } from '../../core/data/payroll.service';
import {
  ExcelService,
  normalizeHeader,
  type MappingResult,
  type ParsedSheet,
  type ParsedWorkbook,
  type SheetColumn,
  type SheetSpec,
} from '../../core/spreadsheet/excel.service';
import {
  ORIGIN_LABELS,
  SCOPE_LABELS,
  type Assignment,
  type Employee,
  type ImportJob,
  type OvertimeEntry,
  type ParameterSet,
  type PayrollLine,
  type PayrollParameters,
  type Project,
  type ReceiptTotals,
  type RubricIncidence,
  type RubricTemplate,
  type ScopeLevel,
  type TimeRecord,
} from '../../core/domain/models';
import { monthBounds, todayCompetency } from '../../core/payroll/calendar';
import { formatDuration } from '../../core/payroll/duration';
import { roundMoney } from '../../core/payroll/money';
import {
  EmptyStateComponent,
  HeaderActionsDirective,
  PageHeaderComponent,
  StatCardComponent,
} from '../../shared/components/primitives';
import { IconComponent } from '../../shared/components/icon';
import { ToastService } from '../../shared/notifications/toast.service';
import { BrlPipe, CompetencyPipe } from '../../shared/pipes/format.pipes';

/* ------------------------------------------------------------------ tipos */

type TabKey = 'export' | 'import';
type ExportKey = 'employees' | 'assignments' | 'time' | 'rules' | 'payslips' | 'templates';
type ImportChoice = 'employees' | 'assignments' | 'time' | 'rules' | 'receipts';
type RulesMode = 'parameters' | 'rubrics';
/** A própria coluna do banco: se o enum ganhar valor, o compilador obriga a rotular. */
type ImportKind = ImportJob['kind'];
type Tone = 'success' | 'info' | 'warning' | 'danger';

interface ParsedEmployee {
  type: 'employees';
  row: number;
  registration: string;
  fullName: string | null;
  roleTitle: string | null;
  cpf: string | null;
  admissionDate: string | null;
  terminationDate: string | null;
  email: string | null;
  situation: string | null;
  projects: string | null;
  notes: string | null;
}

interface ParsedAssignment {
  type: 'assignments';
  row: number;
  registration: string;
  employeeName: string | null;
  projectName: string | null;
  projectCode: string | null;
  jobFunction: string | null;
  workdayLabel: string | null;
  startsOn: string | null;
  endsOn: string | null;
  active: boolean | null;
}

interface ParsedTime {
  type: 'time';
  row: number;
  registration: string;
  competency: string | null;
  projectName: string | null;
  employeeName: string | null;
  normalMinutes: number | null;
  lateMinutes: number | null;
  absenceMinutes: number | null;
  absenceDays: number | null;
  grantedMinutes: number | null;
  sickMinutes: number | null;
  workedDays: number | null;
  overtimeTotal: number | null;
  overtimeDetail: string | null;
  source: TimeRecord['source'] | null;
  note: string | null;
}

interface ParsedRubric {
  type: 'rubrics';
  row: number;
  code: string;
  description: string | null;
  nature: string | null;
  calcType: string | null;
  amount: number | null;
  percent: number | null;
  inss: boolean | null;
  irrf: boolean | null;
  fgts: boolean | null;
  orderIndex: number | null;
  active: boolean | null;
  scope: string | null;
  target: string | null;
}

interface ParsedParameter {
  type: 'parameters';
  row: number;
  name: string;
  scope: string | null;
  target: string | null;
  from: string | null;
  to: string | null;
  priority: number | null;
  values: Record<string, unknown>;
}

interface ParsedReceipt {
  type: 'receipts';
  row: number;
  registration: string;
  competency: string | null;
  employeeName: string | null;
  gross: number | null;
  discounts: number | null;
  net: number | null;
  inss: number | null;
  irrf: number | null;
  irrfBase: number | null;
  inssBase: number | null;
  fgts: number | null;
}

type ParsedRow = ParsedEmployee | ParsedAssignment | ParsedTime | ParsedRubric | ParsedParameter | ParsedReceipt;

interface Mapping {
  kind: ImportKind;
  sheet: ParsedSheet;
  columns: SheetColumn[];
  headerRow: number;
  result: MappingResult<ParsedRow>;
  chips: { label: string; key: string; alias: boolean }[];
  present: Set<string>;
  informational: string[];
}

interface PreviewRow {
  key: number;
  cells: string[];
  status: string;
  tone: Tone;
}

interface ApplyReport {
  table: string;
  created: number;
  updated: number;
  issues: string[];
  errors: string[];
  rowCount: number;
}

interface ParamField {
  key: keyof PayrollParameters;
  label: string;
  kind: 'money' | 'number' | 'text';
  choices?: readonly string[];
}

/* -------------------------------------------------------------- colunas */

/** Rótulos idênticos aos da tela de Funcionários: é o que mantém o round-trip consistente. */
const EMPLOYEE_COLUMNS: SheetColumn[] = [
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

const ASSIGNMENT_COLUMNS: SheetColumn[] = [
  { key: 'registration', label: 'Matrícula', width: 12 },
  { key: 'employeeName', label: 'Nome', width: 30 },
  { key: 'projectName', label: 'Projeto', width: 26 },
  { key: 'projectCode', label: 'Código do projeto', width: 16 },
  { key: 'jobFunction', label: 'Função', width: 24 },
  { key: 'workdayLabel', label: 'Jornada', width: 16 },
  { key: 'startsOn', label: 'Início', width: 12 },
  { key: 'endsOn', label: 'Término', width: 12 },
  { key: 'active', label: 'Ativo (sim/não)', kind: 'boolean', width: 14 },
];

const TIME_COLUMNS: SheetColumn[] = [
  { key: 'registration', label: 'Matrícula', width: 12 },
  { key: 'employeeName', label: 'Nome', width: 30 },
  { key: 'projectName', label: 'Projeto', width: 26 },
  { key: 'competency', label: 'Competência', width: 12 },
  { key: 'normalMinutes', label: 'Horas normais (HH:MM)', kind: 'duration', width: 18 },
  { key: 'lateMinutes', label: 'Atrasos (HH:MM)', kind: 'duration', width: 15 },
  { key: 'absenceMinutes', label: 'Faltas (HH:MM)', kind: 'duration', width: 15 },
  { key: 'absenceDays', label: 'Dias de falta', kind: 'number', width: 12 },
  { key: 'grantedMinutes', label: 'Abonadas (HH:MM)', kind: 'duration', width: 15 },
  { key: 'sickMinutes', label: 'Atestado (HH:MM)', kind: 'duration', width: 15 },
  { key: 'workedDays', label: 'Dias trabalhados', kind: 'number', width: 14 },
  { key: 'overtimeTotal', label: 'HE total (HH:MM)', kind: 'duration', width: 15 },
  { key: 'overtimeDetail', label: 'Detalhe das HEs', width: 34 },
  { key: 'source', label: 'Origem', width: 18 },
  { key: 'note', label: 'Observações', width: 40 },
];

const PARAMETER_FIELDS: ParamField[] = [
  { key: 'monthlySalary', label: 'Salário-base', kind: 'money' },
  { key: 'proportionalityDivisor', label: 'Divisor de proporcionalidade', kind: 'number' },
  { key: 'payableDays', label: 'Dias pagáveis', kind: 'number' },
  { key: 'hourDivisor', label: 'Divisor de horas', kind: 'number' },
  { key: 'hourlyRateBasis', label: 'Base do valor-hora', kind: 'text', choices: ['monthly', 'paid'] },
  { key: 'lateMultiplier', label: 'Multiplicador de atraso', kind: 'number' },
  { key: 'dsrFactor', label: 'Fator de DSR', kind: 'number' },
  { key: 'dsrMode', label: 'Modo de DSR', kind: 'text', choices: ['manual', 'calendar'] },
  { key: 'vtPercent', label: 'Percentual de VT', kind: 'number' },
  { key: 'vtRounding', label: 'Arredondamento do VT', kind: 'text', choices: ['truncate', 'round'] },
  { key: 'vrAmount', label: 'Vale-refeição', kind: 'money' },
  { key: 'vrReimbursement', label: 'Reembolso de VR', kind: 'money' },
  { key: 'bonusAmount', label: 'Bônus', kind: 'money' },
  { key: 'inssRounding', label: 'Arredondamento do INSS', kind: 'text', choices: ['truncate', 'round'] },
  { key: 'fgtsPercent', label: 'Percentual de FGTS', kind: 'number' },
  { key: 'fgtsRounding', label: 'Arredondamento do FGTS', kind: 'text', choices: ['truncate', 'round'] },
  { key: 'irrfBase', label: 'Base de IRRF', kind: 'money' },
  { key: 'irrfAmount', label: 'IRRF', kind: 'money' },
  { key: 'advanceAmount', label: 'Adiantamento', kind: 'money' },
];

/** Colunas de lista: saem na exportação para leitura, mas não são gravadas na importação. */
const PARAMETER_INFO_COLUMNS: SheetColumn[] = [
  { key: 'inssBrackets', label: 'Faixas de INSS (informativo)', width: 40 },
  { key: 'otherEarnings', label: 'Outros vencimentos (informativo)', width: 32 },
  { key: 'otherDeductions', label: 'Outros descontos (informativo)', width: 32 },
  { key: 'origins', label: 'Origens dos valores', width: 46 },
];

const PARAMETER_COLUMNS: SheetColumn[] = [
  { key: 'name', label: 'Conjunto', width: 34 },
  { key: 'scope', label: 'Escopo', width: 16 },
  { key: 'target', label: 'Alvo', width: 30 },
  { key: 'from', label: 'Vigência de', width: 13 },
  { key: 'to', label: 'Vigência até', width: 13 },
  { key: 'priority', label: 'Prioridade', kind: 'number', width: 11 },
  ...PARAMETER_FIELDS.map((field) => ({ key: `f:${field.key}`, label: field.label, kind: field.kind, width: 18 })),
  ...PARAMETER_INFO_COLUMNS,
  { key: 'notes', label: 'Observações', width: 46 },
];

const RUBRIC_COLUMNS: SheetColumn[] = [
  { key: 'code', label: 'Código da rubrica', width: 16 },
  { key: 'description', label: 'Descrição', width: 32 },
  { key: 'nature', label: 'Natureza', width: 14 },
  { key: 'calcType', label: 'Tipo de cálculo', width: 18 },
  { key: 'amount', label: 'Valor fixo', kind: 'money', width: 14 },
  { key: 'percent', label: 'Percentual', kind: 'number', width: 12 },
  { key: 'inss', label: 'Incidência INSS (sim/não)', kind: 'boolean', width: 20 },
  { key: 'irrf', label: 'Incidência IRRF (sim/não)', kind: 'boolean', width: 20 },
  { key: 'fgts', label: 'Incidência FGTS (sim/não)', kind: 'boolean', width: 20 },
  { key: 'orderIndex', label: 'Ordem', kind: 'number', width: 10 },
  { key: 'active', label: 'Ativa (sim/não)', kind: 'boolean', width: 14 },
  { key: 'scope', label: 'Escopo', width: 14 },
  { key: 'target', label: 'Alvo', width: 26 },
];

const RECEIPT_FIXED_COLUMNS: SheetColumn[] = [
  { key: 'registration', label: 'Matrícula', width: 12 },
  { key: 'employeeName', label: 'Nome', width: 30 },
  { key: 'roleTitle', label: 'Cargo', width: 24 },
  { key: 'competency', label: 'Competência', width: 12 },
];

const RECEIPT_TOTAL_COLUMNS: SheetColumn[] = [
  { key: 'gross', label: 'Total de vencimentos', kind: 'money', width: 18 },
  { key: 'discounts', label: 'Total de descontos', kind: 'money', width: 18 },
  { key: 'net', label: 'Líquido', kind: 'money', width: 16 },
  { key: 'inssBase', label: 'Base INSS', kind: 'money', width: 14 },
  { key: 'irrfBase', label: 'Base IRRF', kind: 'money', width: 14 },
  { key: 'fgts', label: 'FGTS', kind: 'money', width: 14 },
  { key: 'inss', label: 'INSS (desconto)', kind: 'money', width: 15 },
  { key: 'irrf', label: 'IRRF (desconto)', kind: 'money', width: 15 },
];

/** Rótulos alternativos aceitos na importação (cabeçalhos que a equipe já usa em outras telas). */
const ALIASES: Partial<Record<ImportKind, Record<string, string[]>>> = {
  time: {
    overtimeTotal: ['Total de HE (HH:MM)', 'Total de HE (min)'],
    overtimeDetail: ['HE por evento'],
    lateMinutes: ['Atrasos (min)'],
    source: ['Origem do apontamento'],
    normalMinutes: ['Horas trabalhadas (HH:MM)'],
  },
  employees: { fullName: ['Nome'] },
  assignments: { projectName: ['Projeto'], registration: ['Matricula'] },
  receipts: { employeeName: ['Funcionário'] },
};

const ALIAS_LIMIT = 5;

const REQUIRED: Record<ImportKind, string[]> = {
  employees: ['registration'],
  assignments: ['registration', 'projectName'],
  time: ['registration'],
  parameters: ['name', 'scope'],
  rubrics: ['code', 'description'],
  receipts: ['registration'],
};

const INFORMATIONAL: Record<ImportKind, string[]> = {
  employees: ['situation', 'projects'],
  assignments: [],
  time: ['overtimeTotal'],
  parameters: ['inssBrackets', 'otherEarnings', 'otherDeductions', 'origins'],
  rubrics: [],
  receipts: ['roleTitle', 'inssBase', 'irrfBase'],
};

const SHEET_KEYWORDS: Record<ImportKind, string[]> = {
  employees: ['funcionarios', 'cadastro', 'pessoas'],
  assignments: ['alocacoes', 'vinculos', 'lotacao'],
  time: ['ponto', 'espelho', 'horas'],
  parameters: ['regras', 'parametros'],
  rubrics: ['rubricas', 'eventos'],
  receipts: ['holerites', 'recibos', 'folha', 'pagamento'],
};

const KIND_LABELS: Record<ImportKind, string> = {
  employees: 'Funcionários',
  assignments: 'Alocações',
  time: 'Ponto',
  parameters: 'Regras e parâmetros',
  rubrics: 'Rubricas',
  receipts: 'Recibos (holerites)',
};

const CHOICES: { value: ImportChoice; label: string }[] = [
  { value: 'employees', label: 'Funcionários' },
  { value: 'assignments', label: 'Alocações' },
  { value: 'time', label: 'Ponto' },
  { value: 'rules', label: 'Regras / rubricas' },
  { value: 'receipts', label: 'Recibos (holerites)' },
];

const EXPORT_OPTIONS: { key: ExportKey; label: string; hint: string }[] = [
  { key: 'employees', label: 'Funcionários', hint: 'Cadastro completo com situação e projetos.' },
  { key: 'assignments', label: 'Alocações', hint: 'Quem está em qual projeto, função e jornada.' },
  { key: 'time', label: 'Ponto', hint: 'Espelho apurado da competência escolhida.' },
  { key: 'rules', label: 'Regras e parâmetros', hint: 'Valores do cálculo por escopo, com origem declarada.' },
  { key: 'payslips', label: 'Holerites', hint: 'Uma linha por funcionário, com todas as rubricas da folha.' },
  { key: 'templates', label: 'Modelo de importação', hint: 'Abas vazias com o cabeçalho que o sistema lê.' },
];

const RULE_NOTE =
  'Referência de cálculo do Olerite — não é regra oficial da empresa. Valores reproduzidos dos valores de referência; edite em /regras.';

const TIME_SOURCE_LABELS: Record<TimeRecord['source'], string> = {
  manual: 'Digitado no sistema',
  imported: 'Planilha importada',
  ponto_eletronico: 'Espelho de ponto',
};

const NATURE_LABELS: Record<RubricTemplate['nature'], string> = {
  earning: 'Vencimento',
  deduction: 'Desconto',
  informative: 'Informativo',
};

const CALC_LABELS: Record<RubricTemplate['calcType'], string> = {
  fixed: 'Valor fixo',
  percent_salary: '% do salário',
  percent_base: '% da base',
  minutes_x_rate: 'Minutos × valor-hora',
  imported: 'Importado',
};

const JOB_STATUS_BADGES: Record<ImportJob['status'], string> = {
  preview: 'badge badge-neutral badge-dot',
  applied: 'badge badge-success badge-dot',
  failed: 'badge badge-danger badge-dot',
};

const JOB_STATUS_LABELS: Record<ImportJob['status'], string> = {
  preview: 'Prévia',
  applied: 'Aplicada',
  failed: 'Falhou',
};

/* --------------------------------------------------------------- helpers */

/** Mesma normalização que casa o cabeçalho: "Situação" e "Situacao" são a mesma coisa aqui e lá. */
const normalize = normalizeHeader;

function digits(value: string): string {
  return value.replace(/\D/g, '');
}

function blank(value: unknown): boolean {
  return value === null || value === undefined || String(value).trim() === '';
}

function text(value: unknown): string | null {
  if (blank(value)) return null;
  return String(value).trim();
}

function money(value: unknown, field: string): number | null {
  if (blank(value)) return null;
  const parsed = ExcelService.toNumber(value);
  if (parsed === null) throw new Error(`${field} não é um número: "${String(value)}"`);
  return roundMoney(parsed, 'round');
}

function integer(value: unknown, field: string): number | null {
  if (blank(value)) return null;
  const parsed = ExcelService.toNumber(value);
  if (parsed === null) throw new Error(`${field} não é um número: "${String(value)}"`);
  return Math.round(parsed);
}

function toIso(value: unknown, field: string): string | null {
  if (blank(value)) return null;
  const iso = ExcelService.toIsoDate(value);
  if (!iso) throw new Error(`${field} com data inválida: "${String(value)}"`);
  return iso;
}

/** 'sim'/'não'/'x'/'' → boolean | null. Anything else is an explicit error, never a silent false. */
function yesNo(value: unknown, field: string): boolean | null {
  if (blank(value)) return null;
  const raw = normalize(String(value));
  if (['sim', 's', 'x', 'true', '1', 'ativo', 'ativa', 'yes'].includes(raw)) return true;
  if (['nao', 'n', 'false', '0', 'inativo', 'no', '-'].includes(raw)) return false;
  throw new Error(`${field} precisa ser "sim" ou "não" (vinha "${String(value)}")`);
}

/** Competência aceitando 2026-10, 10/2026, 10-2026 e célula de data do Excel. */
function toCompetency(value: unknown): string | null {
  if (blank(value)) return null;
  if (value instanceof Date) return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}`;
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}\/\d{2}$/.test(raw)) return raw.replace('/', '-');
  const br = raw.match(/^(\d{1,2})[/-](\d{4})$/);
  if (br) return `${br[2]}-${br[1].padStart(2, '0')}`;
  const month = raw.match(/^(\d{1,2})\/(\d{4})$/);
  if (month) return `${month[2]}-${month[1].padStart(2, '0')}`;
  const iso = ExcelService.toIsoDate(raw);
  if (iso) return iso.slice(0, 7);
  throw new Error(`competência não reconhecida: "${raw}" (use AAAA-MM ou MM/AAAA)`);
}

function scopeOf(value: unknown): ScopeLevel | null {
  const raw = normalize(String(value ?? ''));
  if (raw === '') return null;
  if (raw.startsWith('empresa')) return 'company';
  if (raw.includes('projeto') && raw.includes('funcion')) return 'assignment';
  if (raw.startsWith('project')) return 'project';
  if (raw.startsWith('assignment')) return 'assignment';
  if (raw.startsWith('employee')) return 'employee';
  if (raw.startsWith('funcion')) return 'employee';
  return null;
}

function stamp(value: string): string {
  const [date, time] = (value ?? '').split('T');
  const readable = date ? date.split('-').reverse().join('/') : '—';
  return time ? `${readable} às ${time.slice(0, 5)}` : readable;
}

function withAliases(kind: ImportKind, columns: SheetColumn[]): SheetColumn[] {
  const aliases = ALIASES[kind];
  if (!aliases) return columns;
  const out = [...columns];
  for (const [key, labels] of Object.entries(aliases)) {
    labels.forEach((label, index) => out.push({ key: `${key}$${index}`, label, width: 18 }));
  }
  return out;
}

function baseKey(key: string): string {
  return key.split('$')[0];
}

function overtimeText(entries: OvertimeEntry[]): string {
  return entries.map((entry) => `${entry.label}: ${formatDuration(entry.minutes)} (x${entry.multiplier})`).join('; ');
}

/** Reconhece "HE 100%: 13:41 (x2)"; texto sem nenhum evento válido é erro, não valor ignorado. */
function parseOvertimeDetail(raw: string, row: number): OvertimeEntry[] {
  const events: OvertimeEntry[] = [];
  const pattern = /([^;]+?)\s*:\s*(\d{1,3}:\d{2})\s*\(\s*[xX×]\s*([\d.,]+)\s*\)/g;
  let match = pattern.exec(raw);
  while (match) {
    const minutes = ExcelService.toMinutes(match[2]);
    const multiplier = ExcelService.toNumber(match[3]);
    if (minutes === null || multiplier === null) {
      throw new Error(`linha ${row}: detalhe de hora extra ilegível em "${match[0]}"`);
    }
    events.push({
      id: crypto.randomUUID(),
      kind: 'normal',
      label: match[1].trim(),
      minutes,
      multiplier,
      appliesDsr: true,
    });
    match = pattern.exec(raw);
  }
  if (!events.length) {
    throw new Error(`linha ${row}: coluna "Detalhe das HEs" preenchida mas sem formato reconhecido ("Nome: HH:MM (x2)")`);
  }
  return events;
}

function incidenceOf(key: 'inss' | 'irrf' | 'fgts', row: ParsedRubric, current?: RubricIncidence): boolean {
  const value = row[key];
  if (value !== null) return value;
  return current?.[key] ?? true;
}

function paramChoice(field: ParamField, value: unknown, row: number): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const choices = field.choices ?? [];
  const hit = choices.find((choice) => normalize(choice) === normalize(raw));
  if (!hit) {
    throw new Error(`linha ${row}: "${field.label}" aceita ${choices.join(' / ')} (vinha "${raw}")`);
  }
  return hit;
}

/* ------------------------------------------------------------- componente */

/**
 * Planilhas — ida e volta com o Excel que a empresa já usa.
 * Exporta uma pasta de trabalho com as abas do cálculo e relê exatamente esses cabeçalhos,
 * sempre em três passos: prévia → confirmação → gravação (upsert, nunca exclusão em massa).
 */
@Component({
  selector: 'olerite-spreadsheets-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    RouterLink,
    PageHeaderComponent,
    HeaderActionsDirective,
    StatCardComponent,
    EmptyStateComponent,
    IconComponent,
    BrlPipe,
    CompetencyPipe,
  ],
  styles: [
    `
      .sheet-card {
        display: flex;
        flex-direction: column;
        gap: 8px;
        height: 100%;
        cursor: pointer;
      }
      .sheet-card[data-on='true'] {
        border-color: var(--brand-400);
        background: linear-gradient(160deg, var(--brand-50), var(--panel) 70%);
      }
      .sheet-count {
        font-size: 0.74rem;
        color: var(--muted);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        font-weight: 620;
      }
      .dropzone {
        display: flex;
        align-items: center;
        gap: 14px;
        flex-wrap: wrap;
        padding: 14px 16px;
        border: 1px dashed var(--line-strong);
        border-radius: var(--radius);
        background: var(--panel-alt);
      }
      .map-chip {
        cursor: default;
      }
      .map-chip .arrow {
        color: var(--muted);
      }
      .map-chip .field-key {
        font-family: var(--mono);
        font-size: 0.72rem;
      }
      .scroll-x {
        overflow-x: auto;
      }
      .step-title {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .step-index {
        width: 24px;
        height: 24px;
        flex: none;
        border-radius: 50%;
        display: grid;
        place-items: center;
        background: var(--brand-100);
        color: var(--brand-800);
        font-size: 0.78rem;
        font-weight: 660;
      }
      .err-list {
        margin: 0;
        padding-left: 18px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 0.82rem;
        color: var(--danger);
      }
      .warn-list {
        margin: 0;
        padding-left: 18px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 0.82rem;
      }
    `,
  ],
  template: `
    <olerite-page-header
      title="Planilhas"
      icon="planilhas"
      eyebrow="Excel de ida e volta"
      description="A empresa hoje trabalha em planilhas encadeadas. Aqui você baixa a pasta de trabalho do cálculo e relê a mesma planilha de volta — o sistema reconhece o cabeçalho que o time já usa."
    >
      <div class="tabs" oleriteHeaderActions>
        <button type="button" class="tab" [attr.aria-selected]="tab() === 'export'" (click)="tab.set('export')">
          <olerite-icon name="baixar" [size]="14" />
          Exportar
        </button>
        <button type="button" class="tab" [attr.aria-selected]="tab() === 'import'" (click)="tab.set('import')">
          <olerite-icon name="enviar" [size]="14" />
          Importar
        </button>
      </div>
    </olerite-page-header>

    @if (data.mode() === 'demo') {
      <div class="banner banner-info">
        <olerite-icon name="conexao" [size]="16" />
        <span>
          Modo demonstração: os dados vivem em memória e somam ao recarregar a página. Conectar o Supabase na tela de
          <a routerLink="/conexao">Conexão</a> torna a importação persistente — os botões abaixo já funcionam nos dois modos.
        </span>
      </div>
    }

    @switch (tab()) {
      @case ('export') {
        <section class="card">
          <div class="form-grid">
            <label class="field">
              <span class="field-label">Competência das abas</span>
              <select class="select" [ngModel]="exportCompetency()" (ngModelChange)="exportCompetency.set($event)">
                @for (option of competencies(); track option) {
                  <option [value]="option">{{ option | competency }}</option>
                }
              </select>
            </label>
            <label class="field">
              <span class="field-label">Projeto (holerites e ponto)</span>
              <select class="select" [ngModel]="exportProjectId()" (ngModelChange)="exportProjectId.set($event)">
                <option value="">Todos os projetos</option>
                @for (project of projects(); track project.id) {
                  <option [value]="project.id">{{ project.name }}</option>
                }
              </select>
            </label>
            <div class="field">
              <span class="field-label">Nome do arquivo</span>
              <input class="input mono" type="text" [value]="filename()" readonly />
              <span class="hint">Gerado pela competência e pela data de hoje.</span>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="row-between" style="margin-bottom: 14px">
            <h2>O que vai na pasta de trabalho</h2>
            <div class="row-end">
              <button type="button" class="btn btn-ghost btn-sm" (click)="selectAllExports()">Marcar tudo</button>
              <button type="button" class="btn btn-ghost btn-sm" (click)="clearExports()">Desmarcar tudo</button>
            </div>
          </div>
          <div class="grid grid-3">
            @for (option of exportOptions; track option.key) {
              <label class="card card--flat sheet-card" [attr.data-on]="isSelected(option.key)">
                <span class="checkbox">
                  <input type="checkbox" [checked]="isSelected(option.key)" (change)="toggleExport(option.key)" />
                  <strong class="small">{{ option.label }}</strong>
                </span>
                <span class="hint">{{ option.hint }}</span>
                <span class="sheet-count">{{ sheetRows(option.key) }} linha(s) nesta competência</span>
              </label>
            }
          </div>
          <div class="banner banner-warning" style="margin-top: 14px">
            <olerite-icon name="alerta" [size]="16" />
            <span>
              Toda aba sai com uma linha de observação acima do cabeçalho: os números são referência do cálculo do Olerite,
              não regra oficial da empresa. Regras sem comprovação documental continuam marcadas com a origem.
            </span>
          </div>
          <div class="card-footer row-between" style="margin: 18px -20px -18px">
            <span class="hint">
              @if (selectedExports().length === 0) {
                Nenhuma aba marcada.
              } @else {
                {{ sheetsToExport().length }} aba(s) · gerada no navegador, sem enviar dados para fora.
              }
            </span>
            <button type="button" class="btn btn-primary" [disabled]="selectedExports().length === 0" (click)="runExport()">
              <olerite-icon name="baixar" [size]="15" />
              Baixar .xlsx
            </button>
          </div>
        </section>

        <section class="card card--pad0">
          <header class="card-header">
            <h3>Abas desta competência ({{ exportCompetency() | competency }})</h3>
            <span class="hint">Prévia do que será gravado em cada aba</span>
          </header>
          <div class="table-wrap">
            <table class="table table-compact">
              <thead>
                <tr>
                  <th>Aba</th>
                  <th class="right">Linhas</th>
                  <th>Colunas</th>
                </tr>
              </thead>
              <tbody>
                @for (sheet of allSheets(); track sheet.name) {
                  <tr>
                    <td class="strong">{{ sheet.name }}</td>
                    <td class="right num">{{ sheet.rows.length }}</td>
                    <td class="tiny muted">{{ sheet.columns.length }} colunas · {{ sheet.columns[0]?.label }}…</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </section>
      }

      @case ('import') {
        <section class="card">
          <div class="step-title" style="margin-bottom: 14px">
            <span class="step-index">1</span>
            <h2>O que você vai importar</h2>
          </div>
          <div class="form-grid">
            <label class="field">
              <span class="field-label">Arquivo (.xlsx, .xls, .csv)</span>
              <input class="input" type="file" accept=".xlsx,.xls,.csv" (change)="readFile($event)" />
              @if (parsing()) {
                <span class="row"><span class="spinner"></span><span class="hint">Lendo o arquivo…</span></span>
              }
            </label>
            <label class="field">
              <span class="field-label">Tipo de importação</span>
              <select class="select" [ngModel]="choice()" (ngModelChange)="pickChoice($event)">
                @for (option of choices; track option.value) {
                  <option [value]="option.value">{{ option.label }}</option>
                }
              </select>
            </label>
            @if (choice() === 'rules') {
              <label class="field">
                <span class="field-label">Aba de regras contém</span>
                <select class="select" [ngModel]="rulesMode()" (ngModelChange)="pickRulesMode($event)">
                  <option value="parameters">Conjuntos de parâmetros (regras de cálculo)</option>
                  <option value="rubrics">Rubricas / eventos de folha</option>
                </select>
              </label>
            }
            <label class="field">
              <span class="field-label">Competência de destino</span>
              <input class="input" type="month" [ngModel]="targetCompetency()" (ngModelChange)="pickCompetency($event)" />
              <span class="hint">Ponto e recibos só são gravados nesta competência.</span>
            </label>
          </div>
        </section>

        @if (parsed(); as book) {
          <section class="card">
            <div class="step-title" style="margin-bottom: 14px">
              <span class="step-index">2</span>
              <h2>Qual aba e qual linha de cabeçalho</h2>
            </div>
            <div class="dropzone">
              <olerite-icon name="document" [size]="18" />
              <span class="small strong truncate">{{ book.filename }}</span>
              <span class="hint">{{ book.sheets.length }} aba(s) encontrada(s)</span>
              <button type="button" class="btn btn-ghost btn-sm" (click)="cancelImport()">Descartar arquivo</button>
            </div>

            <div class="form-grid" style="margin-top: 14px">
              <label class="field">
                <span class="field-label">Aba</span>
                <select class="select" [ngModel]="sheetName()" (ngModelChange)="pickSheet($event)">
                  @for (sheet of book.sheets; track sheet.name) {
                    <option [value]="sheet.name">{{ sheet.name }} ({{ sheet.rows.length }} linhas)</option>
                  }
                </select>
              </label>
              <label class="field">
                <span class="field-label">Linha do cabeçalho (1 = automática)</span>
                <input
                  class="input"
                  type="number"
                  min="1"
                  [max]="headerMax()"
                  [ngModel]="headerOverride()"
                  (ngModelChange)="pickHeaderRow($event)"
                />
                <span class="hint">
                  Automática: linha {{ autoHeader() + 1 }} · detectada por {{ headerHits() }} rótulo(s) reconhecido(s).
                </span>
              </label>
            </div>

            <div class="row wrap" style="margin-top: 10px">
              @for (candidate of headerCandidates(); track candidate.index) {
                <button
                  type="button"
                  class="chip"
                  [attr.aria-pressed]="headerRow() === candidate.index"
                  (click)="pickHeaderRow(candidate.index + 1)"
                >
                  Linha {{ candidate.index + 1 }} · {{ candidate.hits }} coluna(s)
                </button>
              }
            </div>
          </section>
        }

        @if (mapping(); as m) {
          <section class="card card--pad0">
            <header class="card-header">
              <div class="step-title">
                <span class="step-index">3</span>
                <h2>Prévia antes de gravar</h2>
              </div>
              <span class="badge badge-info">{{ kindLabel(m.kind) }}</span>
            </header>

            <div class="card-body">
              <div class="grid grid-4" style="margin-bottom: 14px">
                <olerite-stat label="Linhas lidas" [value]="str(m.result.records.length + m.result.errors.length)" hint="Não vazias abaixo do cabeçalho" />
                <olerite-stat label="Prontas para gravar" [value]="str(m.result.records.length)" hint="Parseadas sem erro" tone="success" />
                <olerite-stat label="Com erro" [value]="str(m.result.errors.length)" hint="Não serão gravadas" [tone]="m.result.errors.length ? 'warning' : 'neutral'" />
                <olerite-stat label="Colunas reconhecidas" [value]="str(m.chips.length)" hint="Do cabeçalho da planilha" tone="info" />
              </div>

              @if (m.chips.length) {
                <h4 style="margin-bottom: 8px">Correspondência de colunas</h4>
                <div class="row wrap" style="margin-bottom: 14px">
                  @for (chip of m.chips; track chip.key + chip.label) {
                    <span class="chip map-chip">
                      {{ chip.label }}
                      <span class="arrow">→</span>
                      <span class="field-key">{{ chip.alias ? '≈ ' : '' }}{{ chip.key }}</span>
                    </span>
                  }
                </div>
              }

              @if (m.result.missing.length) {
                <div class="banner banner-danger">
                  <olerite-icon name="alerta" [size]="16" />
                  <span>
                    Faltam colunas obrigatórias para este tipo de importação:
                    <strong>{{ m.result.missing.join(', ') }}</strong>. A gravação fica bloqueada até o cabeçalho estar completo.
                  </span>
                </div>
              }

              @if (m.result.unmatched.length) {
                <div class="banner banner-warning" style="margin-top: 12px">
                  <olerite-icon name="alerta" [size]="16" />
                  <div>
                    <strong>Colunas da planilha que o sistema ainda não conhece:</strong>
                    <ul class="warn-list">
                      @for (label of m.result.unmatched; track label) {
                        <li>{{ label }}</li>
                      }
                    </ul>
                    <span class="hint">Nada do que está nelas será gravado. Renomeie o cabeçalho ou ajuste na tela certa.</span>
                  </div>
                </div>
              }

              @if (m.informational.length) {
                <div class="banner banner-info" style="margin-top: 12px">
                  <olerite-icon name="document" [size]="16" />
                  <span>
                    Colunas somente leitura nesta importação: {{ m.informational.join(', ') }}. Saem na exportação para
                    conferência, mas o valor de verdade é editado na tela de destino.
                  </span>
                </div>
              }

              @if (m.result.errors.length) {
                <div class="banner banner-danger" style="margin-top: 12px">
                  <olerite-icon name="alerta" [size]="16" />
                  <div>
                    <strong>{{ m.result.errors.length }} linha(s) com valor que não pôde ser lido</strong> — nada foi
                    convertido para zero no lugar:
                    <ul class="err-list">
                      @for (error of m.result.errors; track error.row + error.message) {
                        <li>Linha {{ error.row }}: {{ error.message }}</li>
                      }
                    </ul>
                  </div>
                </div>
              }

              @if (deltas().length) {
                <div style="margin-top: 14px">
                  <h4>Planilha × sistema (recibo importado contra o cálculo)</h4>
                  <div class="table-wrap scroll-x">
                    <table class="table table-compact">
                      <thead>
                        <tr>
                          <th>Linha</th>
                          <th>Matrícula</th>
                          <th>Campo</th>
                          <th class="right">Recibo (planilha)</th>
                          <th class="right">Sistema</th>
                          <th class="right">Diferença</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (delta of deltas(); track delta.key) {
                          <tr>
                            <td class="num">{{ delta.row }}</td>
                            <td class="num">{{ delta.registration }}</td>
                            <td>{{ delta.label }}</td>
                            <td class="right num">{{ delta.expected | brl }}</td>
                            <td class="right num">{{ delta.calculated | brl }}</td>
                            <td class="right num">
                              <span [class]="'badge badge-' + (delta.delta === 0 ? 'success' : delta.affectsBase ? 'danger' : 'warning')">
                                {{ delta.delta === 0 ? 'igual' : (delta.delta | brl) }}
                              </span>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                  <p class="hint">
                    A importação de recibos não sobrescreve a folha calculada: ela guarda os valores do recibo na linha e
                    devolve a divergência para conferência humana.
                  </p>
                </div>
              }

              <div class="table-wrap scroll-x" style="margin-top: 14px">
                <table class="table table-compact">
                  <thead>
                    <tr>
                      <th>Linha</th>
                      @for (column of m.columns; track column.key) {
                        <th>{{ column.label }}</th>
                      }
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (row of visibleRows(); track row.key) {
                      <tr>
                        <td class="num">{{ row.key }}</td>
                        @for (cell of row.cells; track $index) {
                          <td class="small">{{ cell }}</td>
                        }
                        <td>
                          <span [class]="'badge badge-' + row.tone">{{ row.status }}</span>
                        </td>
                      </tr>
                    }
                    @if (visibleRows().length === 0) {
                      <tr>
                        <td [attr.colspan]="m.columns.length + 2" class="center muted">
                          Nenhuma linha reconhecida abaixo do cabeçalho escolhido.
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              @if (previewRows().length > 30) {
                <p class="hint">Mostrando as 30 primeiras de {{ previewRows().length }} linha(s) válidas.</p>
              }

              @if (issues().length) {
                <div class="banner banner-warning" style="margin-top: 12px">
                  <olerite-icon name="alerta" [size]="16" />
                  <div>
                    <strong>Atenção antes de aplicar</strong>
                    <ul class="warn-list">
                      @for (issue of issues(); track issue) {
                        <li>{{ issue }}</li>
                      }
                    </ul>
                  </div>
                </div>
              }

              @if (applyBlockReason(); as reason) {
                <div class="banner banner-danger" style="margin-top: 12px">
                  <olerite-icon name="alerta" [size]="16" />
                  <span>{{ reason }}</span>
                </div>
              }

              @if (lastApply(); as report) {
                <div class="banner banner-success" style="margin-top: 12px">
                  <olerite-icon name="check" [size]="16" />
                  <span>
                    Última aplicação em {{ report.table }}: {{ report.updated }} atualizada(s), {{ report.created }} nova(s),
                    {{ report.errors.length }} rejeitada(s). O histórico completo fica no card abaixo.
                  </span>
                </div>
              }
            </div>

            <div class="card-footer row-between">
              <span class="hint">
                Escrita em {{ tableLabel() }} por igualdade de {{ matchLabel() }}. Linhas que a planilha não cita continuam
                intactas — a importação nunca apaga registros.
              </span>
              <div class="row-end">
                <button type="button" class="btn btn-ghost" (click)="cancelImport()">Cancelar</button>
                <button type="button" class="btn btn-primary" [disabled]="!canApply() || applying()" (click)="apply()">
                  @if (applying()) {
                    <span class="spinner"></span>
                  } @else {
                    <olerite-icon name="check" [size]="15" />
                  }
                  Confirmar e aplicar {{ m.result.records.length }} linha(s)
                </button>
              </div>
            </div>
          </section>
        } @else if (parsed()) {
          <div class="banner banner-warning">
            <olerite-icon name="alerta" [size]="16" />
            <span>Nenhuma coluna deste tipo de importação foi reconhecida nessa aba. Troque a aba, a linha do cabeçalho ou o tipo.</span>
          </div>
        } @else if (!parsing()) {
          <olerite-empty
            icon="◇"
            title="Escolha o arquivo para ver a prévia"
            description="Nada é gravado antes de você conferir a prévia linha a linha e confirmar."
          ></olerite-empty>
        }

        <section class="card card--flat">
          <div class="banner banner-info">
            <olerite-icon name="document" [size]="16" />
            <span>
              Precisa de um ponto de partida com o cabeçalho certo? Aba <strong>Exportar</strong> → marque
              <strong>Modelo de importação</strong>: cada aba modelo traz uma linha de exemplo que deve ser apagada antes de importar.
            </span>
          </div>
        </section>
      }
    }

    <section class="card card--pad0">
      <header class="card-header">
        <div>
          <h3>Histórico de importações</h3>
          <span class="hint">Cada aplicação gera uma linha em import_jobs com o resultado real.</span>
        </div>
        <button type="button" class="btn btn-danger btn-sm" [disabled]="importJobs().length === 0 || clearing()" (click)="clearHistory()">
          @if (clearing()) {
            <span class="spinner"></span>
          } @else {
            <olerite-icon name="lixeira" [size]="14" />
          }
          Limpar histórico
        </button>
      </header>
      @if (importJobs().length === 0) {
        <div class="empty">
          <div class="empty-icon">○</div>
          <strong>Nenhuma importação registrada</strong>
          <p class="small">Assim que você aplicar uma prévia, o arquivo, a aba e a contagem de linhas ficam registrados aqui.</p>
        </div>
      } @else {
        <div class="table-wrap">
          <table class="table table-compact">
            <thead>
              <tr>
                <th>Arquivo</th>
                <th>Aba</th>
                <th>Tipo</th>
                <th class="right">Lidas</th>
                <th class="right">Ok</th>
                <th class="right">Erros</th>
                <th>Status</th>
                <th>Quando</th>
              </tr>
            </thead>
            <tbody>
              @for (job of importJobs(); track job.id) {
                <tr>
                  <td class="strong truncate" [title]="job.filename">{{ job.filename }}</td>
                  <td>{{ job.sheet }}</td>
                  <td>{{ kindLabel(job.kind) }}</td>
                  <td class="right num">{{ job.rowCount }}</td>
                  <td class="right num">{{ job.okCount }}</td>
                  <td class="right num">{{ job.errorCount }}</td>
                  <td>
                    <span [class]="jobStatusBadge(job.status)" [title]="job.detail ?? ''">{{ jobStatusLabel(job.status) }}</span>
                  </td>
                  <td class="tiny muted nowrap">{{ when(job.createdAt) }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class SpreadsheetsScreenComponent implements OnInit {
  readonly data = inject(DataService);
  readonly payroll = inject(PayrollService);
  private readonly excel = inject(ExcelService);
  private readonly toast = inject(ToastService);

  readonly tab = signal<TabKey>('export');
  readonly choices = CHOICES;
  readonly exportOptions = EXPORT_OPTIONS;

  readonly exportCompetency = signal('');
  readonly exportProjectId = signal('');
  readonly selectedExports = signal<string[]>(EXPORT_OPTIONS.map((option) => option.key));

  readonly choice = signal<ImportChoice>('employees');
  readonly rulesMode = signal<RulesMode>('parameters');
  readonly targetCompetency = signal('');
  readonly parsed = signal<ParsedWorkbook | null>(null);
  readonly sheetName = signal('');
  readonly headerOverride = signal<number | null>(null);
  readonly parsing = signal(false);
  readonly applying = signal(false);
  readonly clearing = signal(false);
  readonly lastApply = signal<ApplyReport | null>(null);

  readonly db = computed(() => this.data.db());

  readonly projects = computed<Project[]>(() =>
    this.db()
      .projects.filter((project) => project.companyId === this.data.companyId())
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  readonly employees = computed<Employee[]>(() =>
    this.db()
      .employees.filter((employee) => employee.companyId === this.data.companyId())
      .sort((a, b) => a.fullName.localeCompare(b.fullName)),
  );

  readonly competencies = computed(() => {
    const list = this.payroll.knownCompetencies();
    const wanted = [this.exportCompetency(), this.targetCompetency(), todayCompetency()].filter((value) => value !== '');
    const merged = [...new Set([...list, ...wanted])];
    return (merged.length ? merged : [todayCompetency()]).sort((a, b) => b.localeCompare(a));
  });

  readonly importJobs = computed(() =>
    [...this.db().importJobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 40),
  );

  // ---------------------------------------------------------------- export

  readonly filename = computed(() => {
    const now = new Date();
    const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `olerite-${this.exportCompetency() || todayCompetency()}-${day}.xlsx`;
  });

  readonly allSheets = computed<SheetSpec[]>(() => this.buildSheets(this.exportCompetency(), this.exportProjectId()));

  readonly sheetsToExport = computed<SheetSpec[]>(() => {
    const wanted = new Set<string>(this.selectedExports());
    return this.allSheets().filter((sheet) => wanted.has(this.ownerOf(sheet.name)));
  });

  readonly itemCodes = computed(() => this.collectItemCodes(this.exportCompetency(), this.exportProjectId()));

  ngOnInit(): void {
    if (!this.db().companies.length) void this.data.load();
    const first = this.payroll.knownCompetencies()[0] ?? todayCompetency();
    if (!this.exportCompetency()) this.exportCompetency.set(first);
    if (!this.targetCompetency()) this.targetCompetency.set(first);
  }

  isSelected(key: ExportKey): boolean {
    return this.selectedExports().includes(key);
  }

  toggleExport(key: ExportKey): void {
    this.selectedExports.update((list) => (list.includes(key) ? list.filter((item) => item !== key) : [...list, key]));
  }

  selectAllExports(): void {
    this.selectedExports.set(EXPORT_OPTIONS.map((option) => option.key));
  }

  clearExports(): void {
    this.selectedExports.set([]);
  }

  sheetRows(key: ExportKey): number {
    const sheets = this.allSheets().filter((sheet) => this.ownerOf(sheet.name) === key);
    return sheets.reduce((total, sheet) => total + sheet.rows.length, 0);
  }

  runExport(): void {
    const sheets = this.sheetsToExport();
    if (!sheets.length) return;
    try {
      this.excel.export({ filename: this.filename(), sheets });
      this.toast.success(`${sheets.length} aba(s) em ${this.filename()}.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao gerar a planilha.');
    }
  }

  // ---------------------------------------------------------------- import

  readonly kind = computed<ImportKind>(() => {
    const chosen = this.choice();
    return chosen === 'rules' ? this.rulesMode() : chosen;
  });

  readonly columns = computed<SheetColumn[]>(() => {
    switch (this.kind()) {
      case 'employees':
        return withAliases('employees', EMPLOYEE_COLUMNS);
      case 'assignments':
        return withAliases('assignments', ASSIGNMENT_COLUMNS);
      case 'time':
        return withAliases('time', TIME_COLUMNS);
      case 'parameters':
        return PARAMETER_COLUMNS;
      case 'rubrics':
        return RUBRIC_COLUMNS;
      case 'receipts':
        return withAliases('receipts', [
          ...RECEIPT_FIXED_COLUMNS,
          ...this.itemColumnsFor(this.targetCompetency()),
          ...RECEIPT_TOTAL_COLUMNS,
        ]);
    }
  });

  readonly currentSheet = computed<ParsedSheet | null>(() => {
    const book = this.parsed();
    if (!book || book.sheets.length === 0) return null;
    return book.sheets.find((sheet) => sheet.name === this.sheetName()) ?? book.sheets[0];
  });

  readonly headerCandidates = computed(() => {
    const sheet = this.currentSheet();
    if (!sheet) return [];
    const labels = new Set(this.columns().map((column) => normalize(column.label)));
    const scored: { index: number; hits: number }[] = [];
    for (let i = 0; i < Math.min(sheet.rows.length, 12); i += 1) {
      const hits = (sheet.rows[i] ?? []).filter((cell) => labels.has(normalize(String(cell ?? '')))).length;
      if (hits > 0) scored.push({ index: i, hits });
    }
    scored.sort((a, b) => b.hits - a.hits || a.index - b.index);
    return scored.slice(0, 4);
  });

  readonly autoHeader = computed(() => this.headerCandidates()[0]?.index ?? 0);
  readonly headerHits = computed(() => this.headerCandidates()[0]?.hits ?? 0);

  headerMax(): string {
    return String(Math.max(1, (this.currentSheet()?.rows.length ?? 1) - 1));
  }

  readonly headerRow = computed(() => {
    const override = this.headerOverride();
    if (override !== null && Number.isFinite(override) && override >= 1) return Math.floor(override) - 1;
    return this.autoHeader();
  });

  readonly mapping = computed<Mapping | null>(() => {
    const sheet = this.currentSheet();
    if (!sheet) return null;
    const kind = this.kind();
    const columns = this.columns();
    const headerRow = this.headerRow();
    let counter = headerRow + 1;
    const result = this.excel.map<ParsedRow>(
      sheet,
      columns,
      (get) => this.buildRow(kind, counter++, (key) => this.readLogical(get, key)),
      { headerRow, required: REQUIRED[kind] },
    );
    if (result.matched.length === 0) return null;

    const matched = result.matched;
    const present = new Set(matched.map((entry) => baseKey(entry.key)));
    const informational = INFORMATIONAL[kind]
      .filter((key) => present.has(key))
      .concat(kind === 'receipts' ? matched.filter((entry) => entry.key.startsWith('item:')).map((entry) => entry.label) : []);

    return {
      kind,
      sheet,
      columns,
      headerRow,
      result,
      chips: matched.map((entry) => ({ label: entry.label, key: baseKey(entry.key), alias: entry.key.includes('$') })),
      present,
      informational: [...new Set(informational)],
    };
  });

  readonly previewRows = computed<PreviewRow[]>(() => {
    const m = this.mapping();
    if (!m) return [];
    return m.result.records.map((record) => {
      const status = this.statusOf(record);
      return {
        key: record.row,
        cells: m.columns.filter((column) => !column.key.includes('$')).map((column) => this.cellOf(record, column)),
        status: status.label,
        tone: status.tone,
      };
    });
  });

  readonly visibleRows = computed(() => this.previewRows().slice(0, 30));

  /** Divergência recibo × sistema calculada ainda na prévia. */
  readonly deltas = computed(() => {
    const m = this.mapping();
    if (!m || m.kind !== 'receipts') return [];
    const out: { key: string; row: number; registration: string; label: string; expected: number; calculated: number; delta: number; affectsBase: boolean }[] = [];
    for (const record of m.result.records) {
      if (record.type !== 'receipts') continue;
      const line = this.lineFor(record);
      if (!line) continue;
      for (const delta of this.payroll.compareWithReceipt(line.id, this.receiptOf(record))) {
        out.push({
          key: `${record.row}-${delta.key}`,
          row: record.row,
          registration: record.registration,
          label: delta.label,
          expected: delta.expected,
          calculated: delta.calculated,
          delta: delta.delta,
          affectsBase: delta.affectsBase,
        });
      }
    }
    return out.slice(0, 80);
  });

  readonly issues = computed<string[]>(() => {
    const m = this.mapping();
    if (!m) return [];
    const list: string[] = [];
    const present = m.present;

    if (m.kind === 'time' && present.has('overtimeTotal') && !present.has('overtimeDetail')) {
      list.push('A aba traz "HE total" mas não traz "Detalhe das HEs": as horas extras não têm como serem gravadas por evento.');
    }
    if (m.kind === 'employees' && present.has('situation')) {
      list.push('"Situação" é derivada: quem está Desligado sem data na coluna "Desligamento" continua sem data de desligamento.');
    }
    if (m.kind === 'employees' && present.has('projects')) {
      list.push('"Projetos" é informativo: vínculo se importa pela aba Alocações.');
    }
    if (m.kind === 'parameters') {
      list.push('Faixas de INSS, lançamentos manuais e o texto de origens não são gravados: ajuste em /regras.');
    }
    if (m.kind === 'receipts') {
      list.push('Recibos não sobrescrevem a folha calculada: os valores ficam registrados na linha para conferência.');
    }
    if (m.kind === 'time' && !this.payroll.periodFor(this.targetCompetency())) {
      list.push(`O período ${this.targetCompetency()} ainda não existe e será criado com os dias úteis do calendário.`);
    }

    const mismatch = m.result.records.filter((record) => this.nameMismatch(record)).map((record) => record.row);
    if (mismatch.length) {
      list.push(
        `${mismatch.length} linha(s) com nome diferente do cadastro para a mesma matrícula (linhas ${mismatch.slice(0, 8).join(', ')}${mismatch.length > 8 ? '…' : ''}). A matrícula manda no vínculo; confira depois.`,
      );
    }
    const unresolved = m.result.records.filter((record) => this.statusOf(record).tone === 'danger').length;
    if (unresolved) {
      list.push(`${unresolved} linha(s) sem correspondência no cadastro: serão rejeitadas na aplicação, nada é criado no lugar.`);
    }
    return list;
  });

  readonly applyBlockReason = computed<string | null>(() => {
    const m = this.mapping();
    if (!m) return null;
    if (!this.data.companyId()) {
      return 'Nenhuma empresa carregada: sem empresa não há onde gravar. Conecte o Supabase em /conexao ou recarregue a base.';
    }
    if (m.result.missing.length) return `Colunas obrigatórias ausentes: ${m.result.missing.join(', ')}.`;
    if (m.result.records.length === 0) return 'Nenhuma linha válida para gravar.';
    return null;
  });

  readonly canApply = computed(() => {
    const m = this.mapping();
    return !!m && !!this.data.companyId() && m.result.missing.length === 0 && m.result.records.length > 0 && !this.applying();
  });

  pickChoice(value: ImportChoice): void {
    this.choice.set(value);
    this.headerOverride.set(null);
  }

  pickRulesMode(value: RulesMode): void {
    this.rulesMode.set(value);
    this.headerOverride.set(null);
  }

  pickSheet(value: string): void {
    this.sheetName.set(value);
    this.headerOverride.set(null);
  }

  pickCompetency(value: string): void {
    this.targetCompetency.set(value);
    this.headerOverride.set(null);
  }

  pickHeaderRow(value: number | string | null): void {
    const numeric = value === null || value === '' ? null : Number(value);
    this.headerOverride.set(numeric !== null && Number.isFinite(numeric) && numeric >= 1 ? Math.floor(numeric) : null);
  }

  async readFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.parsing.set(true);
    this.lastApply.set(null);
    try {
      const book = await this.excel.read(file);
      if (!book.sheets.length) {
        this.toast.error('O arquivo não tem nenhuma aba legível.');
        return;
      }
      this.parsed.set(book);
      this.sheetName.set(this.pickSheetName(book.sheets));
      this.headerOverride.set(null);
      this.toast.info(`Arquivo lido: ${book.sheets.length} aba(s). Confira a prévia antes de aplicar.`);
    } catch (err) {
      this.parsed.set(null);
      this.toast.error(err instanceof Error ? err.message : 'Não foi possível ler o arquivo.');
    } finally {
      this.parsing.set(false);
    }
  }

  cancelImport(): void {
    this.parsed.set(null);
    this.sheetName.set('');
    this.headerOverride.set(null);
    this.lastApply.set(null);
  }

  tableLabel(): string {
    const table: Record<ImportKind, string> = {
      employees: 'employees',
      assignments: 'assignments',
      time: 'time_records',
      parameters: 'parameter_sets',
      rubrics: 'rubric_templates',
      receipts: 'payroll_lines (somente nota de conferência)',
    };
    return table[this.kind()];
  }

  matchLabel(): string {
    const key: Record<ImportKind, string> = {
      employees: 'matrícula',
      assignments: 'matrícula + projeto',
      time: 'matrícula + competência',
      parameters: 'nome do conjunto + escopo',
      rubrics: 'código da rubrica',
      receipts: 'matrícula + competência da linha calculada',
    };
    return key[this.kind()];
  }

  kindLabel(kind: ImportKind): string {
    return KIND_LABELS[kind];
  }

  jobStatusBadge(status: ImportJob['status']): string {
    return JOB_STATUS_BADGES[status];
  }

  jobStatusLabel(status: ImportJob['status']): string {
    return JOB_STATUS_LABELS[status];
  }

  when(value: string): string {
    return stamp(value);
  }

  str(value: number): string {
    return String(value);
  }

  async clearHistory(): Promise<void> {
    const jobs = this.db().importJobs;
    if (!jobs.length) return;
    this.clearing.set(true);
    try {
      for (const job of jobs) await this.data.remove('importJobs', job.id);
      this.toast.success(`Histórico removido (${jobs.length} linha(s) de import_jobs). Nenhum dado de folha foi tocado.`);
    } catch (err) {
      this.toast.error(err instanceof Error ? err.message : 'Falha ao limpar o histórico.');
    } finally {
      this.clearing.set(false);
    }
  }

  // ------------------------------------------------------- aplicação (write)

  async apply(): Promise<void> {
    const m = this.mapping();
    if (!m || !this.canApply()) return;
    if (!this.data.companyId()) {
      this.toast.error('Sem empresa carregada: conecte o Supabase em /conexao.');
      return;
    }
    this.applying.set(true);
    const records = m.result.records;
    try {
      const report = await this.write(m, records);
      await this.data.save('importJobs', this.job(m, report, 'applied'));
      this.lastApply.set(report);
      const problems = [...report.errors, ...report.issues];
      this.toast.success(
        `${KIND_LABELS[m.kind]}: ${report.updated} atualizado(s) e ${report.created} novo(s) em ${this.tableLabel()}.` +
          (problems.length ? ` ${problems.length} aviso(s) no histórico.` : ''),
      );
      this.parsed.set(null);
      this.sheetName.set('');
      this.headerOverride.set(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha ao gravar a importação.';
      try {
        await this.data.save(
          'importJobs',
          this.job(m, { table: this.tableLabel(), created: 0, updated: 0, issues: [], errors: [message], rowCount: records.length + m.result.errors.length }, 'failed'),
        );
      } catch {
        /* o registro de falha não pode esconder a falha real */
      }
      this.toast.error(message);
    } finally {
      this.applying.set(false);
    }
  }

  private async write(m: Mapping, records: ParsedRow[]): Promise<ApplyReport> {
    const table = this.tableLabel();
    const report: ApplyReport = { table, created: 0, updated: 0, issues: [], errors: [], rowCount: records.length + m.result.errors.length };
    report.errors.push(...m.result.errors.map((error) => `linha ${error.row}: ${error.message}`));
    const has = (key: string) => m.present.has(key);

    switch (m.kind) {
      case 'employees': {
        const entities: Employee[] = [];
        for (const record of records) {
          if (record.type !== 'employees') continue;
          const current = this.findEmployee(record.registration);
          if (!record.fullName && !current) {
            report.errors.push(`linha ${record.row}: nome completo obrigatório para cadastro novo`);
            continue;
          }
          const employee: Employee = {
            id: current?.id ?? crypto.randomUUID(),
            companyId: current?.companyId ?? this.data.companyId() ?? '',
            registration: record.registration,
            fullName: record.fullName ?? current?.fullName ?? '',
            roleTitle: has('roleTitle') ? record.roleTitle : current?.roleTitle ?? null,
            cpf: has('cpf') ? record.cpf : current?.cpf ?? null,
            admissionDate: has('admissionDate') ? record.admissionDate : current?.admissionDate ?? null,
            terminationDate: has('terminationDate') ? record.terminationDate : current?.terminationDate ?? null,
            email: has('email') ? record.email : current?.email ?? null,
            notes: has('notes') ? record.notes : current?.notes ?? null,
          };
          if (!current && /deslig/i.test(record.situation ?? '')) {
            report.issues.push(`linha ${record.row}: situação Desligado sem data de desligamento — cadastro criado sem data`);
          }
          current ? (report.updated += 1) : (report.created += 1);
          entities.push(employee);
        }
        if (entities.length) await this.data.saveMany('employees', entities);
        break;
      }

      case 'assignments': {
        const entities: Assignment[] = [];
        for (const record of records) {
          if (record.type !== 'assignments') continue;
          const employee = this.findEmployee(record.registration);
          const project = this.findProject(record.projectName, record.projectCode);
          if (!employee) {
            report.errors.push(`linha ${record.row}: matrícula ${record.registration} não existe no cadastro`);
            continue;
          }
          if (!project) {
            report.errors.push(`linha ${record.row}: projeto "${record.projectName ?? record.projectCode ?? '—'}" não encontrado`);
            continue;
          }
          const current = this.db().assignments.find(
            (assignment) => assignment.employeeId === employee.id && assignment.projectId === project.id,
          );
          const startsOn = record.startsOn ?? current?.startsOn ?? monthBounds(this.targetCompetency()).startsOn;
          const endsOn = record.endsOn ?? current?.endsOn ?? null;
          if (!record.startsOn && !current) {
            report.issues.push(`linha ${record.row}: sem "Início", usamos o primeiro dia da competência ${this.targetCompetency()}`);
          }
          if (endsOn && endsOn < startsOn) {
            report.errors.push(`linha ${record.row}: término ${endsOn} anterior ao início ${startsOn}`);
            continue;
          }
          const assignment: Assignment = {
            id: current?.id ?? crypto.randomUUID(),
            projectId: project.id,
            employeeId: employee.id,
            startsOn,
            endsOn,
            isActive: record.active ?? current?.isActive ?? true,
            workdayLabel: record.workdayLabel ?? current?.workdayLabel ?? null,
            jobFunction: record.jobFunction ?? current?.jobFunction ?? employee.roleTitle ?? null,
          };
          current ? (report.updated += 1) : (report.created += 1);
          entities.push(assignment);
        }
        if (entities.length) await this.data.saveMany('assignments', entities);
        break;
      }

      case 'time': {
        const period = await this.payroll.ensurePeriod(this.targetCompetency());
        const entities: TimeRecord[] = [];
        for (const record of records) {
          if (record.type !== 'time') continue;
          if (record.competency && record.competency !== period.competency) {
            report.errors.push(`linha ${record.row}: a aba diz ${record.competency} mas o destino escolhido é ${period.competency}`);
            continue;
          }
          const employee = this.findEmployee(record.registration);
          if (!employee) {
            report.errors.push(`linha ${record.row}: matrícula ${record.registration} não existe no cadastro`);
            continue;
          }
          let scope = this.db().assignments.filter((assignment) => assignment.employeeId === employee.id && assignment.isActive);
          if (record.projectName) {
            const project = this.findProject(record.projectName, null);
            if (project) scope = scope.filter((assignment) => assignment.projectId === project.id);
          }
          if (scope.length !== 1) {
            report.errors.push(
              scope.length === 0
                ? `linha ${record.row}: ${employee.fullName} sem alocação ativa${record.projectName ? ` no projeto "${record.projectName}"` : ''}`
                : `linha ${record.row}: ${employee.fullName} tem ${scope.length} alocações ativas; a aba precisa da coluna "Projeto" para decidir`,
            );
            continue;
          }
          const assignment = scope[0];
          const current = this.db().timeRecords.find((row) => row.assignmentId === assignment.id && row.periodId === period.id);
          const next: TimeRecord = current
            ? { ...current }
            : {
                id: crypto.randomUUID(),
                assignmentId: assignment.id,
                periodId: period.id,
                normalMinutes: 0,
                workedMinutes: 0,
                lateMinutes: 0,
                absenceMinutes: 0,
                absenceDays: 0,
                grantedMinutes: 0,
                sickMinutes: 0,
                workedDays: 0,
                dsrSundays: 0,
                dsrBusinessDays: 0,
                overtimes: [],
                projection: null,
                source: 'imported',
                note: null,
              };
          if (has('normalMinutes')) {
            next.normalMinutes = record.normalMinutes ?? 0;
            next.workedMinutes = record.normalMinutes ?? 0;
          }
          if (has('lateMinutes')) next.lateMinutes = record.lateMinutes ?? 0;
          if (has('absenceMinutes')) next.absenceMinutes = record.absenceMinutes ?? 0;
          if (has('absenceDays')) next.absenceDays = record.absenceDays ?? 0;
          if (has('grantedMinutes')) next.grantedMinutes = record.grantedMinutes ?? 0;
          if (has('sickMinutes')) next.sickMinutes = record.sickMinutes ?? 0;
          if (has('workedDays')) next.workedDays = record.workedDays ?? 0;
          if (record.overtimeDetail !== null) {
            try {
              next.overtimes = parseOvertimeDetail(record.overtimeDetail, record.row);
            } catch (err) {
              report.errors.push(err instanceof Error ? err.message : `linha ${record.row}: detalhe de hora extra ilegível`);
              continue;
            }
          }
          if (has('source') && record.source) next.source = record.source;
          if (record.note) next.note = record.note;
          next.assignmentId = assignment.id;
          next.periodId = period.id;
          current ? (report.updated += 1) : (report.created += 1);
          entities.push(next);
        }
        if (entities.length) await this.data.saveMany('timeRecords', entities);
        break;
      }

      case 'rubrics': {
        const entities: RubricTemplate[] = [];
        for (const record of records) {
          if (record.type !== 'rubrics') continue;
          const code = record.code.trim().toUpperCase();
          const current = this.db().rubrics.find((rubric) => rubric.code.trim().toUpperCase() === code);
          const scope = scopeOf(record.scope) ?? current?.scope ?? 'company';
          const targetId = scope === 'company' ? (this.data.companyId() ?? '') : this.resolveTarget(scope, record.target);
          if (!targetId) {
            report.errors.push(`linha ${record.row}: alvo "${record.target ?? '—'}" não identificado para o escopo ${SCOPE_LABELS[scope]}`);
            continue;
          }
          const incidences: RubricIncidence = {
            inss: incidenceOf('inss', record, current?.incidences),
            irrf: incidenceOf('irrf', record, current?.incidences),
            fgts: incidenceOf('fgts', record, current?.incidences),
          };
          const rubric: RubricTemplate = {
            id: current?.id ?? crypto.randomUUID(),
            companyId: current?.companyId ?? this.data.companyId() ?? '',
            scope,
            scopeId: targetId,
            code,
            description: record.description ?? current?.description ?? code,
            nature: (record.nature ? this.natureOf(record.nature) : null) ?? current?.nature ?? 'earning',
            calcType: (record.calcType ? this.calcTypeOf(record.calcType) : null) ?? current?.calcType ?? 'imported',
            amount: record.amount ?? current?.amount ?? null,
            percent: record.percent ?? current?.percent ?? null,
            incidences,
            source: 'imported',
            orderIndex: record.orderIndex ?? current?.orderIndex ?? (entities.length + 1) * 10,
            isActive: record.active ?? current?.isActive ?? true,
          };
          current ? (report.updated += 1) : (report.created += 1);
          entities.push(rubric);
        }
        if (entities.length) await this.data.saveMany('rubrics', entities);
        break;
      }

      case 'parameters': {
        const entities: ParameterSet[] = [];
        for (const record of records) {
          if (record.type !== 'parameters') continue;
          const scope = scopeOf(record.scope);
          if (!scope) {
            report.errors.push(`linha ${record.row}: escopo "${record.scope ?? '—'}" desconhecido (use Empresa, Projeto, Funcionário ou Alocação)`);
            continue;
          }
          const targetId = scope === 'company' ? (this.data.companyId() ?? '') : this.resolveTarget(scope, record.target);
          if (!targetId) {
            report.errors.push(`linha ${record.row}: alvo "${record.target ?? '—'}" não encontrado para ${SCOPE_LABELS[scope]}`);
            continue;
          }
          const current = this.db().parameterSets.find(
            (set) => normalize(set.name) === normalize(record.name) && set.scope === scope && set.scopeId === targetId,
          );
          const overrides: Partial<Record<keyof PayrollParameters, unknown>> = { ...(current?.overrides ?? {}) };
          const origins: Partial<Record<keyof PayrollParameters, 'imported'>> = { ...(current?.origins as Partial<Record<keyof PayrollParameters, 'imported'>> ?? {}) };
          for (const field of PARAMETER_FIELDS) {
            if (!m.present.has(`f:${field.key}`)) continue;
            const value = record.values[field.key];
            if (value === undefined) continue;
            overrides[field.key] = value;
            origins[field.key] = 'imported';
          }
          const set: ParameterSet = {
            id: current?.id ?? crypto.randomUUID(),
            companyId: current?.companyId ?? this.data.companyId() ?? '',
            scope,
            scopeId: targetId,
            name: record.name,
            competencyFrom: record.from ?? current?.competencyFrom ?? null,
            competencyTo: record.to ?? current?.competencyTo ?? null,
            priority: record.priority ?? current?.priority ?? (scope === 'company' ? 0 : scope === 'project' ? 10 : scope === 'employee' ? 20 : 30),
            overrides,
            origins,
            notes: current?.notes ?? null,
          };
          current ? (report.updated += 1) : (report.created += 1);
          entities.push(set);
        }
        if (entities.length) await this.data.saveMany('parameterSets', entities);
        break;
      }

      case 'receipts': {
        const entities: PayrollLine[] = [];
        for (const record of records) {
          if (record.type !== 'receipts') continue;
          const line = this.lineFor(record);
          if (!line) {
            report.errors.push(
              `linha ${record.row}: sem folha calculada para a matrícula ${record.registration} em ${record.competency ?? this.targetCompetency()}`,
            );
            continue;
          }
          const receipt: ReceiptTotals = {
            ...this.receiptOf(record),
            filename: this.parsed()?.filename ?? m.sheet.name,
            importedOn: new Date().toISOString(),
          };
          const diffs = this.payroll
            .compareWithReceipt(line.id, receipt)
            .filter((delta) => delta.delta !== 0)
            .map((delta) => `${delta.label} ${delta.delta > 0 ? '+' : ''}${delta.delta.toFixed(2)}`);
          entities.push({ ...line, items: [], receipt });
          if (diffs.length) report.issues.push(`linha ${record.row} (${record.registration}): ${diffs.join(' · ')}`);
          report.updated += 1;
        }
        if (entities.length) await this.data.saveMany('lines', entities);
        break;
      }
    }

    return report;
  }

  private job(m: Mapping, report: ApplyReport, status: ImportJob['status']): ImportJob {
    const summary = {
      tipo: KIND_LABELS[m.kind],
      aba: m.sheet.name,
      cabecalho: m.headerRow + 1,
      competencia: this.targetCompetency(),
      lidas: report.rowCount,
      atualizadas: report.updated,
      criadas: report.created,
      erros: report.errors.length,
      naoReconhecidas: m.result.unmatched,
      ignoradas: m.informational,
    };
    return {
      id: crypto.randomUUID(),
      companyId: this.data.companyId() ?? '',
      kind: m.kind,
      filename: this.parsed()?.filename ?? m.sheet.name,
      sheet: m.sheet.name,
      rowCount: report.rowCount,
      okCount: report.updated + report.created,
      errorCount: report.errors.length,
      status,
      createdAt: new Date().toISOString(),
      detail: `${JSON.stringify(summary).slice(0, 800)}${report.issues.length ? ' | avisos: ' + report.issues.slice(0, 4).join(' ; ') : ''}`,
    };
  }

  // ---------------------------------------------------------- leitura de células

  /** Lê a coluna primária e, na ausência, os apelidos de cabeçalho declarados em ALIASES. */
  private readLogical(get: (key: string) => unknown, key: string): unknown {
    const primary = get(key);
    if (!blank(primary)) return primary;
    for (let index = 0; index < ALIAS_LIMIT; index += 1) {
      const alias = get(`${key}$${index}`);
      if (alias === null || alias === undefined) continue;
      if (!blank(alias)) return alias;
    }
    return primary;
  }

  private buildRow(kind: ImportKind, row: number, get: (key: string) => unknown): ParsedRow {
    const read = (key: string) => get(key);
    const registration = text(read('registration'));
    if (kind !== 'parameters' && registration === null) throw new Error(`linha ${row}: matrícula em branco`);

    switch (kind) {
      case 'employees':
        return {
          type: 'employees',
          row,
          registration: registration ?? '',
          fullName: text(read('fullName')),
          roleTitle: text(read('roleTitle')),
          cpf: text(read('cpf')),
          admissionDate: toIso(read('admissionDate'), 'Admissão'),
          terminationDate: toIso(read('terminationDate'), 'Desligamento'),
          email: text(read('email')),
          situation: text(read('situation')),
          projects: text(read('projects')),
          notes: text(read('notes')),
        };
      case 'assignments':
        return {
          type: 'assignments',
          row,
          registration: registration ?? '',
          employeeName: text(read('employeeName')),
          projectName: text(read('projectName')),
          projectCode: text(read('projectCode')),
          jobFunction: text(read('jobFunction')),
          workdayLabel: text(read('workdayLabel')),
          startsOn: toIso(read('startsOn'), 'Início'),
          endsOn: toIso(read('endsOn'), 'Término'),
          active: yesNo(read('active'), 'Ativo'),
        };
      case 'time':
        return {
          type: 'time',
          row,
          registration: registration ?? '',
          competency: toCompetency(read('competency')),
          projectName: text(read('projectName')),
          employeeName: text(read('employeeName')),
          normalMinutes: ExcelService.toMinutes(read('normalMinutes')),
          lateMinutes: ExcelService.toMinutes(read('lateMinutes')),
          absenceMinutes: ExcelService.toMinutes(read('absenceMinutes')),
          absenceDays: integer(read('absenceDays'), 'Dias de falta'),
          grantedMinutes: ExcelService.toMinutes(read('grantedMinutes')),
          sickMinutes: ExcelService.toMinutes(read('sickMinutes')),
          workedDays: integer(read('workedDays'), 'Dias trabalhados'),
          overtimeTotal: ExcelService.toMinutes(read('overtimeTotal')),
          overtimeDetail: text(read('overtimeDetail')),
          source: this.sourceOf(read('source')),
          note: text(read('note')),
        };
      case 'parameters': {
        const values: Record<string, unknown> = {};
        for (const field of PARAMETER_FIELDS) {
          const raw = read(`f:${field.key}`);
          if (blank(raw)) continue;
          if (field.choices) {
            values[field.key] = paramChoice(field, raw, row);
          } else if (normalize(String(raw)) === 'null') {
            values[field.key] = null;
          } else {
            const numeric = money(raw, field.label);
            if (numeric === null) continue;
            values[field.key] = numeric;
          }
        }
        const name = text(read('name'));
        if (name === null) throw new Error(`linha ${row}: nome do conjunto de regras em branco`);
        return {
          type: 'parameters',
          row,
          name,
          scope: text(read('scope')),
          target: text(read('target')),
          from: toCompetency(read('from')),
          to: toCompetency(read('to')),
          priority: integer(read('priority'), 'Prioridade'),
          values,
        };
      }
      case 'rubrics':
        return {
          type: 'rubrics',
          row,
          code: text(read('code')) ?? '',
          description: text(read('description')),
          nature: text(read('nature')),
          calcType: text(read('calcType')),
          amount: money(read('amount'), 'Valor fixo'),
          percent: money(read('percent'), 'Percentual'),
          inss: yesNo(read('inss'), 'Incidência INSS'),
          irrf: yesNo(read('irrf'), 'Incidência IRRF'),
          fgts: yesNo(read('fgts'), 'Incidência FGTS'),
          orderIndex: integer(read('orderIndex'), 'Ordem'),
          active: yesNo(read('active'), 'Ativa'),
          scope: text(read('scope')),
          target: text(read('target')),
        };
      case 'receipts':
        return {
          type: 'receipts',
          row,
          registration: registration ?? '',
          competency: toCompetency(read('competency')),
          employeeName: text(read('employeeName')),
          gross: money(read('gross'), 'Total de vencimentos'),
          discounts: money(read('discounts'), 'Total de descontos'),
          net: money(read('net'), 'Líquido'),
          inss: money(read('inss'), 'INSS'),
          irrf: money(read('irrf'), 'IRRF'),
          inssBase: money(read('inssBase'), 'Base INSS'),
          irrfBase: money(read('irrfBase'), 'Base IRRF'),
          fgts: money(read('fgts'), 'FGTS'),
        };
    }
  }

  private sourceOf(value: unknown): TimeRecord['source'] | null {
    const raw = text(value);
    if (raw === null) return null;
    const key = normalize(raw);
    if (key.includes('espelho') || key.includes('eletronico') || key.includes('relogio')) return 'ponto_eletronico';
    if (key.includes('planilha') || key.includes('import')) return 'imported';
    if (key.includes('digid') || key.includes('manual') || key.includes('sistema')) return 'manual';
    throw new Error(`origem do apontamento não reconhecida: "${raw}"`);
  }

  private natureOf(value: string): RubricTemplate['nature'] {
    const key = normalize(value);
    if (key.startsWith('venc') || key.startsWith('earn')) return 'earning';
    if (key.startsWith('descon') || key.startsWith('deduct')) return 'deduction';
    if (key.startsWith('info')) return 'informative';
    throw new Error(`natureza "${value}" não reconhecida (Vencimento / Desconto / Informativo)`);
  }

  private calcTypeOf(value: string): RubricTemplate['calcType'] {
    const key = normalize(value);
    if (key.includes('fixo') || key === 'fixed') return 'fixed';
    if (key.includes('salario') || key === 'percentsalary') return 'percent_salary';
    if (key.includes('base') || key === 'percentbase') return 'percent_base';
    if (key.includes('minuto') || key === 'minutesxrate') return 'minutes_x_rate';
    if (key.includes('import') || key === 'imported') return 'imported';
    throw new Error(`tipo de cálculo "${value}" não reconhecido`);
  }

  // ------------------------------------------------------------ resolução

  private pickSheetName(sheets: ParsedSheet[]): string {
    const keywords = SHEET_KEYWORDS[this.kind()];
    let best: { name: string; score: number } | null = null;
    for (const sheet of sheets) {
      const name = normalize(sheet.name);
      const score = keywords.reduce((acc, keyword, index) => (name.includes(keyword) ? Math.max(acc, keywords.length - index) : acc), 0);
      if (score > 0 && (!best || score > best.score)) best = { name: sheet.name, score };
    }
    return best?.name ?? sheets[0]?.name ?? '';
  }

  private findEmployee(value: string | null): Employee | undefined {
    if (!value) return undefined;
    const list = this.db().employees;
    const trimmed = value.trim();
    return (
      list.find((employee) => employee.registration === trimmed) ??
      list.find((employee) => digits(employee.registration) !== '' && digits(employee.registration) === digits(trimmed)) ??
      list.find((employee) => normalize(employee.fullName) === normalize(trimmed))
    );
  }

  private findProject(name: string | null, code: string | null): Project | undefined {
    const list = this.db().projects;
    if (name) {
      const key = normalize(name);
      const hit = list.find((project) => normalize(project.name) === key || normalize(project.code ?? '') === key);
      if (hit) return hit;
    }
    if (code) {
      const key = normalize(code);
      const hit = list.find((project) => normalize(project.code ?? '') === key || normalize(project.name) === key);
      if (hit) return hit;
    }
    return undefined;
  }

  private resolveTarget(scope: ScopeLevel, target: string | null): string {
    if (scope === 'company') return this.data.companyId() ?? '';
    if (scope === 'project') return this.findProject(target, target)?.id ?? '';
    if (scope === 'employee') return this.findEmployee(target)?.id ?? '';
    const employee = this.findEmployee(target);
    if (!employee) return '';
    const active = this.db().assignments.filter((assignment) => assignment.employeeId === employee.id && assignment.isActive);
    return active.length === 1 ? active[0].id : '';
  }

  private lineFor(record: ParsedReceipt): PayrollLine | undefined {
    const competency = record.competency ?? this.targetCompetency();
    const employee = this.findEmployee(record.registration);
    if (!employee) return undefined;
    return this.db().lines.find((line) => line.employeeId === employee.id && this.runCompetency(line.runId) === competency);
  }

  private runCompetency(runId: string): string {
    return this.db().runs.find((run) => run.id === runId)?.competency ?? '';
  }

  private nameMismatch(record: ParsedRow): boolean {
    if (!('employeeName' in record) || !record.employeeName) return false;
    const employee = this.findEmployee(record.registration);
    if (!employee) return false;
    return normalize(employee.fullName) !== normalize(record.employeeName);
  }

  private statusOf(record: ParsedRow): { label: string; tone: Tone } {
    switch (record.type) {
      case 'employees':
        return this.findEmployee(record.registration)
          ? { label: 'atualiza cadastro', tone: 'info' }
          : { label: 'novo cadastro', tone: 'success' };
      case 'assignments': {
        const employee = this.findEmployee(record.registration);
        if (!employee) return { label: 'sem matrícula', tone: 'danger' };
        const project = this.findProject(record.projectName, record.projectCode);
        if (!project) return { label: 'sem projeto', tone: 'danger' };
        const exists = this.db().assignments.some((a) => a.employeeId === employee.id && a.projectId === project.id);
        return exists ? { label: 'atualiza alocação', tone: 'info' } : { label: 'nova alocação', tone: 'success' };
      }
      case 'time': {
        const employee = this.findEmployee(record.registration);
        if (!employee) return { label: 'sem matrícula', tone: 'danger' };
        if (record.competency && record.competency !== this.targetCompetency()) return { label: 'competência divergente', tone: 'danger' };
        let scope = this.db().assignments.filter((a) => a.employeeId === employee.id && a.isActive);
        if (record.projectName) {
          const project = this.findProject(record.projectName, null);
          if (project) scope = scope.filter((a) => a.projectId === project.id);
        }
        if (scope.length === 0) return { label: 'sem alocação ativa', tone: 'danger' };
        if (scope.length > 1) return { label: 'alocação ambígua', tone: 'warning' };
        const period = this.payroll.periodFor(this.targetCompetency());
        const exists = period
          ? this.db().timeRecords.some((t) => t.assignmentId === scope[0].id && t.periodId === period.id)
          : false;
        return exists ? { label: 'atualiza espelho', tone: 'info' } : { label: 'novo espelho', tone: 'success' };
      }
      case 'rubrics':
        return this.db().rubrics.some((rubric) => rubric.code.trim().toUpperCase() === record.code.trim().toUpperCase())
          ? { label: 'atualiza rubrica', tone: 'info' }
          : { label: 'nova rubrica', tone: 'success' };
      case 'parameters': {
        const scope = scopeOf(record.scope);
        if (!scope) return { label: 'escopo inválido', tone: 'danger' };
        const targetId = scope === 'company' ? (this.data.companyId() ?? '') : this.resolveTarget(scope, record.target);
        if (!targetId) return { label: 'alvo não encontrado', tone: 'danger' };
        const exists = this.db().parameterSets.some((set) => normalize(set.name) === normalize(record.name) && set.scope === scope);
        return exists ? { label: 'atualiza conjunto', tone: 'info' } : { label: 'novo conjunto', tone: 'success' };
      }
      case 'receipts': {
        const line = this.lineFor(record);
        if (!line) return { label: 'sem folha calculada', tone: 'warning' };
        const diffs = this.deltasFor(record, line);
        return diffs === 0 ? { label: 'bate com o sistema', tone: 'success' } : { label: `${diffs} divergência(s)`, tone: 'warning' };
      }
      default:
        return { label: '—', tone: 'warning' };
    }
  }

  private deltasFor(record: ParsedReceipt, line: PayrollLine): number {
    return this.payroll.compareWithReceipt(line.id, this.receiptOf(record)).filter((delta) => delta.delta !== 0).length;
  }

  /** Totais do recibo como dados: nulo significa "a planilha não traz esta coluna", nunca zero. */
  private receiptOf(record: ParsedReceipt): ReceiptTotals {
    return { gross: record.gross, discounts: record.discounts, net: record.net, inss: record.inss, fgts: record.fgts };
  }

  private cellOf(record: ParsedRow, column: SheetColumn): string {
    if (column.key.includes('$')) return '≡';
    if (record.type === 'parameters' && column.key.startsWith('f:')) {
      return this.render(record.values[column.key.slice(2)], column.kind);
    }
    const value = (record as unknown as Record<string, unknown>)[column.key];
    return this.render(value, column.kind);
  }

  private render(value: unknown, kind: SheetColumn['kind']): string {
    if (value === null || value === undefined || value === '') return '—';
    if (kind === 'duration' && typeof value === 'number') return formatDuration(value);
    if (kind === 'money' && typeof value === 'number') return value.toFixed(2);
    if (typeof value === 'boolean') return value ? 'sim' : 'não';
    if (Array.isArray(value)) return value.length ? `${value.length} item(ns)` : '—';
    return String(value);
  }

  // ------------------------------------------------------------ construção da exportação

  /** Guarda qual opção de exportação manda em cada nome de aba. */
  private ownerOf(sheetName: string): ExportKey {
    if (sheetName.startsWith('Modelo')) return 'templates';
    if (sheetName === 'Funcionários') return 'employees';
    if (sheetName === 'Alocações') return 'assignments';
    if (sheetName === 'Ponto') return 'time';
    if (sheetName === 'Regras e parâmetros') return 'rules';
    return 'payslips';
  }

  private buildSheets(competency: string, projectId: string): SheetSpec[] {
    const cycle = competency || todayCompetency();
    return [
      this.employeesSheet(cycle),
      this.assignmentsSheet(cycle),
      this.timeSheet(cycle, projectId),
      this.rulesSheet(),
      this.payslipSheet(cycle, projectId),
      ...this.templateSheets(cycle),
    ];
  }

  private employeesSheet(competency: string): SheetSpec {
    const rows = this.employees().map((employee) => ({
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
    return {
      name: 'Funcionários',
      columns: EMPLOYEE_COLUMNS,
      rows,
      note: `Cadastro de funcionários na competência ${competency} — referência de cálculo do Olerite, não é regra oficial da empresa.`,
    };
  }

  private assignmentsSheet(competency: string): SheetSpec {
    const rows = this.db().assignments.map((assignment) => {
      const employee = this.db().employees.find((row) => row.id === assignment.employeeId);
      const project = this.db().projects.find((row) => row.id === assignment.projectId);
      return {
        registration: employee?.registration ?? '',
        employeeName: employee?.fullName ?? '',
        projectName: project?.name ?? '',
        projectCode: project?.code ?? '',
        jobFunction: assignment.jobFunction ?? '',
        workdayLabel: assignment.workdayLabel ?? '',
        startsOn: assignment.startsOn,
        endsOn: assignment.endsOn ?? '',
        active: assignment.isActive,
      };
    });
    return {
      name: 'Alocações',
      columns: ASSIGNMENT_COLUMNS,
      rows,
      note: `Vínculos funcionário × projeto na competência ${competency}. O recebimento é configurado por alocação.`,
    };
  }

  private timeSheet(competency: string, projectId: string): SheetSpec {
    const period = this.payroll.periodFor(competency);
    const rows = this.db()
      .timeRecords.filter((record) => {
        if (record.periodId !== period?.id) return false;
        if (!projectId) return true;
        return this.db().assignments.find((assignment) => assignment.id === record.assignmentId)?.projectId === projectId;
      })
      .map((record) => {
        const assignment = this.db().assignments.find((row) => row.id === record.assignmentId);
        const employee = this.db().employees.find((row) => row.id === assignment?.employeeId);
        return {
          registration: employee?.registration ?? '',
          employeeName: employee?.fullName ?? '',
          projectName: this.db().projects.find((row) => row.id === assignment?.projectId)?.name ?? '',
          competency,
          normalMinutes: formatDuration(record.normalMinutes),
          lateMinutes: formatDuration(record.lateMinutes),
          absenceMinutes: formatDuration(record.absenceMinutes),
          absenceDays: record.absenceDays,
          grantedMinutes: formatDuration(record.grantedMinutes),
          sickMinutes: formatDuration(record.sickMinutes),
          workedDays: record.workedDays,
          overtimeTotal: formatDuration(record.overtimes.reduce((total, entry) => total + entry.minutes, 0)),
          overtimeDetail: overtimeText(record.overtimes),
          source: TIME_SOURCE_LABELS[record.source],
          note: record.note ?? '',
        };
      });
    return {
      name: 'Ponto',
      columns: TIME_COLUMNS.filter((column) => column.key !== 'projectName'),
      rows,
      note: `Espelho apurado de ${competency}. Horas em HH:MM. Planilha de referência do cálculo — não é regra oficial da empresa.`,
    };
  }

  private rulesSheet(): SheetSpec {
    const rows = this.db().parameterSets
      .slice()
      .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
      .map((set) => {
        const base: Record<string, unknown> = {
          name: set.name,
          scope: SCOPE_LABELS[set.scope],
          target: this.scopeTargetLabel(set),
          from: set.competencyFrom ?? '',
          to: set.competencyTo ?? '',
          priority: set.priority,
        };
        for (const field of PARAMETER_FIELDS) {
          const value = set.overrides[field.key];
          base[`f:${field.key}`] = value === undefined ? '' : this.paramText(field, value);
        }
        base['inssBrackets'] = this.bracketsText(set.overrides['inssBrackets']);
        base['otherEarnings'] = this.manualText(set.overrides['otherEarnings']);
        base['otherDeductions'] = this.manualText(set.overrides['otherDeductions']);
        base['origins'] = PARAMETER_FIELDS.filter((field) => set.overrides[field.key] !== undefined)
          .map((field) => `${field.label}: ${ORIGIN_LABELS[set.origins[field.key] ?? 'manual']}`)
          .join('; ');
        base['notes'] = set.notes ?? '';
        return base;
      });
    return {
      name: 'Regras e parâmetros',
      columns: PARAMETER_COLUMNS,
      rows,
      note: `${RULE_NOTE} Célula em branco = campo não definido neste conjunto; a palavra "null" desliga o campo.`,
    };
  }

  private payslipSheet(competency: string, projectId: string): SheetSpec {
    const codes = this.collectItemCodes(competency, projectId);
    const columns: SheetColumn[] = [
      ...RECEIPT_FIXED_COLUMNS,
      ...this.itemColumnsFor(competency, projectId),
      ...RECEIPT_TOTAL_COLUMNS.filter((column) => column.key !== 'inss' && column.key !== 'irrf'),
    ];
    const rows = this.linesFor(competency, projectId).map((line) => {
      const base: Record<string, unknown> = {
        registration: line.registration,
        employeeName: line.employeeName,
        roleTitle: line.roleTitle ?? '',
        competency,
        gross: line.gross,
        discounts: line.discounts,
        net: line.net,
        inssBase: line.inssBase,
        irrfBase: line.irrfBase ?? '',
        fgts: line.fgtsAmount,
      };
      for (const code of codes) {
        base[`item:${code}`] = this.amountOf(line.id, code);
      }
      return base;
    });
    return {
      name: 'Holerites',
      columns,
      rows,
      note: `Folha de ${competency} gerada pelo Olerite — conferência interna. ${RULE_NOTE}`,
    };
  }

  private templateSheets(competency: string): SheetSpec[] {
    const example = (kind: ImportKind, values: Record<string, unknown>): SheetSpec => ({
      name: `Modelo ${KIND_LABELS[kind]}`.slice(0, 31),
      columns: this.templateColumns(kind),
      rows: [values],
      note: `Modelo de importação — ${KIND_LABELS[kind]} para ${competency}. A linha abaixo é exemplo: apague antes de importar.`,
    });

    return [
      example('employees', {
        registration: 'DEMO-001',
        fullName: 'Funcionário Demonstração 01',
        roleTitle: 'Operadora de Telemarketing',
        cpf: '',
        admissionDate: '2026-08-15',
        terminationDate: '',
        email: '',
        situation: 'Ativo',
        projects: 'Telemarketing Receptivo',
        notes: 'Linha de exemplo',
      }),
      example('assignments', {
        registration: 'DEMO-001',
        employeeName: 'Funcionário Demonstração 01',
        projectName: 'Telemarketing Receptivo',
        projectCode: 'TMK-01',
        jobFunction: 'Operadora',
        workdayLabel: '220h',
        startsOn: '2026-08-15',
        endsOn: '',
        active: true,
      }),
      example('time', {
        registration: 'DEMO-001',
        employeeName: 'Funcionário Demonstração 01',
        projectName: 'Telemarketing Receptivo',
        competency,
        normalMinutes: '114:51',
        lateMinutes: '17:13',
        absenceMinutes: '0:00',
        absenceDays: 0,
        grantedMinutes: '0:00',
        sickMinutes: '0:00',
        workedDays: 22,
        overtimeTotal: '13:41',
        overtimeDetail: 'Hora extra 100%: 13:41 (x2)',
        source: 'Espelho de ponto',
        notes: '',
      }),
      example('parameters', {
        name: 'Telemarketing — padrão do projeto',
        scope: 'Projeto',
        target: 'Telemarketing Receptivo',
        from: competency,
        to: '',
        priority: 10,
        'f:monthlySalary': '1621.00',
        'f:hourDivisor': 180,
        'f:vtPercent': 6,
        'f:dsrFactor': 0.25,
        origins: 'linha de exemplo — os campos gravados passam a ter origem "importada"',
      }),
      example('rubrics', {
        code: 'VR',
        description: 'Vale-refeição',
        nature: 'Desconto',
        calcType: 'Valor fixo',
        amount: 55.88,
        percent: '',
        inss: false,
        irrf: false,
        fgts: false,
        orderIndex: 10,
        active: true,
        scope: 'Empresa',
        target: '',
      }),
      example('receipts', {
        registration: 'DEMO-001',
        employeeName: 'Funcionário Demonstração 01',
        roleTitle: 'Operadora de Telemarketing',
        competency,
        gross: 1724.0,
        discounts: 312.5,
        net: 1411.5,
        inssBase: 1724.0,
        irrfBase: '',
        fgts: 137.92,
        inss: 137.92,
      }),
    ];
  }

  private templateColumns(kind: ImportKind): SheetColumn[] {
    switch (kind) {
      case 'employees':
        return EMPLOYEE_COLUMNS;
      case 'assignments':
        return ASSIGNMENT_COLUMNS;
      case 'time':
        return TIME_COLUMNS;
      case 'parameters':
        return PARAMETER_COLUMNS;
      case 'rubrics':
        return RUBRIC_COLUMNS;
      case 'receipts':
        return [...RECEIPT_FIXED_COLUMNS, ...RECEIPT_TOTAL_COLUMNS];
    }
  }

  // ------------------------------------------------------------ peças de dados

  private linesFor(competency: string, projectId: string): PayrollLine[] {
    const runs = this.db().runs.filter((run) => run.competency === competency && (!projectId || run.projectId === projectId));
    return runs.flatMap((run) => this.payroll.linesOf(run.id));
  }

  private collectItemCodes(competency: string, projectId: string): string[] {
    const codes: string[] = [];
    for (const line of this.linesFor(competency, projectId)) {
      for (const item of this.db().items.filter((row) => row.lineId === line.id)) {
        if (!codes.includes(item.code)) codes.push(item.code);
      }
    }
    for (const rubric of this.db().rubrics) {
      if (!codes.includes(rubric.code)) codes.push(rubric.code);
    }
    return codes;
  }

  private itemColumnsFor(competency: string, projectId = ''): SheetColumn[] {
    const description = new Map<string, string>();
    for (const line of this.linesFor(competency, projectId)) {
      for (const item of this.db().items.filter((row) => row.lineId === line.id)) {
        if (!description.has(item.code)) description.set(item.code, item.description);
      }
    }
    return this.collectItemCodes(competency, projectId).map((code) => ({
      key: `item:${code}`,
      label: `${description.get(code) ?? code} (${code})`,
      kind: 'money' as const,
      width: Math.max(14, (description.get(code) ?? code).length + 8),
    }));
  }

  private amountOf(lineId: string, code: string): number {
    return this.db().items.find((item) => item.lineId === lineId && item.code === code)?.amount ?? 0;
  }

  private projectNamesOf(employeeId: string): string[] {
    return this.db()
      .assignments.filter((assignment) => assignment.employeeId === employeeId)
      .map((assignment) => this.db().projects.find((project) => project.id === assignment.projectId)?.name ?? 'Projeto removido');
  }

  private scopeTargetLabel(set: ParameterSet): string {
    if (set.scope === 'company') return this.db().companies.find((company) => company.id === set.scopeId)?.name ?? 'Empresa';
    if (set.scope === 'project') return this.db().projects.find((project) => project.id === set.scopeId)?.name ?? '—';
    if (set.scope === 'employee') return this.db().employees.find((employee) => employee.id === set.scopeId)?.fullName ?? '—';
    const assignment = this.db().assignments.find((row) => row.id === set.scopeId);
    if (!assignment) return '—';
    const employee = this.db().employees.find((row) => row.id === assignment.employeeId);
    const project = this.db().projects.find((row) => row.id === assignment.projectId);
    return `${employee?.registration ?? '?'} · ${project?.name ?? '?'}`;
  }

  private paramText(field: ParamField, value: unknown): string {
    if (value === null) return 'null';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return value;
    if (typeof value === 'boolean') return value ? 'sim' : 'não';
    return JSON.stringify(value);
  }

  private bracketsText(value: unknown): string {
    if (!Array.isArray(value)) return '';
    return value
      .map((bracket: unknown) => {
        const row = bracket as { from?: number; to?: number | null; rate?: number };
        return `${row.from?.toFixed(2) ?? '?'}–${row.to === null || row.to === undefined ? 'sem teto' : row.to.toFixed(2)} → ${row.rate ?? '?'}%`;
      })
      .join(' | ');
  }

  private manualText(value: unknown): string {
    if (!Array.isArray(value)) return '';
    return value
      .map((entry: unknown) => {
        const row = entry as { code?: string; description?: string; amount?: number };
        return `${row.code ?? ''} ${row.description ?? ''} ${row.amount?.toFixed(2) ?? ''}`.trim();
      })
      .join(' | ');
  }
}
