import { Injectable, inject } from '@angular/core';
import { DataService } from '../data/data.service';
import type {
  Assignment,
  Employee,
  PayrollItem,
  PayrollLine,
  PayrollPeriod,
  PayrollRun,
  Project,
  ReceiptTotals,
  TimeRecord,
  LineStatus,
  RunStatus,
} from '../domain/models';
import { monthBounds } from '../payroll/calendar';
import { calculatePayroll, collectParameters, resolveParameters, type PayrollCalculation, type TimeSummary } from '../payroll/engine';
import type { PayrollParameters } from '../domain/models';

export interface LinePreview {
  assignment: Assignment;
  employee: Employee;
  project: Project;
  competency: string;
  parameters: PayrollParameters;
  timeRecord?: TimeRecord;
  calculation: PayrollCalculation;
}

export interface RunTotals {
  headcount: number;
  gross: number;
  discounts: number;
  net: number;
  fgts: number;
  inss: number;
}

const BASE_CODES = new Set(['SALARIO', 'BONUS', 'DSR_HE', 'ATRASO', 'INSS', 'FGTS', 'VR', 'VT']);

/** Orquestra cálculo, gravação e conferência da folha. As telas só conversam com este serviço. */
@Injectable({ providedIn: 'root' })
export class PayrollService {
  private readonly data = inject(DataService);

  private get db() {
    return this.data.db();
  }

  projects(): Project[] {
    return this.db.projects;
  }

  periods(): PayrollPeriod[] {
    return [...this.db.periods].sort((a, b) => b.competency.localeCompare(a.competency));
  }

  /** Competências que já aparecem em período cadastrado ou em alguma folha existente. */
  knownCompetencies(): string[] {
    const set = new Set<string>([...this.db.periods.map((p) => p.competency), ...this.db.runs.map((r) => r.competency)]);
    return [...set].sort((a, b) => b.localeCompare(a));
  }

  periodFor(competency: string): PayrollPeriod | undefined {
    return this.db.periods.find((period) => period.competency === competency);
  }

  async ensurePeriod(competency: string): Promise<PayrollPeriod> {
    const existing = this.periodFor(competency);
    if (existing) return existing;
    const bounds = monthBounds(competency);
    const period: PayrollPeriod = {
      id: crypto.randomUUID(),
      companyId: this.data.companyId() ?? '',
      competency,
      label: competency,
      startsOn: bounds.startsOn,
      endsOn: bounds.endsOn,
      businessDays: bounds.businessDays,
      sundays: bounds.sundays,
      holidays: 0,
      closeOn: null,
    };
    await this.data.save('periods', period);
    return period;
  }

  assignmentsOf(projectId: string, competency: string): Assignment[] {
    return this.db.assignments.filter((assignment) => {
      if (assignment.projectId !== projectId || !assignment.isActive) return false;
      if (assignment.startsOn && assignment.startsOn.slice(0, 7) > competency) return false;
      if (assignment.endsOn && assignment.endsOn.slice(0, 7) > competency) return false;
      return true;
    });
  }

  timeFor(assignmentId: string, competency: string): TimeRecord | undefined {
    const period = this.periodFor(competency);
    if (!period) return undefined;
    return this.db.timeRecords.find((record) => record.assignmentId === assignmentId && record.periodId === period.id);
  }

  parametersFor(assignment: Assignment, competency: string): PayrollParameters {
    return resolveParameters(
      competency,
      collectParameters(competency, this.db.parameterSets, {
        projectId: assignment.projectId,
        employeeId: assignment.employeeId,
        assignmentId: assignment.id,
      }),
    );
  }

  toSummary(record?: TimeRecord): TimeSummary | null {
    if (!record) return null;
    return {
      lateMinutes: record.lateMinutes,
      absenceMinutes: record.absenceMinutes,
      projectedLateMinutes: record.projection?.enabled ? record.projection.projectedMinutes : 0,
      overtimes: record.overtimes.map((overtime) => ({
        label: overtime.label,
        minutes: overtime.minutes,
        multiplier: overtime.multiplier,
        appliesDsr: overtime.appliesDsr,
      })),
      dsrSundays: record.dsrSundays,
      dsrBusinessDays: record.dsrBusinessDays,
    };
  }

