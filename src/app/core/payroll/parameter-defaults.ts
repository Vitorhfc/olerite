import type { InssBracket, PayrollParameters, ParameterOrigin } from '../domain/models';

/**
 * Valores iniciais vêm do reverse engineering dos holerites de ago/set/out 2026.
 * Nada aqui é regra da empresa: por isso cada campo carrega a origem e a tela de
 * parâmetros permite editar por projeto, funcionário ou competência.
 */

/** Faixas efetivamente alcançadas pelos três recibos. As superiores não são comprovadas por documento. */
export const OBSERVED_INSS_BRACKETS: InssBracket[] = [
  { from: 0, to: 1621.0, rate: 7.5, rounding: 'truncate' },
  { from: 1621.0, to: 2902.84, rate: 9, rounding: 'truncate' },
];

export const OBSERVED_PARAMETERS: PayrollParameters = {
  monthlySalary: 1621.0,
  proportionalityDivisor: 30,
  payableDays: 30,
  hourDivisor: 180,
  hourlyRateBasis: 'monthly',
  lateMultiplier: 1,
  dsrFactor: 0.25,
  dsrMode: 'manual',
  vtPercent: 6,
  vtRounding: 'truncate',
  vrAmount: null,
  vrReimbursement: null,
  bonusAmount: null,
  inssBrackets: OBSERVED_INSS_BRACKETS,
  inssRounding: 'truncate',
  fgtsPercent: 8,
  fgtsRounding: 'truncate',
  irrfBase: null,
  irrfAmount: null,
  advanceAmount: null,
  otherEarnings: [],
  otherDeductions: [],
  origins: {
    monthlySalary: 'receipt',
    proportionalityDivisor: 'inferred',
    payableDays: 'receipt',
    hourDivisor: 'specification',
    hourlyRateBasis: 'inferred',
    lateMultiplier: 'inferred',
    dsrFactor: 'inferred',
    vtPercent: 'inferred',
    vrAmount: 'receipt',
    bonusAmount: 'receipt',
    inssBrackets: 'receipt',
    fgtsPercent: 'specification',
    irrfBase: 'receipt',
  } satisfies Partial<Record<keyof PayrollParameters, ParameterOrigin>>,
};

export const UNKNOWN_RULES: { topic: string; guidance: string }[] = [
  { topic: 'Bônus', guidance: 'Sem base documental. Manter lançamento manual por competência.' },
  { topic: 'Vale-refeição', guidance: 'Sem fórmula comprovada; agosto teve valor menor sem explicação.' },
  { topic: 'Vale-transporte', guidance: '6% reproduz os três recibos, mas custo efetivo e limite não estão provados.' },
  { topic: 'DSR', guidance: 'Fator 0,25 reproduz setembro; a fórmula domingos/dias úteis é hipótese.' },
  { topic: 'Base de IRRF', guidance: 'Fórmula não dedutível dos documentos. Manter importado.' },
  { topic: 'FGTS de outubro', guidance: 'Truncamento reproduz R$ 136,95; arredondamento convencional daria R$ 136,96.' },
  { topic: 'Divisor 180', guidance: 'Aplicação a outros cargos e jornadas ainda não confirmada.' },
  { topic: 'Tolerância e abonos', guidance: 'Tratamento de ponto, faltas e jornadas incompletas pendente de regra.' },
];
