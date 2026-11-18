import type {
  Assignment,
  Company,
  Employee,
  PayrollPeriod,
  ParameterSet,
  ParameterOrigin,
  PayrollParameters,
  Project,
  ReceiptTotals,
  RubricTemplate,
  TimeRecord,
} from '../domain/models';
import { OBSERVED_INSS_BRACKETS, OBSERVED_PARAMETERS } from '../payroll/parameter-defaults';
import { HOLERITE_VECTORS } from '../payroll/holerite-vectors';

/**
 * Massa de dados da demonstração.
 *
 * O funcionário 039609 e as competências 2026-08/09/10 reproduzem os holerites
 * analisados; os demais registros são sintéticos, para mostrar projeto com
 * vários funcionários e recebimentos configurados por projeto.
 */

const COMPANY_ID = 'c0000000-0000-4000-8000-000000000001';
// 'f' (e não 'p') porque o id precisa ser um uuid válido no Postgres do Supabase.
const PROJECT_TMK = 'f0000000-0000-4000-8000-000000000001';
const PROJECT_BKF = 'f0000000-0000-4000-8000-000000000002';
const PROJECT_CAM = 'f0000000-0000-4000-8000-000000000003';

export const demoCompany: Company = {
  id: COMPANY_ID,
  name: 'Vértex Serviços',
  legalName: 'Vértex Serviços de Contato Ltda.',
  taxId: '12.345.678/0001-90',
  fiscalDay: 30,
  hourDivisor: 180,
};

export const demoProjects: Project[] = [
  {
    id: PROJECT_TMK,
    companyId: COMPANY_ID,
    name: 'Telemarketing Receptivo',
    code: 'TMK-01',
    description: 'Atendimento ativo e receptivo, ciclo de ponto fechando no dia 20.',
    status: 'active',
    clientName: 'Contatec',
    startsOn: '2025-01-06',
  },
  {
    id: PROJECT_BKF,
    companyId: COMPANY_ID,
    name: 'Backoffice Financeiro',
    code: 'BKF-02',
    description: 'Rotinas administrativas e conciliação.',
    status: 'active',
    clientName: 'Interno',
    startsOn: '2025-04-01',
  },
  {
    id: PROJECT_CAM,
    companyId: COMPANY_ID,
    name: 'Campo — Atendimento externo',
    code: 'CAM-03',
    description: 'Equipe externa com jornada e adicional em discussão.',
    status: 'paused',
    clientName: 'Logprima',
    startsOn: '2024-11-01',
  },
];

export const demoEmployees: Employee[] = [
  emp('e0000000-0000-4000-8000-000000000001', '039609', 'Ana Beatriz Nogueira', 'Operadora de Telemarketing', '2026-08-15'),
  emp('e0000000-0000-4000-8000-000000000002', '039610', 'Bruno Carvalho Alves', 'Analista Administrativo', '2025-03-03'),
  emp('e0000000-0000-4000-8000-000000000003', '039611', 'Camila Rocha Pinto', 'Operadora de Telemarketing', '2026-01-12'),
  emp('e0000000-0000-4000-8000-000000000004', '039612', 'Diego Farias Lima', 'Supervisor de Operações', '2024-07-01'),
  emp('e0000000-0000-4000-8000-000000000005', '039613', 'Elisa Martins Souza', 'Atendente', '2026-02-18'),
  emp('e0000000-0000-4000-8000-000000000006', '039614', 'Fábio Nunes Ribeiro', 'Auxiliar Logístico', '2023-11-20'),
];

function emp(id: string, registration: string, fullName: string, roleTitle: string, admissionDate: string): Employee {
  return { id, companyId: COMPANY_ID, registration, fullName, roleTitle, admissionDate, cpf: null, notes: null };
}

function timeRecord(
  id: string,
  assignmentId: string,
  periodId: string,
  patch: Partial<TimeRecord>,
): TimeRecord {
  return {
    id,
    assignmentId,
    periodId,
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
    source: 'manual',
    note: null,
    ...patch,
  };
}

