/**
 * Durações são armazenadas em minutos inteiros (decisão registrada no documento de regras:
 * minutos evitam erro de acumulação binária dos decimais de hora).
 */

export interface HhMm {
  hours: number;
  minutes: number;
}

/** Aceita "17:13", "17:13:00", "17h13", "1033" (minutos) e número de minutos. */
export function parseDuration(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value) : null;
  }

  const raw = value.toString().trim().replace(',', '.');
  if (raw === '') return null;

  const parts = raw.split(/[:hH]/).map((p) => p.trim());
  if (parts.length >= 2) {
    const hours = Number(parts[0]);
    const minutes = Number(parts[1]);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
    const sign = hours < 0 || raw.startsWith('-') ? -1 : 1;
    return sign * (Math.abs(hours) * 60 + minutes);
  }

  const asNumber = Number(raw);
  if (!Number.isFinite(asNumber)) return null;

  // "8.5" escrito como decimal de horas continua sendo horas.
  return raw.includes('.') ? Math.round(asNumber * 60) : Math.round(asNumber);
}

export function formatDuration(totalMinutes: number | null | undefined): string {
  if (totalMinutes === null || totalMinutes === undefined || !Number.isFinite(totalMinutes)) return '—';
  const sign = totalMinutes < 0 ? '-' : '';
  const abs = Math.abs(Math.round(totalMinutes));
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return `${sign}${hours}:${minutes.toString().padStart(2, '0')}`;
}

export function splitDuration(totalMinutes: number): HhMm {
  const abs = Math.abs(Math.round(totalMinutes));
  return { hours: Math.floor(abs / 60), minutes: abs % 60 };
}

export function minutesToHours(totalMinutes: number): number {
  return totalMinutes / 60;
}

/**
 * Projeção de atraso quando o espelho fecha antes do fim do ciclo.
 * Estimativa explícita: o resultado nunca é tratado como ponto apurado.
 */
export function projectMinutes(elapsedMinutes: number, elapsedBusinessDays: number, remainingBusinessDays: number): number {
  if (elapsedBusinessDays <= 0 || remainingBusinessDays <= 0) return 0;
  return Math.round((elapsedMinutes / elapsedBusinessDays) * remainingBusinessDays);
}
