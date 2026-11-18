/**
 * O banco conversa em snake_case, o app em camelCase.
 * A conversão é automática e simétrica: uma coluna nova no SQL aparece no modelo sem mapper manual.
 */

export type Row = Record<string, unknown>;

export function toCamel<T>(row: Row | null | undefined): T | null {
  if (!row) return null;
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    out[camelKey(key)] = value;
  }
  return out as T;
}

export function toCamelList<T>(rows: Row[] | null | undefined): T[] {
  return (rows ?? []).map((row) => toCamel<T>(row)!);
}

export function toSnake(entity: Record<string, unknown>): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(entity)) {
    if (value === undefined) continue;
    out[snakeKey(key)] = value;
  }
  return out;
}

function camelKey(key: string): string {
  return key.replace(/_([a-z0-9])/g, (_, char: string) => char.toUpperCase());
}

function snakeKey(key: string): string {
  return key.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
}