export const demoAssignments: Assignment[] = [
  assign('a0000000-0000-4000-8000-000000000001', PROJECT_TMK, 'e0000000-0000-4000-8000-000000000001', '2026-08-15'),
  assign('a0000000-0000-4000-8000-000000000002', PROJECT_TMK, 'e0000000-0000-4000-8000-000000000003', '2026-01-12'),
  assign('a0000000-0000-4000-8000-000000000003', PROJECT_TMK, 'e0000000-0000-4000-8000-000000000005', '2026-02-18'),
  assign('a0000000-0000-4000-8000-000000000004', PROJECT_TMK, 'e0000000-0000-4000-8000-000000000004', '2024-07-01'),
  assign('a0000000-0000-4000-8000-000000000005', PROJECT_BKF, 'e0000000-0000-4000-8000-000000000002', '2025-04-01'),
  assign('a0000000-0000-4000-8000-000000000006', PROJECT_BKF, 'e0000000-0000-4000-8000-000000000004', '2025-04-01'),
  assign('a0000000-0000-4000-8000-000000000007', PROJECT_CAM, 'e0000000-0000-4000-8000-000000000006', '2024-11-01'),
];

function assign(id: string, projectId: string, employeeId: string, startsOn: string): Assignment {
  return { id, projectId, employeeId, startsOn, isActive: true, endsOn: null, workdayLabel: '220h', jobFunction: null };
}

export const demoPeriods: PayrollPeriod[] = [
  period('d0000000-0000-4000-8000-000000000008', '2026-08', 'Agosto/2026', '2026-08-01', '2026-08-31', 22, 4, 0),
  period('d0000000-0000-4000-8000-000000000009', '2026-09', 'Setembro/2026', '2026-09-01', '2026-09-30', 22, 4, 1),
  period('d0000000-0000-4000-8000-000000000010', '2026-10', 'Outubro/2026', '2026-10-01', '2026-10-31', 22, 5, 0),
];

function period(
  id: string,
  competency: string,
  label: string,
  startsOn: string,
  endsOn: string,
  businessDays: number,
  sundays: number,
  holidays: number,
): PayrollPeriod {
  return { id, companyId: COMPANY_ID, competency, label, startsOn, endsOn, businessDays, sundays, holidays, closeOn: null };
}

/** Espelhos de ponto: os números de Ana são os documentos analisados. */
export const demoTimeRecords: TimeRecord[] = [
  timeRecord('70000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000008', {
    normalMinutes: 1088,
    workedMinutes: 1088,
    workedDays: 12,
    dsrBusinessDays: 22,
    dsrSundays: 4,
    source: 'manual',
    note: 'Admissão em 15/08: recibo mostra referência de 16 dias.',
  }),
  timeRecord('70000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000009', {
    normalMinutes: 6891,
    workedMinutes: 6891,
    lateMinutes: 1033,
    workedDays: 22,
    dsrBusinessDays: 20,
    dsrSundays: 5,
    overtimes: [{ id: 'o1', kind: 'normal', label: 'Hora extra 100%', minutes: 821, multiplier: 2, appliesDsr: true }],
    source: 'ponto_eletronico',
    note: 'Espelho do ciclo 21/08 a 19/09.',
  }),
  timeRecord('70000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000010', {
    normalMinutes: 6891,
    workedMinutes: 6891,
    lateMinutes: 80,
    grantedMinutes: 432,
    sickMinutes: 432,
    workedDays: 21,
    dsrBusinessDays: 21,
    dsrSundays: 4,
    source: 'ponto_eletronico',
    note: 'Espelho 21/09-19/10 traz AT 11:47 (707 min). O recibo de outubro foi fechado com 01:20 após ajustes do RH: lançamos o valor do recibo e guardamos a divergência.',
  }),
  timeRecord('70000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000010', {
    normalMinutes: 7040,
    workedMinutes: 7040,
    lateMinutes: 145,
    workedDays: 22,
    dsrBusinessDays: 21,
    dsrSundays: 4,
    overtimes: [{ id: 'o2', kind: 'normal', label: 'Hora extra 50%', minutes: 210, multiplier: 1.5, appliesDsr: true }],
    source: 'ponto_eletronico',
  }),
  timeRecord('70000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000010', {
    normalMinutes: 6400,
    workedMinutes: 6400,
    absenceMinutes: 480,
    absenceDays: 1,
    workedDays: 21,
    dsrBusinessDays: 21,
    dsrSundays: 4,
    source: 'ponto_eletronico',
  }),
];

