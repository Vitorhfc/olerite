/**
 * Gera `supabase/migrations/0003_seed_demo.sql` a partir dos mesmos módulos que
 * alimentam o modo demo do app (`demo-seed.ts`) e, portanto, do mesmo motor de
 * cálculo. Assim os valores gravados no Postgres são exatamente os números que a
 * demonstração mostra — e que reproduzem os três holerites.
 *
 * Uso: npm run seed:sql
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { demoReferenceRegistration, demoReceipts } from '../src/app/core/data/demo-data';
import { buildDemoDb } from '../src/app/core/data/demo-seed';

const OUT = resolve(__dirname, '../../supabase/migrations/0003_seed_demo.sql');

type Column = [string, (row: Record<string, unknown>) => unknown];

function sql(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object') return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
  return `'${String(value).replace(/'/g, "''")}'`;
}

function table(name: string, columns: Column[], rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const header = columns.map(([column]) => column).join(', ');
  const values = rows.map((row) => `  (${columns.map(([, read]) => sql(read(row))).join(', ')})`);
  // `do update` mantém o seed reexecutável: rodar de novo volta os valores provados,
  // sem duplicar linha e sem depender de apagar tabela manualmente.
  const updates = columns
    .map(([column]) => column)
    .filter((column) => column !== 'id')
    .map((column) => `${column} = excluded.${column}`)
    .join(', ');
  return `insert into ${name} (${header}) values\n${values.join(',\n')}\non conflict (id) do update set ${updates};`;
}

/** Coluna que lê a chave em camelCase do modelo TS. */
function field(key: string, column?: string): Column {
  return [column ?? toSnake(key), (row) => row[key] ?? null];
}

