import type { PayrollParameters } from '../domain/models';
import { OBSERVED_PARAMETERS } from './parameter-defaults';
import type { TimeSummary } from './engine';

/**
 * Vetores de teste do §7 do documento de regras.
 * Servem duas funções: testes automatizados do motor e massa de dados da demonstração.
 */
export interface HoleriteVector {
  id: 'A' | 'B' | 'C';
  competency: string;
  label: string;
  parameters: PayrollParameters;
  time: TimeSummary | null;
  expected: {
    hourlyRate?: number;
    baseSalary?: number;
    gross: number;
    discounts: number;
    net: number;
    inssBase: number;
    inss: number;
    fgts: number;
    late?: number;
    overtime?: number;
    dsr?: number;
  };
}

const withParams = (patch: Partial<PayrollParameters>): PayrollParameters => ({
  ...OBSERVED_PARAMETERS,
  ...patch,
  origins: { ...OBSERVED_PARAMETERS.origins, ...(patch.origins ?? {}) },
});

export const HOLERITE_VECTORS: HoleriteVector[] = [
  {
    id: 'A',
    competency: '2026-08',
    label: 'Agosto/2026 — admissão em 15/08, mês proporcional',
    parameters: withParams({ payableDays: 16, vrAmount: 12.7, bonusAmount: null }),
    time: null,
    expected: {
      baseSalary: 864.53,
      gross: 864.53,
      discounts: 129.4,
      net: 735.13,
      inssBase: 864.53,
      inss: 64.83,
      fgts: 69.16,
    },
  },
  {
    id: 'B',
    competency: '2026-09',
    label: 'Setembro/2026 — hora extra 100% e DSR',
    parameters: withParams({ bonusAmount: 77.0, vrAmount: 55.88, dsrFactor: 0.25 }),
    time: {
      lateMinutes: 1033,
      absenceMinutes: 0,
      projectedLateMinutes: 0,
      overtimes: [{ label: 'Hora extra 100%', minutes: 821, multiplier: 2, appliesDsr: true }],
      dsrSundays: 5,
      dsrBusinessDays: 20,
    },
    expected: {
      hourlyRate: 9.005556,
      gross: 2006.06,
      discounts: 450.46,
      net: 1555.6,
      inssBase: 1851.01,
      inss: 142.27,
      fgts: 148.08,
      late: 155.05,
      overtime: 246.45,
      dsr: 61.61,
    },
  },
  {
    id: 'C',
    competency: '2026-10',
    label: 'Outubro/2026 — atraso de 1h20 e bônus',
    parameters: withParams({ bonusAmount: 103.0, vrAmount: 55.88 }),
    time: {
      lateMinutes: 80,
      absenceMinutes: 0,
      projectedLateMinutes: 0,
      overtimes: [],
      dsrSundays: 4,
      dsrBusinessDays: 21,
    },
    expected: {
      gross: 1724.0,
      discounts: 294.9,
      net: 1429.1,
      inssBase: 1711.99,
      inss: 129.75,
      fgts: 136.95,
      late: 12.01,
    },
  },
];

/** Totais do espelho de ponto 21/09/2026–19/10/2026, guardados como evidência. */
export const TIME_MIRROR_SAMPLE = {
  period: '2026-09-21/2026-10-19',
  closeOn: '2026-10-20',
  late: '11:47',
  overtime: '00:50',
  granted: '07:12',
  sick: '07:12',
  workedDays: 21,
  normal: '114:51',
} as const;