const origins = (keys: Partial<Record<keyof PayrollParameters, ParameterOrigin>>) => keys;

export const demoParameterSets: ParameterSet[] = [
  {
    id: 'b0000000-0000-4000-8000-000000000001',
    companyId: COMPANY_ID,
    scope: 'company',
    scopeId: COMPANY_ID,
    name: 'Parâmetros da empresa',
    priority: 0,
    overrides: {
      monthlySalary: 1621,
      proportionalityDivisor: 30,
      hourDivisor: 180,
      vtPercent: 6,
      fgtsPercent: 8,
      inssBrackets: OBSERVED_INSS_BRACKETS,
    },
    origins: origins({ monthlySalary: 'receipt', hourDivisor: 'specification', vtPercent: 'inferred', fgtsPercent: 'specification' }),
    notes: 'Valores que reproduzem os três holerites analisados.',
  },
  {
    id: 'b0000000-0000-4000-8000-000000000002',
    companyId: COMPANY_ID,
    scope: 'project',
    scopeId: PROJECT_TMK,
    name: 'Telemarketing — padrão do projeto',
    priority: 10,
    overrides: { hourDivisor: 180, dsrMode: 'manual', dsrFactor: 0.25, lateMultiplier: 1 },
    origins: origins({ dsrFactor: 'inferred', hourDivisor: 'specification' }),
    notes: 'Fator de DSR 0,25 reproduz setembro; regra de formação ainda é hipótese.',
  },
  {
    id: 'b0000000-0000-4000-8000-000000000003',
    companyId: COMPANY_ID,
    scope: 'assignment',
    scopeId: 'a0000000-0000-4000-8000-000000000001',
    name: '039609 — recebimento configurado à parte',
    priority: 30,
    competencyFrom: '2026-08',
    competencyTo: null,
    overrides: {
      monthlySalary: 1621,
      payableDays: 30,
      vrAmount: 55.88,
      bonusAmount: 103,
    },
    origins: origins({ monthlySalary: 'receipt', vrAmount: 'receipt', bonusAmount: 'receipt' }),
    notes: 'Agosto usa payableDays 16; setembro/outubro 30. VR e bônus não têm fórmula comprovada.',
  },
  {
    id: 'b0000000-0000-4000-8000-000000000005',
    companyId: COMPANY_ID,
    scope: 'assignment',
    scopeId: 'a0000000-0000-4000-8000-000000000001',
    name: '039609 — agosto/2026 (admissão em 15/08)',
    priority: 40,
    competencyFrom: '2026-08',
    competencyTo: '2026-08',
    overrides: { payableDays: 16, vrAmount: 12.7, bonusAmount: null, irrfBase: 257.33 },
    origins: origins({ payableDays: 'receipt', vrAmount: 'receipt', irrfBase: 'receipt' }),
    notes: 'Referência de 16 dias e VR menor vêm do recibo; a regra que os gera não foi comprovada.',
  },
  {
    id: 'b0000000-0000-4000-8000-000000000006',
    companyId: COMPANY_ID,
    scope: 'assignment',
    scopeId: 'a0000000-0000-4000-8000-000000000001',
    name: '039609 — setembro/2026',
    priority: 40,
    competencyFrom: '2026-09',
    competencyTo: '2026-09',
    overrides: { bonusAmount: 77, dsrFactor: 0.25, irrfBase: 1243.81 },
    origins: origins({ bonusAmount: 'receipt', dsrFactor: 'receipt', irrfBase: 'receipt' }),
    notes: 'Bônus de setembro e fator de DSR que reproduz o recibo.',
  },
  {
    id: 'b0000000-0000-4000-8000-000000000007',
    companyId: COMPANY_ID,
    scope: 'assignment',
    scopeId: 'a0000000-0000-4000-8000-000000000001',
    name: '039609 — outubro/2026',
    priority: 40,
    competencyFrom: '2026-10',
    competencyTo: '2026-10',
    overrides: { irrfBase: 1104.79 },
    origins: origins({ irrfBase: 'receipt' }),
    notes: 'Base de IRRF lida do recibo. Como a fórmula não é dedutível, o valor entra informado e não calculado.',
  },
  {
    id: 'b0000000-0000-4000-8000-000000000004',
    companyId: COMPANY_ID,
    scope: 'assignment',
    scopeId: 'a0000000-0000-4000-8000-000000000005',
    name: 'Backoffice — salário e divisor do analista',
    priority: 30,
    overrides: { monthlySalary: 2450, hourDivisor: 200, vtPercent: 6, dsrFactor: null },
    origins: origins({ monthlySalary: 'manual', hourDivisor: 'manual' }),
    notes: 'Divisor 200 é exemplo de configuração diferente por função.',
  },
];

