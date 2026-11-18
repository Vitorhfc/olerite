import { Pipe, PipeTransform } from '@angular/core';
import { formatDuration } from '../../core/payroll/duration';

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const NUMBER = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];

@Pipe({ name: 'brl' })
export class BrlPipe implements PipeTransform {
  transform(value: number | null | undefined, withSymbol = true): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return withSymbol ? BRL.format(value) : NUMBER.format(value);
  }
}

@Pipe({ name: 'hhmm' })
export class HhmmPipe implements PipeTransform {
  transform(value: number | null | undefined): string {
    return formatDuration(value);
  }
}

@Pipe({ name: 'competency' })
export class CompetencyPipe implements PipeTransform {
  /** "2026-08" → "agosto/2026". */
  transform(value: string | null | undefined): string {
    if (!value) return '—';
    const [year, month] = value.split('-');
    const index = Number(month) - 1;
    return Number.isInteger(index) && index >= 0 && index < 12 ? `${MONTHS[index]}/${year}` : value;
  }
}

@Pipe({ name: 'dateBr' })
export class DateBrPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  }
}
