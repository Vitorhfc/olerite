import type { InssBracket, ParameterSet, PayrollParameters, ParameterOrigin } from '../domain/models';
import { OBSERVED_PARAMETERS } from './parameter-defaults';
import { roundMoney, type MoneyRounding } from './money';

/**
 * Motor de cálculo reverso.
 *
 * As fórmulas abaixo são as que reproduzem os três holerites analisados
 * (ago/set-out 2026). Nada aqui deve ser tratado como regra oficial da empresa:
 * cada premissa entra como parâmetro editável e sai rastreável em `items` e `trace`.
 */

export interface TimeSummary {
  lateMinutes: number;
  absenceMinutes: number;
  projectedLateMinutes: number;
  overtimes: { label: string; minutes: number; multiplier: number; appliesDsr: boolean }[];
  dsrSundays: number;
  dsrBusinessDays: number;
}

export interface PayrollCalculation {
  hourlyRate: number;
  baseSalary: number;
  isProportional: boolean;
  dsrFactor: number | null;
  items: CalculationItem[];
  gross: number;
  discounts: number;
  net: number;
  inssBase: number;
  irrfBase: number | null;
  fgtsBase: number;
  fgtsAmount: number;
  warnings: CalculationWarning[];
  trace: string[];
}

export interface CalculationItem {
  code: string;
  description: string;
  nature: 'earning' | 'deduction' | 'informative';
  amount: number;
  quantityLabel?: string;
  rule: string;
  origin: ParameterOrigin;
}

export interface CalculationWarning {
  code: 'inss_table_incomplete' | 'irrf_pending' | 'dsr_pending' | 'proportionality' | 'projection' | 'adjustment';
  message: string;
}

const INCIDENCE = {
  salary: { inss: true, irrf: true, fgts: true },
  earning: { inss: true, irrf: true, fgts: true },
  late: { inss: true, irrf: true, fgts: true },
  exempt: { inss: false, irrf: false, fgts: false },
};

