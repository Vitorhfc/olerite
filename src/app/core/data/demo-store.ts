import { Injectable } from '@angular/core';
import type { PayrollItem } from '../domain/models';
import { buildDemoDb, itemId, type Db, type TableKey } from './demo-seed';

export type { Db, TableKey } from './demo-seed';
export { buildDemoDb, emptyDb } from './demo-seed';

/** Camada de escrita do modo demo: mesma interface do Supabase, estado em memória. */
@Injectable({ providedIn: 'root' })
export class DemoStore {
  private db: Db = buildDemoDb();

  snapshot(): Db {
    return structuredClone(this.db);
  }

  reset(): void {
    this.db = buildDemoDb();
  }

  upsert<K extends TableKey>(table: K, entity: Db[K][number]): void {
    const list = this.db[table] as { id: string }[];
    const row = entity as { id: string };
    if (!row.id) row.id = crypto.randomUUID();
    const index = list.findIndex((item) => item.id === row.id);
    if (index >= 0) list[index] = row;
    else list.push(row);
  }

  bulkUpsert<K extends TableKey>(table: K, entities: Db[K]): void {
    for (const entity of entities) this.upsert(table, entity);
  }

  remove(table: TableKey, id: string): void {
    if (table === 'runs') {
      this.db.runs = this.db.runs.filter((run) => run.id !== id);
      const lineIds = new Set(this.db.lines.filter((line) => line.runId === id).map((line) => line.id));
      this.db.lines = this.db.lines.filter((line) => line.runId !== id);
      this.db.items = this.db.items.filter((item) => !item.lineId || !lineIds.has(item.lineId));
      return;
    }
    if (table === 'lines') {
      this.db.lines = this.db.lines.filter((line) => line.id !== id);
      this.db.items = this.db.items.filter((item) => item.lineId !== id);
      return;
    }
    const list = this.db[table] as { id: string }[];
    const index = list.findIndex((item) => item.id === id);
    if (index >= 0) list.splice(index, 1);
  }

  /** Grava as rubricas calculadas de uma linha (recálculo substitui o conjunto anterior). */
  replaceItems(lineId: string, items: PayrollItem[]): void {
    this.db.items = this.db.items.filter((item) => item.lineId !== lineId);
    this.db.items.push(...items.map((item, index) => ({ ...item, lineId, id: itemId(lineId, index) })));
  }
}
