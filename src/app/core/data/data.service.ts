import { Injectable, computed, inject, signal } from '@angular/core';
import type { PayrollItem, PayrollLine } from '../domain/models';
import { DemoStore, emptyDb, type Db, type TableKey } from './demo-store';
import { SupabaseService } from './supabase.service';
import { toCamel, toCamelList, toSnake, type Row } from './row-mappers';

/** Chave do app → tabela do Postgres. */
const SQL_TABLE: Record<TableKey, string> = {
  companies: 'companies',
  projects: 'projects',
  employees: 'employees',
  assignments: 'assignments',
  periods: 'payroll_periods',
  timeRecords: 'time_records',
  parameterSets: 'parameter_sets',
  rubrics: 'rubric_templates',
  runs: 'payroll_runs',
  lines: 'payroll_lines',
  items: 'payroll_items',
  importJobs: 'import_jobs',
};

/** Campos montados no cliente e que não são colunas. */
const TRANSIENT: Partial<Record<TableKey, string[]>> = {
  lines: ['items'],
};

@Injectable({ providedIn: 'root' })
export class DataService {
  private readonly demo = inject(DemoStore);
  private readonly supabase = inject(SupabaseService);

  readonly db = signal<Db>(emptyDb());
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly lastSync = signal<Date | null>(null);

  readonly mode = computed(() => (this.supabase.isReady() ? 'supabase' : 'demo'));
  readonly companyId = computed(() => this.db().companies[0]?.id ?? null);

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.db.set(this.supabase.get() ? await this.loadFromSupabase() : this.demo.snapshot());
      this.lastSync.set(new Date());
    } catch (err) {
      this.error.set(describe(err));
      this.db.set(this.demo.snapshot());
    } finally {
      this.loading.set(false);
    }
  }

  async save<K extends TableKey>(table: K, entity: Db[K][number]): Promise<void> {
    const row = this.toRow(table, asEntity(entity));
    if (this.supabase.get()) {
      const { error } = await this.supabase.get()!.from(SQL_TABLE[table]).upsert(row);
      if (error) throw new Error(`${SQL_TABLE[table]}: ${error.message}`);
    } else {
      this.demo.upsert(table, entity);
    }
    this.applyLocal(table, asEntity(entity), row);
  }

  async saveMany<K extends TableKey>(table: K, entities: Db[K]): Promise<void> {
    const rows = entities.map((entity) => this.toRow(table, asEntity(entity)));
    if (this.supabase.get()) {
      const { error } = await this.supabase.get()!.from(SQL_TABLE[table]).upsert(rows);
      if (error) throw new Error(`${SQL_TABLE[table]}: ${error.message}`);
    } else {
      this.demo.bulkUpsert(table, entities);
    }
    entities.forEach((entity, index) => this.applyLocal(table, asEntity(entity), rows[index]));
  }

  async remove(table: TableKey, id: string): Promise<void> {
    if (this.supabase.get()) {
      const { error } = await this.supabase.get()!.from(SQL_TABLE[table]).delete().eq('id', id);
      if (error) throw new Error(`${SQL_TABLE[table]}: ${error.message}`);
    }
    this.demo.remove(table, id);
    this.db.update((db) => ({ ...db, [table]: (db[table] as { id: string }[]).filter((row) => row.id !== id) }) as Db);
  }

  /** Substitui as rubricas de uma linha calculada. */
  async saveLineItems(line: PayrollLine, items: PayrollItem[]): Promise<void> {
    await this.save('lines', { ...line, items: [] });
    if (this.supabase.get()) {
      const client = this.supabase.get()!;
      const { error } = await client.from('payroll_items').delete().eq('line_id', line.id);
      if (error) throw new Error(`payroll_items: ${error.message}`);
      if (items.length) {
        const rows = items.map((item, index) => ({
          ...toSnake({ ...item, id: undefined, lineId: line.id, position: index }),
        }));
        const insert = await client.from('payroll_items').insert(rows);
        if (insert.error) throw new Error(`payroll_items: ${insert.error.message}`);
      }
    } else {
      this.demo.replaceItems(line.id, items);
    }
    this.db.update((db) => ({
      ...db,
      lines: db.lines.map((row) => (row.id === line.id ? { ...row, items } : row)),
      items: [...db.items.filter((item) => item.lineId !== line.id), ...items.map((item) => ({ ...item, lineId: line.id }))],
    }));
  }

  resetDemo(): void {
    this.demo.reset();
    this.db.set(this.demo.snapshot());
  }

  private async loadFromSupabase(): Promise<Db> {
    const client = this.supabase.get()!;
    const lineRows = (await client
      .from('payroll_lines')
      .select('*, payroll_items(*)')
      .order('employee_name')
      .order('position', { foreignTable: 'payroll_items' })).data as Row[];
    const [companies, projects, employees, assignments, periods, timeRecords, parameterSets, rubrics, runs, importJobs] =
      await Promise.all([
        this.rows('companies'),
        this.rows('projects'),
        this.rows('employees'),
        this.rows('assignments'),
        this.rows('payroll_periods'),
        this.rows('time_records'),
        this.rows('parameter_sets'),
        this.rows('rubric_templates'),
        this.rows('payroll_runs'),
        this.rows('import_jobs'),
      ]);

    const items: PayrollItem[] = lineRows.flatMap(
      (row) => ((row['payroll_items'] ?? []) as Row[]).map((item) => toCamel<PayrollItem>(item)!),
    );

    return {
      companies: toCamelList<Db['companies'][number]>(companies),
      projects: toCamelList<Db['projects'][number]>(projects),
      employees: toCamelList<Db['employees'][number]>(employees),
      assignments: toCamelList<Db['assignments'][number]>(assignments),
      periods: toCamelList<Db['periods'][number]>(periods),
      timeRecords: toCamelList<Db['timeRecords'][number]>(timeRecords),
      parameterSets: toCamelList<Db['parameterSets'][number]>(parameterSets),
      rubrics: toCamelList<Db['rubrics'][number]>(rubrics),
      runs: toCamelList<Db['runs'][number]>(runs),
      importJobs: toCamelList<Db['importJobs'][number]>(importJobs),
      items,
      lines: lineRows.map((row) => {
        const { payroll_items: _nested, ...rest } = row;
        const line = toCamel<PayrollLine>(rest)!;
        return { ...line, items: items.filter((item) => item.lineId === line.id) };
      }),
    };
  }

  private async rows(table: string): Promise<Row[]> {
    const result = await this.supabase.get()!.from(table).select('*');
    if (result.error) throw new Error(`${table}: ${result.error.message}`);
    return (result.data ?? []) as Row[];
  }

  private toRow(table: TableKey, entity: Record<string, unknown>): Row {
    const clean = { ...entity };
    for (const field of TRANSIENT[table] ?? []) delete clean[field];
    if (!clean['id']) delete clean['id'];
    return toSnake(clean);
  }

  /** Espelha a escrita no estado local para a interface responder sem novo round-trip. */
  private applyLocal(table: TableKey, entity: Record<string, unknown>, row: Row): void {
    const id = (row['id'] as string) ?? (entity['id'] as string);
    this.db.update((db) => {
      const list = db[table] as unknown as Record<string, unknown>[];
      const index = list.findIndex((item) => item['id'] === id);
      const next = [...list];
      if (index >= 0) next[index] = { ...next[index], ...entity };
      else next.push({ ...entity, id });
      return { ...db, [table]: next } as Db;
    });
  }
}

function asEntity(entity: object): Record<string, unknown> {
  return entity as unknown as Record<string, unknown>;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : 'Falha ao comunicar com o Supabase.';
}