export function calculatePayroll(
  params: PayrollParameters,
  time?: TimeSummary | null,
  adjustments?: Record<string, number>,
): PayrollCalculation {
  const items: CalculationItem[] = [];
  const trace: string[] = [];
  const warnings: CalculationWarning[] = [];

  const divisor = params.proportionalityDivisor || 30;
  const payableDays = params.payableDays ?? divisor;
  const isProportional = payableDays < divisor;

  // 1-2. Salário-base proporcional quando o mês é parcial.
  const baseSalary = round(isProportional ? (params.monthlySalary / divisor) * payableDays : params.monthlySalary);
  trace.push(
    isProportional
      ? `Salário proporcional: ${money(params.monthlySalary)} / ${divisor} × ${payableDays} = ${money(baseSalary)}`
      : `Salário integral: ${money(params.monthlySalary)}`,
  );
  items.push({
    code: 'SALARIO',
    description: isProportional ? 'Salário-base proporcional' : 'Salário-base',
    nature: 'earning',
    amount: baseSalary,
    quantityLabel: `${payableDays}/${divisor} dias`,
    rule: `salario_mensal / ${divisor} * dias_pagaveis`,
    origin: isProportional ? 'inferred' : 'receipt',
  });

  // 3. Valor-hora.
  const rateSalary = params.hourlyRateBasis === 'paid' ? baseSalary : params.monthlySalary;
  const hourlyRate = rateSalary / (params.hourDivisor || 180);
  trace.push(`Valor-hora: ${money(rateSalary)} / ${params.hourDivisor} = ${hourlyRate.toFixed(6)}`);

  const originOf = (key: keyof PayrollParameters): ParameterOrigin => params.origins?.[key] ?? 'manual';

  // 4. Desconto de atrasos (+ projeção explícita quando ligada).
  const lateMinutes = time?.lateMinutes ?? 0;
  if (lateMinutes > 0) {
    const late = round((lateMinutes / 60) * hourlyRate * params.lateMultiplier);
    trace.push(`Atrasos: ${lateMinutes} min / 60 × ${hourlyRate.toFixed(6)} × ${params.lateMultiplier} = ${money(late)}`);
    items.push({
      code: 'ATRASO',
      description: 'Desconto por atraso',
      nature: 'deduction',
      amount: late,
      quantityLabel: hhmm(lateMinutes),
      rule: `minutos / 60 * valor_hora * ${params.lateMultiplier}`,
      origin: originOf('lateMultiplier'),
    });
  }

  const projected = time?.projectedLateMinutes ?? 0;
  if (projected > 0) {
    const value = round((projected / 60) * hourlyRate * params.lateMultiplier);
    items.push({
      code: 'ATRASO_PROJ',
      description: 'Atraso projetado (estimativa)',
      nature: 'deduction',
      amount: value,
      quantityLabel: `${hhmm(projected)} estimado`,
      rule: 'média por dia útil × dias úteis restantes',
      origin: 'inferred',
    });
    warnings.push({
      code: 'projection',
      message: `${hhmm(projected)} de atraso são projeção, não ponto apurado. A projeção está desligada por padrão.`,
    });
  }

  // 5. Horas extras por multiplicador.
  const dsrBaseTotal = { value: 0 };
  for (const entry of time?.overtimes ?? []) {
    if (entry.minutes <= 0) continue;
    const value = round((entry.minutes / 60) * hourlyRate * entry.multiplier);
    if (entry.appliesDsr) dsrBaseTotal.value = round(dsrBaseTotal.value + value);
    trace.push(
      `HE ${additionalPercent(entry.multiplier)}: ${entry.minutes} min / 60 × ${hourlyRate.toFixed(6)} × ${entry.multiplier} = ${money(value)}`,
    );
    items.push({
      code: `HE_${Math.round((entry.multiplier - 1) * 100)}`,
      description: entry.label,
      nature: 'earning',
      amount: value,
      quantityLabel: hhmm(entry.minutes),
      rule: `minutos / 60 * valor_hora * ${entry.multiplier}`,
      origin: 'inferred',
    });
  }

  // 6. DSR sobre hora extra.
  const calendarFactor = time && time.dsrBusinessDays > 0 ? time.dsrSundays / time.dsrBusinessDays : null;
  const dsrFactor = params.dsrMode === 'calendar' ? calendarFactor : params.dsrFactor;
  if (dsrBaseTotal.value > 0) {
    if (dsrFactor === null || dsrFactor === undefined) {
      warnings.push({
        code: 'dsr_pending',
        message: 'Há hora extra com DSR, mas nenhum fator definido. Informe o fator ou ligue o modo calendário.',
      });
    } else {
      const dsr = round(dsrBaseTotal.value * dsrFactor);
      trace.push(`DSR sobre HE: ${money(dsrBaseTotal.value)} × ${dsrFactor.toFixed(6)} = ${money(dsr)}`);
      items.push({
        code: 'DSR_HE',
        description: 'DSR sobre hora extra',
        nature: 'earning',
        amount: dsr,
        quantityLabel: `fator ${dsrFactor.toFixed(4)}`,
        rule: params.dsrMode === 'calendar' ? 'domingos_do_ciclo / dias_uteis_do_ciclo' : `valor_hora_extra * ${dsrFactor}`,
        origin: params.dsrMode === 'calendar' ? 'inferred' : originOf('dsrFactor'),
      });
    }
  }

  // 7. Bônus e demais vencimentos lançados por competência.
  if (params.bonusAmount) {
    items.push(item('BONUS', 'Bônus', 'earning', params.bonusAmount, originOf('bonusAmount'), 'lançamento por competência'));
    trace.push(`Bônus: ${money(params.bonusAmount)}`);
  }
  if (params.vrReimbursement) {
    items.push(item('VR_EMP', 'Vale-refeição (patronal)', 'earning', params.vrReimbursement, originOf('vrReimbursement'), 'lançamento por competência'));
  }
  for (const extra of params.otherEarnings ?? []) {
    items.push(item(extra.code, extra.description, 'earning', extra.amount, 'manual', 'vencimento manual'));
  }

  const gross = round(items.filter((i) => i.nature === 'earning').reduce((a, i) => a + i.amount, 0));
  trace.push(`Total de vencimentos: ${money(gross)}`);

  // 8. Base de INSS = vencimentos que compõem a base, menos descontos que a reduzem.
  const inssEarnings = items
    .filter((i) => i.nature === 'earning' && inssIncludes(i.code))
    .reduce((a, i) => a + i.amount, 0);
  const inssReductions = items
    .filter((i) => i.nature === 'deduction' && inssIncludes(i.code))
    .reduce((a, i) => a + i.amount, 0);
  const inssBase = round(inssEarnings - inssReductions);
  trace.push(`Base de INSS: ${money(inssBase)}`);

  // 9. INSS progressivo, truncando por faixa (é o que reproduz os três recibos).
  const inss = progressiveContribution(inssBase, params.inssBrackets);
  if (inss.amount > 0) {
    items.push({
      code: 'INSS',
      description: 'INSS',
      nature: 'deduction',
      amount: inss.amount,
      quantityLabel: `base ${money(inssBase)}`,
      rule: inss.trace.join(' + '),
      origin: originOf('inssBrackets'),
    });
    trace.push(`INSS: ${money(inss.amount)} (${inss.trace.join(' + ')})`);
  }
  if (inss.exceedsTable) {
    warnings.push({
      code: 'inss_table_incomplete',
      message: `A base ${money(inssBase)} ultrapassa a última faixa cadastrada (${money(inss.highestLimit)}). Confirme as faixas seguintes antes de fechar a folha.`,
    });
  }

  // 10. VT percentual sobre o salário pago e VR informado por competência.
  if (params.vtPercent) {
    const vt = roundTo(baseSalary * (params.vtPercent / 100), params.vtRounding);
    items.push({
      code: 'VT',
      description: 'Vale-transporte',
      nature: 'deduction',
      amount: vt,
      quantityLabel: `${params.vtPercent}%`,
      rule: `salario_pago * ${params.vtPercent}%`,
      origin: originOf('vtPercent'),
    });
    trace.push(`VT: ${money(baseSalary)} × ${params.vtPercent}% = ${money(vt)}`);
  }
  if (params.vrAmount) {
    items.push(item('VR', 'Vale-refeição', 'deduction', params.vrAmount, originOf('vrAmount'), 'valor informado por competência — fórmula ainda desconhecida'));
    trace.push(`VR: ${money(params.vrAmount)}`);
  }

  // 11. IRRF permanece importado: os recibos não permitem deduzir a fórmula da base.
  if (params.irrfAmount) {
    items.push(item('IRRF', 'Imposto de renda retido', 'deduction', params.irrfAmount, originOf('irrfAmount'), 'valor informado — fórmula da base pendente'));
  }
  if (params.irrfBase !== null && params.irrfBase !== undefined) {
    items.push(item('IRRF_BASE', 'Base de cálculo IRRF', 'informative', params.irrfBase, originOf('irrfBase'), 'base importada do recibo'));
  } else if (gross > 0) {
    warnings.push({
      code: 'irrf_pending',
      message: 'Base de IRRF não informada. A fórmula não é dedutível dos recibos analisados, então nada é presumido.',
    });
  }
  for (const extra of params.otherDeductions ?? []) {
    items.push(item(extra.code, extra.description, 'deduction', extra.amount, 'manual', 'desconto manual'));
  }

  // 12. FGTS como informação/encargo — nunca entra nos descontos do funcionário.
  const fgtsBase = inssBase;
  const fgtsAmount = params.fgtsPercent ? roundTo(fgtsBase * (params.fgtsPercent / 100), params.fgtsRounding) : 0;
  if (fgtsAmount > 0) {
    items.push({
      code: 'FGTS',
      description: 'FGTS do mês (informativo)',
      nature: 'informative',
      amount: fgtsAmount,
      quantityLabel: `base ${money(fgtsBase)}`,
      rule: `base_fgts * ${params.fgtsPercent}%`,
      origin: originOf('fgtsPercent'),
    });
    trace.push(`FGTS: ${money(fgtsBase)} × ${params.fgtsPercent}% = ${money(fgtsAmount)}`);
  }

  // 13. Ajuste manual do RH: substitui o valor da rubrica calculada e fica marcado no histórico.
  const touchedBaseForming = applyAdjustments(items, adjustments, trace);
  if (touchedBaseForming) {
    warnings.push({
      code: 'adjustment',
      message:
        'Rubrica que compõe a base foi ajustada manualmente. INSS e FGTS mantêm o valor calculado sobre a base apurada — confira antes de fechar.',
    });
  }

  const totalGross = round(items.filter((i) => i.nature === 'earning').reduce((a, i) => a + i.amount, 0));
  const totalDiscounts = round(items.filter((i) => i.nature === 'deduction').reduce((a, i) => a + i.amount, 0));
  const net = round(totalGross - totalDiscounts);
  trace.push(`Totais: vencimentos ${money(totalGross)} · descontos ${money(totalDiscounts)} · líquido ${money(net)}`);

  if (isProportional) {
    warnings.push({
      code: 'proportionality',
      message: `Competência proporcional (${payableDays}/${divisor} dias). O divisor 30 é inferido de um único recibo; confirme a regra de dias pagáveis.`,
    });
  }

  return {
    hourlyRate,
    baseSalary,
    isProportional,
    dsrFactor,
    items,
    gross: totalGross,
    discounts: totalDiscounts,
    net,
    inssBase,
    irrfBase: params.irrfBase ?? null,
    fgtsBase,
    fgtsAmount,
    warnings,
    trace,
  };
}