  preview(assignmentId: string, competency: string): LinePreview | null {
    const assignment = this.db.assignments.find((row) => row.id === assignmentId);
    const employee = this.db.employees.find((row) => row.id === assignment?.employeeId);
    const project = this.db.projects.find((row) => row.id === assignment?.projectId);
    if (!assignment || !employee || !project) return null;

    const parameters = this.parametersFor(assignment, competency);
    const timeRecord = this.timeFor(assignment.id, competency);
    return {
      assignment,
      employee,
      project,
      competency,
      parameters,
      timeRecord,
      calculation: calculatePayroll(parameters, this.toSummary(timeRecord)),
    };
  }

  runOf(runId: string): PayrollRun | undefined {
    return this.db.runs.find((run) => run.id === runId);
  }

  linesOf(runId: string): PayrollLine[] {
    return this.db.lines
      .filter((line) => line.runId === runId)
      .map((line) => ({ ...line, items: this.itemsOf(line.id) }))
      .sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  }

  lineOf(lineId: string): PayrollLine | undefined {
    const line = this.db.lines.find((row) => row.id === lineId);
    return line ? { ...line, items: this.itemsOf(line.id) } : undefined;
  }

  itemsOf(lineId: string): PayrollItem[] {
    return this.db.items.filter((item) => item.lineId === lineId);
  }

  totalsOfRun(runId: string): RunTotals {
    const lines = this.db.lines.filter((line) => line.runId === runId);
    return {
      headcount: lines.length,
      gross: sum(lines.map((line) => line.gross)),
      discounts: sum(lines.map((line) => line.discounts)),
      net: sum(lines.map((line) => line.net)),
      fgts: sum(lines.map((line) => line.fgtsAmount)),
      inss: sum(lines.map((line) => this.amountOf(line.id, 'INSS'))),
    };
  }

  amountOf(lineId: string, code: string): number {
    return this.itemsOf(lineId).find((item) => item.code === code)?.amount ?? 0;
  }

  /** Gera (ou regenera) a folha de um projeto numa competência. */
  async generateRun(projectId: string, competency: string): Promise<{ run: PayrollRun; headcount: number }> {
    const period = await this.ensurePeriod(competency);
    const existing = this.db.runs.find((run) => run.projectId === projectId && run.competency === competency);
    const run: PayrollRun = existing ?? {
      id: crypto.randomUUID(),
      projectId,
      periodId: period.id,
      competency,
      status: 'draft',
      createdAt: new Date().toISOString(),
      notes: null,
    };
    await this.data.save('runs', run);

    for (const line of this.db.lines.filter((row) => row.runId === run.id)) {
      await this.data.remove('lines', line.id);
    }

    const assignments = this.assignmentsOf(projectId, competency);
    for (const assignment of assignments) {
      const preview = this.preview(assignment.id, competency);
      if (!preview) continue;
      await this.persistLine(run.id, preview);
    }

    const refreshed = this.runOf(run.id) ?? run;
    await this.data.save('runs', { ...refreshed, status: 'calculated' });
    return { run: { ...refreshed, status: 'calculated' }, headcount: assignments.length };
  }

  async recalculateLine(lineId: string): Promise<void> {
    const line = this.db.lines.find((row) => row.id === lineId);
    if (!line) return;
    const run = this.runOf(line.runId);
    if (!run) return;
    const preview = this.preview(line.assignmentId, run.competency);
    if (!preview) return;
    await this.persistLine(run.id, preview, line.adjustments ?? undefined);
  }

  async setAdjustment(lineId: string, code: string, amount: number | null): Promise<void> {
    const line = this.db.lines.find((row) => row.id === lineId);
    if (!line) return;
    const adjustments = { ...(line.adjustments ?? {}) };
    if (amount === null || !Number.isFinite(amount)) delete adjustments[code];
    else adjustments[code] = amount;
    await this.data.save('lines', { ...line, items: [], adjustments });
    await this.recalculateLine(lineId);
  }

  async setLineStatus(lineId: string, status: LineStatus): Promise<void> {
    const line = this.db.lines.find((row) => row.id === lineId);
    if (line) await this.data.save('lines', { ...line, items: [], status });
  }

