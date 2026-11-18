/** Calendário do ciclo de apuração: dias úteis, domingos e limites da competência. */

export interface MonthBounds {
  startsOn: string;
  endsOn: string;
  businessDays: number;
  sundays: number;
}

export function competencyOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function monthBounds(competency: string): MonthBounds {
  const [year, month] = competency.split('-').map(Number);
  const first = new Date(Date.UTC(year, (month ?? 1) - 1, 1));
  const last = new Date(Date.UTC(year, month ?? 1, 0));
  let businessDays = 0;
  let sundays = 0;

  for (let cursor = new Date(first); cursor <= last; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const day = cursor.getUTCDay();
    if (day === 0) sundays += 1;
    if (day !== 0 && day !== 6) businessDays += 1;
  }

  return { startsOn: iso(first), endsOn: iso(last), businessDays, sundays };
}

/** Feriados nacionais fixos — os móveis e municipais ficam como cadastro editável. */
const FIXED_NATIONAL_HOLIDAYS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '12-25', '11-15', '12-20'];

export function isFixedHoliday(date: Date): boolean {
  const key = `${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  return FIXED_NATIONAL_HOLIDAYS.includes(key);
}

export function businessDaysBetween(startsOn: string, endsOn: string): number {
  const start = new Date(`${startsOn}T00:00:00Z`);
  const end = new Date(`${endsOn}T00:00:00Z`);
  let total = 0;
  for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6 && !isFixedHoliday(cursor)) total += 1;
  }
  return total;
}

export function countWeekday(startsOn: string, endsOn: string, weekday: number): number {
  const start = new Date(`${startsOn}T00:00:00Z`);
  const end = new Date(`${endsOn}T00:00:00Z`);
  let total = 0;
  for (let cursor = new Date(start); cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    if (cursor.getUTCDay() === weekday) total += 1;
  }
  return total;
}

export function todayCompetency(): string {
  return competencyOf(new Date());
}

export function shiftCompetency(competency: string, months: number): string {
  const [year, month] = competency.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return competencyOf(date);
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}