function toSnake(value: string): string {
  return value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

const db = buildDemoDb();

/**
 * Portão de prova do seed: os totais gravados têm que ser os dos três recibos.
 * Os valores vêm de `demoReceipts` (o mesmo objeto gravado na linha), então não há
 * segunda cópia dos números para desalinharem. Se o motor mudar e deixar de
 * reproduzir um recibo, a geração falha aqui.
 */
function assertReceipts(): void {
  for (const [competency, receipt] of Object.entries(demoReceipts)) {
    const line = db.lines.find((row) => row.registration === demoReferenceRegistration && row.runId.includes(competency.replace('-', '')));
    if (!line) throw new Error(`Linha de ${demoReferenceRegistration} em ${competency} não gerada.`);
    if (!line.receipt) throw new Error(`Linha de ${competency} sem recibo gravado — a prova não é auditável.`);
    const expected: Record<string, number | null | undefined> = {
      gross: receipt.gross,
      discounts: receipt.discounts,
      net: receipt.net,
      inssBase: receipt.inssBase,
      fgtsAmount: receipt.fgts,
      inss: receipt.inss,
    };
    const actual: Record<string, number | null | undefined> = {
      gross: line.gross,
      discounts: line.discounts,
      net: line.net,
      inssBase: line.inssBase,
      fgtsAmount: line.fgtsAmount,
      inss: db.items.find((item) => item.lineId === line.id && item.code === 'INSS')?.amount ?? null,
    };
    for (const [key, value] of Object.entries(expected)) {
      const got = actual[key];
      if (typeof got !== 'number' || typeof value !== 'number' || Math.abs(got - value) > 0.0001) {
        throw new Error(
          `${competency} · ${key}: recibo ${value}, motor ${got}. Seed interrompido para não gravar número sem prova.`,
        );
      }
    }
  }
}

function assertUniqueIds(): void {
  for (const [name, rows] of Object.entries(db) as [string, { id?: string }[]][]) {
    const ids = rows.map((row) => row.id).filter(Boolean) as string[];
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (duplicates.length) throw new Error(`${name}: ids repetidos ${[...new Set(duplicates)]}`);
  }
}

assertReceipts();
assertUniqueIds();
const companyId = db.companies[0].id;
const projectCompany = new Map(db.projects.map((project) => [project.id, project.companyId]));
const assignmentCompany = new Map(db.assignments.map((assignment) => [assignment.id, projectCompany.get(assignment.projectId)]));
const runCompany = new Map(db.runs.map((run) => [run.id, run.projectId ? projectCompany.get(run.projectId) : null]));
const lineCompany = new Map(db.lines.map((line) => [line.id, runCompany.get(line.runId)]));

const header = `-- Olerite · 0003 — Seed da demonstração (gerado por scripts/build-seed.ts, não editar à mão)
-- Espelha src/app/core/data/demo-seed.ts: mesmos uuids, mesmos valores, mesma fórmula.
-- Os três holerites analisados (matrícula 039609, competências 2026-08/09/10) estão aqui
-- com os totais dos recibos: 735,13 · 1.555,60 · 1.429,10.

begin;

insert into companies (id, name, legal_name, tax_id, fiscal_day, hour_divisor) values
  (${sql(companyId)}, 'Vértex Serviços', 'Vértex Serviços de Contato Ltda.', '12.345.678/0001-90', 30, 180)
on conflict (id) do nothing;`;

const statements: string[] = [header];

statements.push(
  table(
    'projects',
    [field('id'), field('companyId'), field('name'), field('code'), field('description'), field('status'), field('clientName'), field('startsOn'), field('endsOn')],
    db.projects,
  ),
);

statements.push(
  table(
    'employees',
    [
      field('id'),
      field('companyId'),
      field('registration'),
      field('fullName'),
      field('roleTitle'),
      field('cpf'),
      field('admissionDate'),
      field('terminationDate'),
      field('email'),
      field('notes'),
    ],
    db.employees,
  ),
);

statements.push(
  table(
    'assignments',
    [
      field('id'),
      ['company_id', (row) => assignmentCompany.get(idOf(row)) ?? companyId],
      field('projectId'),
      field('employeeId'),
      field('startsOn'),
      field('endsOn'),
      field('isActive'),
      field('workdayLabel'),
      field('jobFunction'),
    ],
    db.assignments,
  ),
);

statements.push(
  table(
    'payroll_periods',
    [
      field('id'),
      field('companyId'),
      field('competency'),
      field('label'),
      field('startsOn'),
      field('endsOn'),
      field('closeOn'),
      field('businessDays'),
      field('sundays'),
      field('holidays'),
    ],
    db.periods,
  ),
);

statements.push(
  table(
    'time_records',
    [
      field('id'),
      ['company_id', (row) => assignmentCompany.get(idOf(row)) ?? companyId],
      field('assignmentId'),
      field('periodId'),
      field('normalMinutes'),
      field('workedMinutes'),
      field('lateMinutes'),
      field('absenceMinutes'),
      field('absenceDays'),
      field('grantedMinutes'),
      field('sickMinutes'),
      field('workedDays'),
      field('dsrSundays'),
      field('dsrBusinessDays'),
      field('overtimes'),
      field('projection'),
      field('source'),
      field('note'),
    ],
    db.timeRecords,
  ),
);

statements.push(
  table(
    'parameter_sets',
    [
      field('id'),
      field('companyId'),
      field('scope'),
      field('scopeId'),
      field('name'),
      field('competencyFrom'),
      field('competencyTo'),
      field('priority'),
      field('overrides'),
      field('origins'),
      field('notes'),
    ],
    db.parameterSets,
  ),
);

statements.push(
  table(
    'rubric_templates',
    [
      field('id'),
      field('companyId'),
      field('scope'),
      field('scopeId'),
      field('code'),
      field('description'),
      field('nature'),
      field('calcType'),
      field('amount'),
      field('percent'),
      field('incidences'),
      field('source'),
      field('orderIndex'),
      field('isActive'),
    ],
    db.rubrics,
  ),
);

statements.push(
  table(
    'payroll_runs',
    [
      field('id'),
      ['company_id', (row) => runCompany.get(idOf(row)) ?? companyId],
      field('projectId'),
      field('periodId'),
      field('competency'),
      field('status'),
      field('notes'),
      field('createdAt'),
      ['closed_at', (row) => (row['status'] === 'closed' ? row['createdAt'] : null)],
    ],
    db.runs,
  ),
);

statements.push(
  table(
    'payroll_lines',
    [
      field('id'),
      ['company_id', (row) => lineCompany.get(idOf(row)) ?? companyId],
      field('runId'),
      field('assignmentId'),
      field('employeeId'),
      field('employeeName'),
      field('registration'),
      field('roleTitle'),
      field('status'),
      field('gross'),
      field('discounts'),
      field('net'),
      field('inssBase'),
      field('irrfBase'),
      field('fgtsBase'),
      field('fgtsAmount'),
      field('adjustments'),
      field('receipt'),
      field('note'),
    ],
    db.lines,
  ),
);

/** `position` reinicia por linha: é a ordem das rubricas dentro do holerite. */
function withPositions(): Record<string, unknown>[] {
  const seen = new Map<string, number>();
  return db.items.map((item) => {
    const key = String(item.lineId);
    const position = seen.get(key) ?? 0;
    seen.set(key, position + 1);
    return { ...item, position };
  });
}

statements.push(
  table(
    'payroll_items',
    [
      field('id'),
      ['company_id', (row) => lineCompany.get(String(row['lineId'])) ?? companyId],
      field('lineId'),
      field('position'),
      field('code'),
      field('description'),
      field('nature'),
      field('quantity'),
      field('unit'),
      field('amount'),
      field('source'),
      field('rule'),
      field('editable'),
      field('incidences'),
    ],
    withPositions(),
  ),
);

statements.push(
  table(
    'import_jobs',
    [
      field('id'),
      field('companyId'),
      field('kind'),
      field('filename'),
      field('sheet'),
      field('rowCount'),
      field('okCount'),
      field('errorCount'),
      field('status'),
      field('detail'),
      field('createdAt'),
    ],
    db.importJobs,
  ),
);

statements.push(`-- Vincula o primeiro usuário autenticado como proprietário da empresa semeadas.
-- Executar depois de criar o usuário em Authentication; sem usuário, não inseri nada.
insert into company_members (company_id, user_id, role)
select ${sql(companyId)}, p.id, 'owner'
  from profiles p
 where not exists (select 1 from company_members m where m.company_id = ${sql(companyId)} and m.user_id = p.id)
 order by p.created_at
 limit 1;

commit;

-- Conferência rápida dos três holerites:
--   select l.registration, r.competency, l.gross, l.discounts, l.net, l.inss_base, l.fgts_amount
--     from payroll_lines l join payroll_runs r on r.id = l.run_id
--    where l.employee_id = 'e0000000-0000-4000-8000-000000000001'
--    order by r.competency;`);

writeFileSync(OUT, `${statements.filter(Boolean).join('\n\n')}\n`, 'utf8');
console.log(`Seed escrito em ${OUT}`);

function idOf(row: Record<string, unknown>): string {
  return String(row['id']);
}