  async setRunStatus(runId: string, status: RunStatus): Promise<void> {
    const run = this.runOf(runId);
    if (run) {
      await this.data.save('runs', { ...run, status, closedAt: status === 'closed' ? new Date().toISOString() : null });
    }
  }

  async renameRun(runId: string, notes: string | null): Promise<void> {
    const run = this.runOf(runId);
    if (run) await this.data.save('runs', { ...run, notes });
  }

  async deleteRun(runId: string): Promise<void> {
    for (const line of this.db.lines.filter((row) => row.runId === runId)) {
      await this.data.remove('lines', line.id);
    }
    await this.data.remove('runs', runId);
  }

  /**
   * Divergência entre o valor calculado e o recibo real.
   * Sem `receipt`, usa o recibo já gravado na linha: a conferência continua depois de recarregar.
   */
  compareWithReceipt(
    lineId: string,
    receipt?: Partial<Record<keyof ReceiptTotals, number | string | null>>,
  ) {
    const line = this.lineOf(lineId);
    if (!line) return [];
    const stored: Record<string, unknown> = { ...(line.receipt ?? {}), ...receipt };
    const expectedOf = (key: string): number | undefined => {
      const value = stored[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    };
    const calculated = {
      gross: line.gross,
      discounts: line.discounts,
      net: line.net,
      inss: this.amountOf(lineId, 'INSS'),
      inssBase: line.inssBase,
      fgts: line.fgtsAmount,
    };
    return Object.keys(calculated)
      .map((key) => ({ key, expected: expectedOf(key) }))
      .filter((entry): entry is { key: keyof typeof calculated; expected: number } => entry.expected !== undefined)
      .map(({ key, expected }) => ({
        key,
        label: LABELS[key] ?? key,
        expected,
        calculated: calculated[key],
        delta: round(calculated[key] - expected),
        affectsBase: BASE_CODES.has(key.toUpperCase()),
      }));
  }

  private async persistLine(runId: string, preview: LinePreview, adjustments?: Record<string, number>): Promise<void> {
    const calculation = adjustments
      ? calculatePayroll(preview.parameters, this.toSummary(preview.timeRecord), adjustments)
      : preview.calculation;

    const existing = this.db.lines.find(
      (line) => line.runId === runId && line.assignmentId === preview.assignment.id,
    );
    const line: PayrollLine = {
      id: existing?.id ?? crypto.randomUUID(),
      runId,
      assignmentId: preview.assignment.id,
      employeeId: preview.employee.id,
      employeeName: preview.employee.fullName,
      registration: preview.employee.registration,
      roleTitle: preview.employee.roleTitle ?? null,
      status: existing?.status ?? 'pending',
      gross: calculation.gross,
      discounts: calculation.discounts,
      net: calculation.net,
      inssBase: calculation.inssBase,
      irrfBase: calculation.irrfBase,
      fgtsBase: calculation.fgtsBase,
      fgtsAmount: calculation.fgtsAmount,
      items: [],
      adjustments: existing?.adjustments ?? adjustments ?? null,
      receipt: existing?.receipt ?? null,
      note: existing?.note ?? null,
    };

    await this.data.save('lines', line);
    await this.data.saveLineItems(line, toItems(calculation));
  }
}

const LABELS: Record<string, string> = {
  gross: 'Total de vencimentos',
  discounts: 'Total de descontos',
  net: 'Líquido',
  inss: 'INSS',
  inssBase: 'Base do INSS',
  fgts: 'FGTS',
};

function toItems(calculation: PayrollCalculation): PayrollItem[] {
  return calculation.items.map((entry) => ({
    code: entry.code,
    description: entry.description,
    nature: entry.nature,
    quantity: null,
    unit: entry.quantityLabel ?? null,
    amount: entry.amount,
    source: entry.origin === 'manual' ? 'manual' : 'formula',
    rule: entry.rule,
    editable: true,
    incidences: { inss: true, irrf: true, fgts: true },
  }));
}

function sum(values: number[]): number {
  return Math.round(values.reduce((acc, value) => acc + value, 0) * 100) / 100;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