/**
 * Aplica correções manuais por código de rubrica.
 * Retorna true quando algum ajuste atinge uma rubrica que compõe a base de INSS/FGTS.
 */
function applyAdjustments(
  items: CalculationItem[],
  adjustments: Record<string, number> | undefined,
  trace: string[],
): boolean {
  if (!adjustments) return false;
  let touchedBase = false;
  for (const [code, amount] of Object.entries(adjustments)) {
    const target = items.find((i) => i.code === code);
    if (!target || !Number.isFinite(amount)) continue;
    trace.push(`Ajuste manual ${code}: ${money(target.amount)} → ${money(amount)}`);
    target.amount = roundMoney(amount, 'round');
    target.origin = 'manual';
    target.rule = `${target.rule} · corrigido manualmente`;
    if (target.nature !== 'informative' && inssIncludes(code)) touchedBase = true;
  }
  return touchedBase;
}

interface ProgressiveResult {
  amount: number;
  trace: string[];
  exceedsTable: boolean;
  highestLimit: number;
}

export function progressiveContribution(base: number, brackets: InssBracket[]): ProgressiveResult {
  const sorted = [...brackets].sort((a, b) => a.from - b.from);
  let amount = 0;
  const trace: string[] = [];
  let covered = 0;

  for (const bracket of sorted) {
    const to = bracket.to ?? Infinity;
    if (base <= bracket.from) continue;
    const slice = Math.min(base, to) - bracket.from;
    const value = roundTo(slice * (bracket.rate / 100), bracket.rounding);
    amount = round(amount + value);
    trace.push(`${money(slice)} × ${bracket.rate}% = ${money(value)}`);
    covered = Math.max(covered, to);
  }

  const highestLimit = sorted.length ? (sorted[sorted.length - 1].to ?? Infinity) : 0;
  return { amount, trace, exceedsTable: Number.isFinite(highestLimit) && base > highestLimit, highestLimit };
}