export const demoRubrics: RubricTemplate[] = [
  rubric('50000000-0000-4000-8000-000000000001', 'VR', 'Vale-refeição', 'deduction', 'fixed', 55.88, null, 'receipt', 10, {
    inss: false,
    irrf: false,
    fgts: false,
  }),
  rubric('50000000-0000-4000-8000-000000000002', 'VT', 'Vale-transporte', 'deduction', 'percent_salary', null, 6, 'inferred', 20, {
    inss: false,
    irrf: false,
    fgts: false,
  }),
  rubric('50000000-0000-4000-8000-000000000003', 'BONUS', 'Bônus por produtividade', 'earning', 'fixed', 103, null, 'receipt', 30),
  rubric('50000000-0000-4000-8000-000000000004', 'HE100', 'Hora extra 100%', 'earning', 'minutes_x_rate', null, null, 'inferred', 40),
  rubric('50000000-0000-4000-8000-000000000005', 'ATRASO', 'Desconto por atraso', 'deduction', 'minutes_x_rate', null, null, 'inferred', 50),
];

function rubric(
  id: string,
  code: string,
  description: string,
  nature: RubricTemplate['nature'],
  calcType: RubricTemplate['calcType'],
  amount: number | null,
  percent: number | null,
  source: ParameterOrigin,
  orderIndex: number,
  incidences: RubricTemplate['incidences'] = { inss: true, irrf: true, fgts: true },
): RubricTemplate {
  return {
    id,
    companyId: COMPANY_ID,
    scope: 'company',
    scopeId: COMPANY_ID,
    code,
    description,
    nature,
    calcType,
    amount,
    percent,
    incidences,
    source,
    orderIndex,
    isActive: true,
  };
}

export const demoDefaultParameters = (): PayrollParameters => structuredClone(OBSERVED_PARAMETERS);

/**
 * Os três recibos analisados, por competência (matrícula 039609).
 *
 * Derivados de `HOLERITE_VECTORS` — a mesma fonte dos testes do motor — para que
 * demonstração, testes e seed gravem números idênticos. Não é uma cópia redigitada:
 * se o documento de regras mudar, muda um lugar só.
 */
export const demoReceipts: Record<string, ReceiptTotals> = Object.fromEntries(
  HOLERITE_VECTORS.map((vector) => [
    vector.competency,
    {
      gross: vector.expected.gross,
      discounts: vector.expected.discounts,
      net: vector.expected.net,
      inss: vector.expected.inss,
      inssBase: vector.expected.inssBase,
      fgts: vector.expected.fgts,
      filename: `Recibo ${vector.competency} (vetor ${vector.id})`,
    },
  ]),
);

/** Matrícula dos holerites usados como referência em todo o projeto. */
export const demoReferenceRegistration = '039609';
