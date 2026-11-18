import type { MoneyRounding } from '../payroll/money';

/**
 * Contrato compartilhado por camada de dados, motor de cálculo e telas.
 * Espelha as tabelas de `supabase/migrations` — mudar um lado exige mudar o outro.
 */

/** De onde veio o número. Exigido pelo documento de regras: a UI precisa mostrar a origem. */
export type ParameterOrigin = 'receipt' | 'specification' | 'inferred' | 'manual' | 'imported';

export const ORIGIN_LABELS: Record<ParameterOrigin, string> = {
  receipt: 'Extraído do recibo',
  specification: 'Informado na especificação',
  inferred: 'Inferido por comparação',
  manual: 'Preenchido manualmente',
  imported: 'Importado da planilha',
};

export type ScopeLevel = 'company' | 'project' | 'employee' | 'assignment';

export const SCOPE_LABELS: Record<ScopeLevel, string> = {
  company: 'Empresa',
  project: 'Projeto',
  employee: 'Funcionário',
  assignment: 'Funcionário no projeto',
};

export interface Company {
  id: string;
  name: string;
  legalName?: string | null;
  taxId?: string | null;
  /** Dia de fechamento da competência (30 no cenário observado). */
  fiscalDay: number;
  /** Divisor de horas padrão (180 informado na especificação). */
  hourDivisor: number;
}

export type ProjectStatus = 'active' | 'paused' | 'closed';

export interface Project {
  id: string;
  companyId: string;
  name: string;
  code?: string | null;
  description?: string | null;
  status: ProjectStatus;
  clientName?: string | null;
  startsOn?: string | null;
  endsOn?: string | null;
}

export interface Employee {
  id: string;
  companyId: string;
  registration: string;
  fullName: string;
  roleTitle?: string | null;
  cpf?: string | null;
  admissionDate?: string | null;
  terminationDate?: string | null;
  email?: string | null;
  notes?: string | null;
}

/** Vínculo do funcionário com um projeto: é aqui que o recebimento é configurado por projeto. */
export interface Assignment {
  id: string;
  projectId: string;
  employeeId: string;
  startsOn: string;
  endsOn?: string | null;
  isActive: boolean;
  workdayLabel?: string | null;
  jobFunction?: string | null;
}

export interface PayrollPeriod {
  id: string;
  companyId: string;
  /** AAAA-MM. */
  competency: string;
  label: string;
  startsOn: string;
  endsOn: string;
  closeOn?: string | null;
  businessDays: number;
  sundays: number;
  holidays: number;
}

export type OvertimeKind = 'normal' | 'night' | 'sunday_holiday' | 'custom';

export const OVERTIME_KIND_LABELS: Record<OvertimeKind, string> = {
  normal: 'Hora extra normal',
  night: 'Hora extra noturna',
  sunday_holiday: 'HE domingo/feriado',
  custom: 'Hora extra personalizada',
};

export interface OvertimeEntry {
  id: string;
  kind: OvertimeKind;
  label: string;
  minutes: number;
  /** Multiplicador por evento — não presumir 2 para tudo. */
  multiplier: number;
  appliesDsr: boolean;
}

export interface TimeProjection {
  enabled: boolean;
  remainingBusinessDays: number;
  projectedMinutes: number;
}

export interface TimeRecord {
  id: string;
  assignmentId: string;
  periodId: string;
  normalMinutes: number;
  workedMinutes: number;
  lateMinutes: number;
  absenceMinutes: number;
  absenceDays: number;
  grantedMinutes: number;
  sickMinutes: number;
  workedDays: number;
  /** Rubricas que compõem o DSR do ciclo. */
  dsrSundays: number;
  dsrBusinessDays: number;
  overtimes: OvertimeEntry[];
  projection?: TimeProjection | null;
  source: 'manual' | 'imported' | 'ponto_eletronico';
  note?: string | null;
}

export interface OvertimeRate {
  kind: OvertimeKind;
  label: string;
  multiplier: number;
  appliesDsr: boolean;
}

/**
 * Parâmetros efetivos de um cálculo. Todos editáveis por competência,
 * projeto ou funcionário, conforme §5 do documento de regras.
 */
export interface PayrollParameters {
  monthlySalary: number;
  proportionalityDivisor: number;
  payableDays: number;
  hourDivisor: number;
  /** Base usada no valor-hora quando há mês parcial. */
  hourlyRateBasis: 'monthly' | 'paid';
  lateMultiplier: number;
  /** Fator do DSR sobre hora extra; null desliga a rubrica. */
  dsrFactor: number | null;
  dsrMode: 'manual' | 'calendar';
  vtPercent: number;
  vtRounding: MoneyRounding;
  vrAmount: number | null;
  /** VR pago pela empresa e devolvido ao funcionário, quando existir. */
  vrReimbursement: number | null;
  bonusAmount: number | null;
  inssBrackets: InssBracket[];
  inssRounding: MoneyRounding;
  fgtsPercent: number;
  fgtsRounding: MoneyRounding;
  /** Base de IRRF ainda sem fórmula comprovada: entra informada/importada. */
  irrfBase: number | null;
  irrfAmount: number | null;
  advanceAmount: number | null;
  otherEarnings: ManualAmount[];
  otherDeductions: ManualAmount[];
  /** Rastreabilidade: de onde veio cada valor usado neste cálculo. */
  origins?: Partial<Record<keyof PayrollParameters, ParameterOrigin>>;
}

