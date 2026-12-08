/**
 * Aritmética monetária do motor de cálculo.
 *
 * Os cenários de demonstração truncam centavos em vários pontos (INSS por faixa, VT, FGTS),
 * então arredondamento não pode ser presumido: todo cálculo de valor passa por um modo explícito.
 */

export type MoneyRounding = 'truncate' | 'round';

const CENT = 100;
/** Tolerância para não perder um centavo por ponto flutuante (121.575 * 100 = 12157.499999999998). */
const EPSILON = 1e-9;

export function toCents(value: number): number {
  return Math.round(value * CENT + Math.sign(value) * EPSILON);
}

export function roundMoney(value: number, mode: MoneyRounding = 'round'): number {
  if (!Number.isFinite(value)) return 0;
  const cents = mode === 'truncate' ? truncateCents(value) : toCents(value);
  return cents / CENT;
}

/**
 * Truncamento em centavos, protegido do ruído de ponto flutuante.
 * 97,26 × 100 é 9726.000000000002: sem o guarda, truncaria para 9725.
 */
function truncateCents(value: number): number {
  const scaled = value * CENT;
  const nearest = Math.round(scaled);
  if (Math.abs(scaled - nearest) < EPSILON) return nearest;
  return Math.trunc(scaled);
}

/** Soma em centavos para acumular sem erro de ponto flutuante. */
export function sumMoney(values: number[], mode: MoneyRounding = 'round'): number {
  const cents = values.reduce((acc, v) => acc + toCents(v), 0);
  return cents / CENT;
}

export function percent(base: number, rate: number, mode: MoneyRounding = 'round'): number {
  return roundMoney(base * (rate / 100), mode);
}

export function isMoney(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
