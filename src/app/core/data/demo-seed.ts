import type {
  Assignment,
  Company,
  Employee,
  ImportJob,
  ParameterSet,
  PayrollItem,
  PayrollLine,
  PayrollPeriod,
  PayrollRun,
  Project,
  RubricTemplate,
  TimeRecord,
} from '../domain/models';
import { calculatePayroll, collectParameters, resolveParameters, type TimeSummary } from '../payroll/engine';
import {
  demoAssignments,
  demoCompany,
  demoEmployees,
  demoParameterSets,
  demoPeriods,
  demoProjects,
  demoReferenceRegistration,
  demoReceipts,
  demoRubrics,
  demoTimeRecords,
} from './demo-data';

/**
 * Estado em memória usado enquanto o Supabase não está configurado.
 *
 * Este módulo é puro (sem Angular) porque `scripts/build-seed.ts` gera o
 * `0003_seed_demo.sql` a partir exatamente do mesmo cálculo: o seed do banco
 * nunca pode divergir dos números que a demonstração mostra.
 */
export interface Db {
  companies: Company[];
  projects: Project[];
  employees: Employee[];
  assignments: Assignment[];
  periods: PayrollPeriod[];
  timeRecords: TimeRecord[];
  parameterSets: ParameterSet[];
  rubrics: RubricTemplate[];
  runs: PayrollRun[];
  lines: PayrollLine[];
  items: PayrollItem[];
  importJobs: ImportJob[];
}

export type TableKey = keyof Db;

export function emptyDb(): Db {
  return {
    companies: [],
    projects: [],
    employees: [],
    assignments: [],
    periods: [],
    timeRecords: [],
    parameterSets: [],
    rubrics: [],
    runs: [],
    lines: [],
    items: [],
    importJobs: [],
  };
}

const RUN_STATUS: Record<string, PayrollRun['status']> = {
  '2026-08': 'closed',
  '2026-09': 'reviewed',
  '2026-10': 'calculated',
};

/** Base da demonstração: cadastros + as três competências dos cenários de demonstração. */
export function buildDemoDb(): Db {
  const db: Db = {
    ...emptyDb(),
    companies: [structuredClone(demoCompany)],
    projects: structuredClone(demoProjects),
    employees: structuredClone(demoEmployees),
    assignments: structuredClone(demoAssignments),
    periods: structuredClone(demoPeriods),
    timeRecords: structuredClone(demoTimeRecords),
    parameterSets: structuredClone(demoParameterSets),
    rubrics: structuredClone(demoRubrics),
    importJobs: [
      {
        id: '90000000-0000-4000-8000-000000000001',
        companyId: demoCompany.id,
        kind: 'time',
        filename: 'espelho_ponto_2109-1910.xlsx',
        sheet: 'Espelho',
        rowCount: 21,
        okCount: 21,
        errorCount: 0,
        status: 'applied',
        createdAt: '2026-10-19T12:04:00-03:00',
        detail: 'Ciclo 21/09/2026 a 19/10/2026, fechamento em 20/10/2026.',
      },
    ],
  };

  for (const period of db.periods) {
    for (const project of db.projects) {
      const assignments = db.assignments.filter((a) => a.projectId === project.id && a.isActive);
      if (!assignments.length) continue;

      const run: PayrollRun = {
        id: runId(period.competency, project.id),
        projectId: project.id,
        periodId: period.id,
        competency: period.competency,
        status: RUN_STATUS[period.competency] ?? 'draft',
        createdAt: `${period.competency}-20T18:00:00-03:00`,
        notes: null,
      };
      db.runs.push(run);

      for (const assignment of assignments) {
        const employee = db.employees.find((e) => e.id === assignment.employeeId);
        if (!employee) continue;

        const parameters = resolveParameters(
          period.competency,
          collectParameters(period.competency, db.parameterSets, {
            projectId: project.id,
            employeeId: employee.id,
            assignmentId: assignment.id,
          }),
        );
        const timeRecord = db.timeRecords.find((t) => t.assignmentId === assignment.id && t.periodId === period.id);
        const calculation = calculatePayroll(parameters, timeRecord ? toSummary(timeRecord) : null);

        const id = lineId(period.competency, project.id, employee.registration);
        const line: PayrollLine = {
          id,
          runId: run.id,
          assignmentId: assignment.id,
          employeeId: employee.id,
          employeeName: employee.fullName,
          registration: employee.registration,
          roleTitle: employee.roleTitle,
          status: employee.registration === demoReferenceRegistration ? 'reviewed' : 'pending',
          gross: calculation.gross,
          discounts: calculation.discounts,
          net: calculation.net,
          inssBase: calculation.inssBase,
          irrfBase: calculation.irrfBase,
          fgtsBase: calculation.fgtsBase,
          fgtsAmount: calculation.fgtsAmount,
          items: [],
          adjustments: null,
          receipt:
            employee.registration === demoReferenceRegistration
              ? (demoReceipts[period.competency] ?? null)
              : null,
          note: null,
        };
        db.lines.push(line);
        db.items.push(
          ...calculation.items.map((item, index): PayrollItem => ({
            id: itemId(id, index),
            lineId: id,
            code: item.code,
            description: item.description,
            nature: item.nature,
            quantity: null,
            unit: item.quantityLabel ?? null,
            amount: item.amount,
            source: item.origin === 'manual' ? 'manual' : 'formula',
            rule: item.rule,
            editable: true,
            incidences: { inss: true, irrf: true, fgts: true },
          })),
        );
      }
    }
  }

  return db;
}

/**
 * Ids determinísticos e válidos como uuid. O sufixo do projeto (4 últimos
 * dígitos) entra no id porque um funcionário pode estar em dois projetos na
 * mesma competência — sem isso, as linhas colidem.
 */
export function runId(competency: string, projectId: string): string {
  return `82${competency.replace('-', '')}-${projectId.slice(-4)}-4000-8000-000000000001`;
}

export function lineId(competency: string, projectId: string, registration: string): string {
  return `83${competency.replace('-', '')}-${projectId.slice(-4)}-4000-8000-${registration.padStart(12, '0')}`;
}

/**
 * Rubrica dentro da linha: os dois dígitos depois do '84' são o índice, e o resto
 * preserva competência, projeto e matrícula — sem sobreposição entre funcionários.
 */
export function itemId(lineId: string, index: number): string {
  return `84${index.toString(16).padStart(2, '0')}${lineId.slice(4)}`;
}

export function toSummary(record: TimeRecord): TimeSummary {
  return {
    lateMinutes: record.lateMinutes,
    absenceMinutes: record.absenceMinutes,
    projectedLateMinutes: record.projection?.enabled ? record.projection.projectedMinutes : 0,
    overtimes: record.overtimes.map((o) => ({
      label: o.label,
      minutes: o.minutes,
      multiplier: o.multiplier,
      appliesDsr: o.appliesDsr,
    })),
    dsrSundays: record.dsrSundays,
    dsrBusinessDays: record.dsrBusinessDays,
  };
}