/** Rubricas que compõem a base de INSS nos recibos observados. Incidência é parametrizável por rubrica. */
function inssIncludes(code: string): boolean {
  if (code.startsWith('HE_') || code === 'DSR_HE' || code === 'SALARIO' || code === 'BONUS' || code === 'ATRASO') return true;
  return code === 'AFAST_PREV';
}

function item(
  code: string,
  description: string,
  nature: CalculationItem['nature'],
  amount: number,
  origin: ParameterOrigin,
  rule: string,
): CalculationItem {
  return { code, description, nature, amount: round(amount), rule, origin };
}

function round(value: number): number {
  return roundMoney(value, 'round');
}

function roundTo(value: number, mode: MoneyRounding): number {
  return roundMoney(value, mode);
}

/** O holerite mostra o adicional ("100%"), não o multiplicador ("2"). */
function additionalPercent(multiplier: number): string {
  return `${Math.round((multiplier - 1) * 100)}%`;
}

function money(value: number): string {
  return value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function hhmm(minutes: number): string {
  const h = Math.floor(Math.abs(minutes) / 60);
  const m = Math.abs(minutes) % 60;
  return `${minutes < 0 ? '-' : ''}${h}:${m.toString().padStart(2, '0')}`;
}

/**
 * Resolve parâmetros aplicando os conjuntos válidos para a competência em ordem de prioridade:
 * empresa → projeto → funcionário → alocação, e depois pelo campo `priority`.
 * O último conjunto que define a chave é o que vale.
 */
export function resolveParameters(competency: string, sets: ParameterSet[]): PayrollParameters {
  let merged: PayrollParameters = structuredClone(OBSERVED_PARAMETERS);
  for (const set of orderedSets(competency, sets)) {
    merged = { ...merged, ...(set.overrides as Partial<PayrollParameters>) };
    merged.origins = { ...(merged.origins ?? {}), ...(set.origins ?? {}) };
  }
  return merged;
}

/**
 * Ordem única de mesclagem — a tela de regras usa esta mesma função para dizer quem venceu.
 * O desempate por nome é intencional: sem ele, dois conjuntos de mesmo escopo e prioridade
 * dependeriam da ordem que o PostgREST devolver, e o valor resolvido deixaria de ser reprodutível.
 */
export function orderedSets(competency: string, sets: ParameterSet[]): ParameterSet[] {
  const scopeWeight: Record<string, number> = { company: 0, project: 1, employee: 2, assignment: 3 };
  return sets
    .filter((set) => setAppliesTo(set, competency))
    .sort(
      (a, b) =>
        (scopeWeight[a.scope] ?? 0) - (scopeWeight[b.scope] ?? 0) ||
        a.priority - b.priority ||
        a.name.localeCompare(b.name),
    );
}

/**
 * Para cada chave sobrescrita, qual conjunto definiu o valor final.
 * Sem isso a tela teria que adivinhar a procedência — e a procedência é o produto.
 */
export function parameterSources(
  competency: string,
  sets: ParameterSet[],
): Partial<Record<keyof PayrollParameters, ParameterSet>> {
  const sources: Partial<Record<keyof PayrollParameters, ParameterSet>> = {};
  for (const set of orderedSets(competency, sets)) {
    for (const key of Object.keys(set.overrides ?? {})) {
      sources[key as keyof PayrollParameters] = set;
    }
  }
  return sources;
}

/** Valor e origem que efetivamente entram no cálculo, junto de quem os definiu. */
export function parameterProvenance(competency: string, sets: ParameterSet[]) {
  const resolved = resolveParameters(competency, sets);
  const sources = parameterSources(competency, sets);
  return (Object.keys(resolved) as (keyof PayrollParameters)[])
    .filter((key) => key !== 'origins')
    .map((key) => ({
      key,
      value: resolved[key],
      origin: resolved.origins?.[key] ?? 'manual',
      set: sources[key] ?? null,
    }));
}

/** Conjuntos que se aplicam a um funcionário dentro de um projeto. */
export function collectParameters(
  competency: string,
  sets: ParameterSet[],
  scopes: { projectId?: string; employeeId?: string; assignmentId?: string },
): ParameterSet[] {
  return sets.filter((set) => {
    if (set.scope === 'company') return true;
    if (set.scope === 'project') return set.scopeId === scopes.projectId;
    if (set.scope === 'employee') return set.scopeId === scopes.employeeId;
    return set.scopeId === scopes.assignmentId;
  });
}

/** Vigência do conjunto pela competência (`AAAA-MM` compara como texto de propósito). */
export function setAppliesTo(set: ParameterSet, competency: string): boolean {
  if (set.competencyFrom && competency < set.competencyFrom) return false;
  if (set.competencyTo && competency > set.competencyTo) return false;
  return true;
}

export const PAYROLL_STEPS = [
  'Obter salário-base e parâmetros vigentes',
  'Calcular salário proporcional, se aplicável',
  'Converter atrasos e horas extras em minutos',
  'Calcular desconto de atrasos',
  'Calcular horas extras por multiplicador',
  'Calcular DSR sobre horas extras',
  'Somar vencimentos',
  'Determinar base de INSS pela incidência dos eventos',
  'Calcular INSS por faixa',
  'Calcular ou importar VR e VT',
  'Somar descontos',
  'Calcular líquido',
  'Calcular bases informativas (FGTS, IRRF)',
];

export const INCIDENCE_PRESETS = INCIDENCE;
