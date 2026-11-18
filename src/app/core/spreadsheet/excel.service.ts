import { Injectable } from '@angular/core';
import * as XLSX from 'xlsx';
import { parseDuration } from '../payroll/duration';

export type CellKind = 'text' | 'number' | 'money' | 'duration' | 'date' | 'boolean';

export interface SheetColumn {
  key: string;
  label: string;
  kind?: CellKind;
  width?: number;
}

export interface SheetSpec {
  name: string;
  columns: SheetColumn[];
  rows: Record<string, unknown>[];
  /** Linha de observação escrita acima do cabeçalho, para não perder o contexto das regras. */
  note?: string;
}

export interface WorkbookSpec {
  filename: string;
  sheets: SheetSpec[];
}

export interface ParsedSheet {
  name: string;
  rows: unknown[][];
}

export interface ParsedWorkbook {
  filename: string;
  sheets: ParsedSheet[];
}

export interface MappingResult<T> {
  records: T[];
  /** Linha usada como cabeçalho — a planilha da equipe costuma ter título e observação acima. */
  headerRow: number;
  /** Coluna do sistema e rótulo da planilha que casaram, na ordem das colunas. É o que a tela mostra no mapeamento. */
  matched: { key: string; label: string }[];
  /** Rótulos da planilha que não casa com nenhuma coluna conhecida. */
  unmatched: string[];
  /** Rótulos obrigatórios ausentes. */
  missing: string[];
  errors: { row: number; message: string }[];
}

const MONEY = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

@Injectable({ providedIn: 'root' })
export class ExcelService {
  /** Gera o .xlsx no navegador e dispara o download. */
  export(spec: WorkbookSpec): void {
    const workbook = XLSX.utils.book_new();
    for (const sheet of spec.sheets) {
      const headerRow = sheet.columns.map((column) => column.label);
      const body = sheet.rows.map((row) =>
        sheet.columns.map((column) => this.toCell(row[column.key], column.kind)),
      );
      const aoa = [sheet.note ? [sheet.note] : null, headerRow, ...body].filter((entry): entry is unknown[] => entry !== null);
      const worksheet = XLSX.utils.aoa_to_sheet(aoa);
      worksheet['!cols'] = sheet.columns.map((column) => ({ wch: column.width ?? Math.max(12, column.label.length + 4) }));
      XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name.slice(0, 31));
    }
    const output = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    this.download(new Blob([output], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), spec.filename);
  }

  async read(file: File): Promise<ParsedWorkbook> {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
    return {
      filename: file.name,
      sheets: workbook.SheetNames.map((name) => ({
        name,
        rows: XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, defval: null, blankrows: false }),
      })),
    };
  }

  /**
   * Casa as linhas da planilha com as colunas do sistema comparando rótulos normalizados.
   * É isso que permite manter o cabeçalho que a equipe já usa no Excel.
   */
  map<T>(sheet: ParsedSheet, columns: SheetColumn[], mapRow: (get: (key: string) => unknown, row: unknown[]) => T, options?: { headerRow?: number; required?: string[] }): MappingResult<T> {
    const headerRow = options?.headerRow ?? this.detectHeaderRow(sheet.rows, columns);
    const header = (sheet.rows[headerRow] ?? []).map((cell) => normalizeHeader(String(cell ?? '')));
    const index = new Map<string, number>();
    const matchedColumns: { key: string; label: string }[] = [];
    const taken = new Set<number>();
    for (const column of columns) {
      const label = normalizeHeader(column.label);
      if (label === '') continue;
      const position = header.findIndex((cell, cellIndex) => cell === label && !taken.has(cellIndex));
      if (position < 0) continue;
      /** Uma célula de cabeçalho pertence a uma única coluna: duas colunas homônimas não casam duas vezes. */
      taken.add(position);
      index.set(column.key, position);
      matchedColumns.push({ key: column.key, label: column.label });
    }

    const known = new Set(columns.map((column) => normalizeHeader(column.label)));
    const unmatched = header.filter((label, position) => label && !known.has(label) && !taken.has(position));
    const required = options?.required ?? [];
    const missing = columns.filter((column) => required.includes(column.key) && !index.has(column.key)).map((column) => column.label);

    const errors: { row: number; message: string }[] = [];
    const records: T[] = [];
    sheet.rows.slice(headerRow + 1).forEach((row, offset) => {
      if (!row.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== '')) return;
      const get = (key: string): unknown => {
        const position = index.get(key);
        return position === undefined ? null : row[position];
      };
      try {
        records.push(mapRow(get, row));
      } catch (err) {
        errors.push({ row: headerRow + offset + 2, message: err instanceof Error ? err.message : 'linha inválida' });
      }
    });

    return { records, headerRow, matched: matchedColumns, unmatched, missing, errors };
  }

  private detectHeaderRow(rows: unknown[][], columns: SheetColumn[]): number {
    const labels = new Set(columns.map((column) => normalizeHeader(column.label)));
    for (let i = 0; i < Math.min(rows.length, 12); i += 1) {
      const hits = (rows[i] ?? []).filter((cell) => labels.has(normalizeHeader(String(cell ?? '')))).length;
      if (hits >= Math.max(2, Math.ceil(columns.length / 3))) return i;
    }
    return 0;
  }

  private toCell(value: unknown, kind: CellKind | undefined): unknown {
    if (value === null || value === undefined) return null;
    switch (kind) {
      case 'money':
        return Number(value);
      case 'number':
        return Number(value);
      case 'boolean':
        return value ? 'sim' : 'não';
      case 'duration':
        return typeof value === 'number' ? value : String(value);
      default:
        return String(value);
    }
  }

  private download(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  formatMoney(value: number): string {
    return MONEY.format(value);
  }

  /** Leitura tolerante: aceita 1.234,56 · 1234.56 · R$ 1.234,56 · 12:30 (vira minutos). */
  static toNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const raw = String(value).trim().replace(/[R$\s]/g, '');
    if (raw.includes(':')) return parseDuration(raw);
    const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  static toMinutes(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') return Math.round(value);
    const duration = parseDuration(String(value));
    if (duration !== null) return duration;
    const numeric = ExcelService.toNumber(value);
    return numeric === null ? null : Math.round(numeric);
  }

  static toText(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const text = String(value).trim();
    return text === '' ? null : text;
  }

  static toIsoDate(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    const text = String(value).trim();
    const br = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
    if (br) {
      const year = br[3].length === 2 ? `20${br[3]}` : br[3];
      return `${year}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
    }
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
}

/** Rótulo comparável: sem acento, sem caixa, sem pontuação — é o que deixa o cabeçalho do Excel tolerante. */
export function normalizeHeader(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}
