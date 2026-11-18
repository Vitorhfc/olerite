import { calculatePayroll, progressiveContribution } from './engine';
import { HOLERITE_VECTORS } from './holerite-vectors';
import { OBSERVED_INSS_BRACKETS } from './parameter-defaults';
import { parseDuration, formatDuration, projectMinutes } from './duration';
import { roundMoney } from './money';

describe('motor de cálculo reverso', () => {
  for (const vector of HOLERITE_VECTORS) {
    it(`reproduz o holerite ${vector.id} (${vector.competency})`, () => {
      const result = calculatePayroll(vector.parameters, vector.time);

      expect(result.gross).toBeCloseTo(vector.expected.gross, 2);
      expect(result.discounts).toBeCloseTo(vector.expected.discounts, 2);
      expect(result.net).toBeCloseTo(vector.expected.net, 2);
      expect(result.inssBase).toBeCloseTo(vector.expected.inssBase, 2);
      expect(result.fgtsBase).toBeCloseTo(vector.expected.inssBase, 2);
      expect(result.fgtsAmount).toBeCloseTo(vector.expected.fgts, 2);
      expect(amountOf(result, 'INSS')).toBeCloseTo(vector.expected.inss, 2);

      if (vector.expected.baseSalary !== undefined) {
        expect(result.baseSalary).toBeCloseTo(vector.expected.baseSalary, 2);
      }
      if (vector.expected.hourlyRate !== undefined) {
        expect(result.hourlyRate).toBeCloseTo(vector.expected.hourlyRate, 5);
      }
      if (vector.expected.late !== undefined) expect(amountOf(result, 'ATRASO')).toBeCloseTo(vector.expected.late, 2);
      if (vector.expected.overtime !== undefined) expect(amountOf(result, 'HE_100')).toBeCloseTo(vector.expected.overtime, 2);
      if (vector.expected.dsr !== undefined) expect(amountOf(result, 'DSR_HE')).toBeCloseTo(vector.expected.dsr, 2);
    });
  }

  it('trunca por faixa, não apenas o total', () => {
    const october = progressiveContribution(1711.99, OBSERVED_INSS_BRACKETS);
    expect(october.amount).toBe(129.75);
    expect(october.trace).toEqual(['1.621,00 × 7.5% = 121,57', '90,99 × 9% = 8,18']);
  });

  it('avisa quando a base passa da última faixa cadastrada', () => {
    const result = progressiveContribution(3200, OBSERVED_INSS_BRACKETS);
    expect(result.exceedsTable).toBeTrue();
    expect(result.highestLimit).toBe(2902.84);
  });

  it('não presume base de IRRF e sinaliza pendência', () => {
    const vector = HOLERITE_VECTORS[2];
    const result = calculatePayroll(vector.parameters, vector.time);
    expect(result.irrfBase).toBeNull();
    expect(result.warnings.some((w) => w.code === 'irrf_pending')).toBeTrue();
  });

  it('separa atraso apurado de atraso projetado', () => {
    const vector = HOLERITE_VECTORS[2];
    const result = calculatePayroll(
      { ...vector.parameters },
      { ...vector.time!, projectedLateMinutes: projectMinutes(80, 20, 1) },
    );
    expect(amountOf(result, 'ATRASO')).toBe(12.01);
    expect(amountOf(result, 'ATRASO_PROJ')).toBeGreaterThan(0);
    expect(result.warnings.some((w) => w.code === 'projection')).toBeTrue();
  });

  it('mantém FGTS como informativo, fora dos descontos', () => {
    const vector = HOLERITE_VECTORS[1];
    const result = calculatePayroll(vector.parameters, vector.time);
    const fgts = result.items.find((i) => i.code === 'FGTS');
    expect(fgts?.nature).toBe('informative');
    expect(result.discounts).not.toBeCloseTo(result.discounts + (fgts?.amount ?? 0), 2);
  });
});

describe('durações e dinheiro', () => {
  it('converte HH:MM em minutos inteiros', () => {
    expect(parseDuration('17:13')).toBe(1033);
    expect(parseDuration('01:20')).toBe(80);
    expect(parseDuration('13:41')).toBe(821);
    expect(parseDuration('07:12:00')).toBe(432);
    expect(parseDuration('')).toBeNull();
    expect(formatDuration(1033)).toBe('17:13');
  });

  it('trunca e arredonda centavos de forma explícita', () => {
    expect(roundMoney(136.9592, 'truncate')).toBe(136.95);
    expect(roundMoney(136.9592, 'round')).toBe(136.96);
    expect(roundMoney(121.575, 'truncate')).toBe(121.57);
    expect(roundMoney(864.5333, 'round')).toBe(864.53);
  });
});

function amountOf(result: ReturnType<typeof calculatePayroll>, code: string): number {
  return result.items.find((i) => i.code === code)?.amount ?? 0;
}