export interface ManualAmount {
  code: string;
  description: string;
  amount: number;
  incidences: RubricIncidence;
}

export interface RubricIncidence {
  inss: boolean;
  irrf: boolean;
  fgts: boolean;
}

export interface InssBracket {
  from: number;
  to: number | null;
  rate: number;
  rounding: MoneyRounding;
}

/** Valor + metadado de origem, para rastreabilidade na tela. */
export interface Tracked<T> {
  value: T;
  origin: ParameterOrigin;
  note?: string;
}

export interface ParameterSet {
  id: string;
  companyId: string;
  scope: ScopeLevel;
  scopeId: string;
  name: string;
  competencyFrom?: string | null;
  competencyTo?: string | null;
  priority: number;
  overrides: Partial<Record<keyof PayrollParameters, unknown>>;
  origins: Partial<Record<keyof PayrollParameters, ParameterOrigin>>;
  notes?: string | null;
}

export type RubricCalcType =
  | 'fixed'
  | 'percent_salary'
  | 'percent_base'
  | 'minutes_x_rate'
  | 'imported';

export interface RubricTemplate {
  id: string;
  companyId: string;
  scope: ScopeLevel;
  scopeId: string;
  code: string;
  description: string;
  nature: 'earning' | 'deduction' | 'informative';
  calcType: RubricCalcType;
  amount: number | null;
  percent: number | null;
  incidences: RubricIncidence;
  source: ParameterOrigin;
  orderIndex: number;
  isActive: boolean;
}

export type RunStatus = 'draft' | 'calculated' | 'reviewed' | 'closed';

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  draft: 'Rascunho',
  calculated: 'Calculado',
  reviewed: 'Conferido',
  closed: 'Fechado',
};

export interface PayrollRun {
  id: string;
  projectId: string;
  periodId: string;
  competency: string;
  status: RunStatus;
  createdAt: string;
  closedAt?: string | null;
  notes?: string | null;
}

export type ItemSource = 'formula' | 'imported' | 'manual' | 'receipt';

export const ITEM_SOURCE_LABELS: Record<ItemSource, string> = {
  formula: 'Fórmula',
  imported: 'Planilha',
  manual: 'Manual',
  receipt: 'Recibo',
};

export interface PayrollItem {
  id?: string | null;
  lineId?: string | null;
  code: string;
  description: string;
  nature: 'earning' | 'deduction' | 'informative';
  quantity: number | null;
  unit: string | null;
  amount: number;
  source: ItemSource;
  rule: string;
  editable: boolean;
  incidences: RubricIncidence;
}

export type LineStatus = 'pending' | 'reviewed' | 'locked';

/**
 * Totais lidos do recibo real, importados da planilha.
 * É a referência externa: fica separado do cálculo para a divergência sobreviver ao recálculo.
 */
export interface ReceiptTotals {
  gross?: number | null;
  discounts?: number | null;
  net?: number | null;
  inss?: number | null;
  inssBase?: number | null;
  fgts?: number | null;
  filename?: string | null;
  importedOn?: string | null;
}

export interface PayrollLine {
  id: string;
  runId: string;
  assignmentId: string;
  employeeId: string;
  employeeName: string;
  registration: string;
  roleTitle?: string | null;
  status: LineStatus;
  gross: number;
  discounts: number;
  net: number;
  inssBase: number;
  irrfBase: number | null;
  fgtsBase: number;
  fgtsAmount: number;
  items: PayrollItem[];
  /** Correções manuais por código de rubrica, aplicadas sobre o valor calculado. */
  adjustments?: Record<string, number> | null;
  /** Recibo importado para conferência; null quando ainda não há recibo nesta linha. */
  receipt?: ReceiptTotals | null;
  note?: string | null;
}

export interface ImportJob {
  id: string;
  companyId: string;
  kind: 'employees' | 'assignments' | 'time' | 'parameters' | 'rubrics' | 'receipts';
  filename: string;
  sheet: string;
  rowCount: number;
  okCount: number;
  errorCount: number;
  status: 'preview' | 'applied' | 'failed';
  createdAt: string;
  detail?: string | null;
}

export interface UserSession {
  id: string;
  email: string;
  fullName: string;
  companyId: string;
  role: 'owner' | 'admin' | 'analyst' | 'viewer';
}
