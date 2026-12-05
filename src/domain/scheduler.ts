import { monthDates as rosterDates, weekday, type Allocation, type Assignment, type CoverageRule, type Employee, type Model, type Roster } from './model.js';

export { rosterDates };

export type DayStatus = 'working' | 'weekly-off' | 'holiday' | 'leave' | 'comp-off' | 'unavailable' | 'free';

export interface CoverageEntry {
  date: string;
  ruleId: string;
  brandId: string;
  processId: string;
  required: number;
  actual: number;
  employeeIds: string[];
}

export interface CoverageOption {
  employeeId: string;
  kind: Allocation['kind'];
  available: boolean;
  reason: string;
}

export interface RosterConflict extends CoverageEntry {
  kind: 'shortage' | 'invalid-assignment' | 'capacity' | 'rest';
  level: 'proven' | 'unresolved' | 'violation';
  message: string;
  action: string;
  options: CoverageOption[];
}

export interface PreferenceWarning {
  date: string;
  employeeId: string;
  ruleIds: string[];
  message: string;
}

export interface ValidationResult {
  coverage: CoverageEntry[];
  conflicts: RosterConflict[];
  preferences: PreferenceWarning[];
  validAssignments: Assignment[];
  canPublish: boolean;
}

type UnavailableStatus = Exclude<DayStatus, 'working' | 'free'>;
type WorkDays = Map<string, Set<string>>;
type DayAssignments = Map<string, Assignment[]>;

const unavailableReason: Record<UnavailableStatus, string> = {
  'weekly-off': 'Has a mandatory weekly day off.',
  holiday: 'Does not work on public holidays.',
  leave: 'Has approved leave.',
  'comp-off': 'Has an approved comp-off.',
  unavailable: 'Is marked unavailable.',
};

const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SEARCH_STEPS = 5_000;

function dateAsUtc(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function validDate(date: string): boolean {
  if (!DATE_FORMAT.test(date)) return false;
  const parsed = dateAsUtc(date);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function monday(date: string): string {
  const parsed = dateAsUtc(date);
  parsed.setUTCDate(parsed.getUTCDate() - (parsed.getUTCDay() + 6) % 7);
  return parsed.toISOString().slice(0, 10);
}

function demand(rule: CoverageRule, date: string, holiday: boolean): number {
  const day = weekday(date);
  if (rule.calendar !== 'daily' && holiday) return 0;
  if (rule.calendar === 'except-sundays-holidays' && day === 0) return 0;
  return rule.dateMinimum[date] ?? rule.weekdayMinimum[day] ?? rule.minimum;
}

export function requiredCoverage(model: Model, rule: CoverageRule, date: string): number {
  if (!validDate(date)) return 0;
  return demand(rule, date, model.holidays.some((holiday) => holiday.date === date));
}

function personOn(date: string, employeeId: string): string {
  return `${date}/${employeeId}`;
}

function ruleOn(date: string, ruleId: string): string {
  return `${date}/${ruleId}`;
}

function assignmentKey(row: Assignment): string {
  return `${ruleOn(row.date, row.ruleId)}/${row.employeeId}`;
}

function priorityOf(event: UnavailableStatus): number {
  return ({ leave: 0, 'comp-off': 1, unavailable: 2, 'weekly-off': 3, holiday: 4 })[event];
}

function unavailable(
  employee: Employee,
  date: string,
  holiday: boolean,
  event?: UnavailableStatus,
): UnavailableStatus | undefined {
  if (event) return event;
  if (employee.hardOff.includes(weekday(date))) return 'weekly-off';
  if (holiday && !employee.worksHolidays) return 'holiday';
  return undefined;
}

export function employeeDayStatus(model: Model, roster: Roster, employee: Employee, date: string): DayStatus {
  const event = model.events.filter((item) => item.employeeId === employee.id && item.date === date)
    .sort((a, b) => priorityOf(a.kind) - priorityOf(b.kind))[0];
  const holiday = model.holidays.some((item) => item.date === date);
  const blocked = unavailable(employee, date, holiday, event?.kind);
  if (blocked) return blocked;
  if (roster.assignments.some((row) => row.date === date && row.employeeId === employee.id)) return 'working';
  if (holiday) return 'holiday';
  if (employee.preferredOff.includes(weekday(date))) return 'weekly-off';
  return 'free';
}

function indexModel(model: Model) {
  const employees = new Map(model.employees.map((person) => [person.id, person]));
  const rules = new Map(model.rules.map((rule) => [rule.id, rule]));
  const holidays = new Set(model.holidays.map((holiday) => holiday.date));
  const events = new Map<string, UnavailableStatus>();
  const eligibility = new Map<string, Map<string, Allocation['kind']>>();

  for (const event of model.events) {
    const key = personOn(event.date, event.employeeId);
    const previous = events.get(key);
    if (!previous || priorityOf(event.kind) < priorityOf(previous)) events.set(key, event.kind);
  }
  for (const allocation of model.allocations) {
    if (!employees.has(allocation.employeeId) || !rules.has(allocation.ruleId)) continue;
    const people = eligibility.get(allocation.ruleId) ?? new Map<string, Allocation['kind']>();
    if (people.get(allocation.employeeId) !== 'primary') people.set(allocation.employeeId, allocation.kind);
    eligibility.set(allocation.ruleId, people);
  }
  return { employees, rules, holidays, events, eligibility };
}

type ModelIndex = ReturnType<typeof indexModel>;

function individualBlock(index: ModelIndex, employee: Employee, rule: CoverageRule, date: string): string | undefined {
  const blocked = unavailable(employee, date, index.holidays.has(date), index.events.get(personOn(date, employee.id)));
  if (blocked) return unavailableReason[blocked];
  if (rule.cost > employee.capacity) return `Needs ${rule.cost} capacity units, but has ${employee.capacity}.`;
  return undefined;
}

function coverageRow(index: ModelIndex, date: string, ruleId: string, employeeIds: string[] = []): CoverageEntry {
  const rule = index.rules.get(ruleId);
  return {
    date,
    ruleId,
    brandId: rule?.brandId ?? '',
    processId: rule?.processId ?? '',
    required: rule && validDate(date) ? demand(rule, date, index.holidays.has(date)) : 0,
    actual: employeeIds.length,
    employeeIds,
  };
}

function reportViolation(
  index: ModelIndex,
  row: Assignment,
  kind: RosterConflict['kind'],
  message: string,
  action: string,
): RosterConflict {
  return {
    ...coverageRow(index, row.date, row.ruleId),
    employeeIds: [row.employeeId],
    kind,
    level: 'violation',
    message,
    action,
    options: [],
  };
}

function collectEmployeeDays(
  index: ModelIndex,
  rows: readonly Assignment[],
  dateAllowed: (date: string) => boolean,
  issue?: (conflict: RosterConflict) => void,
): DayAssignments {
  const byEmployeeDay: DayAssignments = new Map();
  const seen = new Set<string>();
  for (const row of rows) {
    const employee = index.employees.get(row.employeeId);
    const rule = index.rules.get(row.ruleId);
    const key = assignmentKey(row);
    let reason: string | undefined;
    if (!validDate(row.date) || !dateAllowed(row.date)) reason = 'The date is outside this roster month.';
    else if (!employee) reason = 'The employee no longer exists.';
    else if (!rule) reason = 'The coverage rule no longer exists.';
    else if (!demand(rule, row.date, index.holidays.has(row.date))) reason = 'This process requires no staffing on this date.';
    else if (!index.eligibility.get(rule.id)?.has(employee.id)) reason = 'The employee is not eligible for this brand and process.';
    else if (seen.has(key)) reason = 'This employee appears twice on the same brand and process.';
    else reason = individualBlock(index, employee, rule, row.date);

    if (reason) {
      issue?.(reportViolation(index, row, 'invalid-assignment', reason, 'Clear or replace this assignment.'));
      continue;
    }
    seen.add(key);
    const day = personOn(row.date, row.employeeId);
    const assignments = byEmployeeDay.get(day) ?? [];
    assignments.push(row);
    byEmployeeDay.set(day, assignments);
  }
  return byEmployeeDay;
}

function capacityBlock(index: ModelIndex, employee: Employee, rows: Assignment[]): string | undefined {
  if (rows.length < 2) return undefined;
  if (rows.some((row) => index.rules.get(row.ruleId)?.exclusive)) {
    return 'An exclusive process overlaps another assignment on this day.';
  }
  const workload = rows.reduce((sum, row) => sum + (index.rules.get(row.ruleId)?.cost ?? 0), 0);
  if (workload > employee.capacity) return `The assignments use ${workload} of ${employee.capacity} available capacity units.`;
  return undefined;
}

function workDaysKey(date: string, employeeId: string): string {
  return personOn(monday(date), employeeId);
}

function addWorkDay(workDays: WorkDays, date: string, employeeId: string): void {
  const key = workDaysKey(date, employeeId);
  const dates = workDays.get(key) ?? new Set<string>();
  dates.add(date);
  workDays.set(key, dates);
}

function restBlocked(workDays: WorkDays, employee: Employee, date: string): boolean {
  if (!employee.maxWeekDays) return false;
  const days = workDays.get(workDaysKey(date, employee.id));
  return !!days && days.size >= employee.maxWeekDays && !days.has(date);
}

function restReason(employee: Employee): string {
  return `Has reached the mandatory limit of ${employee.maxWeekDays} working days in this Monday–Sunday week.`;
}

function neighboringWork(index: ModelIndex, dates: Set<string>, related: readonly Assignment[]): WorkDays {
  const weeks = new Set([...dates].map(monday));
  const days = collectEmployeeDays(index, related, (date) => !dates.has(date) && weeks.has(monday(date)));
  const workDays: WorkDays = new Map();
  // A neighboring roster reserves capacity on each eligible workday. Its own weekly conflicts are reviewed there.
  for (const rows of days.values()) {
    const row = rows[0]!;
    const employee = index.employees.get(row.employeeId)!;
    if (!capacityBlock(index, employee, rows)) addWorkDay(workDays, row.date, row.employeeId);
  }
  return workDays;
}

function checkAssignedDays(index: ModelIndex, byEmployeeDay: DayAssignments, workDays: WorkDays) {
  const accepted: DayAssignments = new Map();
  const blocked = new Map<string, string>();
  const conflicts: RosterConflict[] = [];
  const inDateOrder = [...byEmployeeDay].sort(([a], [b]) => a.localeCompare(b));
  for (const [key, assignments] of inDateOrder) {
    const { date, employeeId } = assignments[0]!;
    const employee = index.employees.get(employeeId)!;
    const overCapacity = capacityBlock(index, employee, assignments);
    const reason = overCapacity ?? (restBlocked(workDays, employee, date) ? restReason(employee) : undefined);
    if (reason) {
      blocked.set(key, reason);
      for (const row of assignments) {
        const action = overCapacity ? 'Move or clear one of the overlapping assignments.' : 'Reassign this day or free another day in the same week.';
        conflicts.push(reportViolation(index, row, overCapacity ? 'capacity' : 'rest', reason, action));
      }
      continue;
    }
    accepted.set(key, assignments);
    addWorkDay(workDays, date, employeeId);
  }
  return { accepted, blocked, conflicts };
}

function capacityForNewRule(index: ModelIndex, employee: Employee, rule: CoverageRule, rows: Assignment[]): string | undefined {
  if (rows.some((row) => row.ruleId === rule.id)) return 'Already covers this process on this date.';
  if (rows.length && (rule.exclusive || rows.some((row) => index.rules.get(row.ruleId)?.exclusive))) {
    return 'An exclusive assignment blocks other work on this date.';
  }
  const used = rows.reduce((sum, row) => sum + (index.rules.get(row.ruleId)?.cost ?? 0), 0);
  if (used + rule.cost > employee.capacity) return `Has ${employee.capacity - used} capacity units free. This process needs ${rule.cost}.`;
  return undefined;
}

export function validateRoster(model: Model, roster: Roster, related: readonly Assignment[] = []): ValidationResult {
  const index = indexModel(model);
  const dates = new Set(rosterDates(roster.month));
  const workDays = neighboringWork(index, dates, related);
  const conflicts: RosterConflict[] = [];
  const raw = collectEmployeeDays(index, roster.assignments, (date) => dates.has(date), (issue) => conflicts.push(issue));
  const { accepted, blocked, conflicts: dayConflicts } = checkAssignedDays(index, raw, workDays);
  conflicts.push(...dayConflicts);

  const assignmentsByRule = new Map<string, string[]>();
  const preferences: PreferenceWarning[] = [];
  const validAssignments = [...accepted.values()].flat();
  for (const assignments of accepted.values()) {
    const { date, employeeId } = assignments[0]!;
    const employee = index.employees.get(employeeId)!;
    if (employee.preferredOff.includes(weekday(date))) {
      preferences.push({ date, employeeId, ruleIds: assignments.map((row) => row.ruleId), message: 'Scheduled on a preferred day off.' });
    }
    for (const row of assignments) {
      const key = ruleOn(row.date, row.ruleId);
      const employees = assignmentsByRule.get(key) ?? [];
      employees.push(row.employeeId);
      assignmentsByRule.set(key, employees);
    }
  }

  for (const issue of conflicts) issue.actual = assignmentsByRule.get(ruleOn(issue.date, issue.ruleId))?.length ?? 0;
  const coverage: CoverageEntry[] = [];
  for (const date of dates) {
    for (const rule of model.rules) {
      const employees = assignmentsByRule.get(ruleOn(date, rule.id)) ?? [];
      const entry = coverageRow(index, date, rule.id, employees);
      coverage.push(entry);
      if (entry.actual >= entry.required) continue;
      const options: CoverageOption[] = [];
      let possible = 0;
      for (const [employeeId, kind] of index.eligibility.get(rule.id) ?? []) {
        const employee = index.employees.get(employeeId)!;
        const staticReason = individualBlock(index, employee, rule, date);
        if (!staticReason) possible += 1;
        const key = personOn(date, employeeId);
        const reason = staticReason ?? blocked.get(key)
          ?? (restBlocked(workDays, employee, date) ? restReason(employee) : undefined)
          ?? capacityForNewRule(index, employee, rule, accepted.get(key) ?? []);
        options.push({ employeeId, kind, available: !reason, reason: reason ?? 'Eligible, available, and has capacity.' });
      }
      const proven = possible < entry.required;
      let action = 'Run repair or move same-day assignments to free capacity. Review weekly limits and eligible staff.';
      if (options.some((option) => option.available)) action = 'Assign an available eligible employee from the options below, or run repair.';
      else if (proven) action = 'Add an eligible backup who can work this date, or confirm a change to the staffing requirement.';
      conflicts.push({
        ...entry,
        employeeIds: options.map((option) => option.employeeId),
        kind: 'shortage',
        level: proven ? 'proven' : 'unresolved',
        message: proven
          ? `Needs ${entry.required}, but only ${possible} eligible ${possible === 1 ? 'employee can' : 'employees can'} work this process on this date.`
          : `Needs ${entry.required}. The current roster covers ${entry.actual}; a different assignment may be possible.`,
        action,
        options,
      });
    }
  }

  conflicts.sort((a, b) => a.date.localeCompare(b.date) || a.ruleId.localeCompare(b.ruleId));
  return { coverage, conflicts, preferences, validAssignments, canPublish: dates.size > 0 && conflicts.length === 0 };
}

interface Slot {
  rule: CoverageRule;
  missing: number;
  candidates: string[];
}

function connectedSlots(slots: Slot[]): Slot[][] {
  const byEmployee = new Map<string, Slot[]>();
  for (const slot of slots) {
    for (const employeeId of slot.candidates) {
      const list = byEmployee.get(employeeId) ?? [];
      list.push(slot);
      byEmployee.set(employeeId, list);
    }
  }
  const visited = new Set<Slot>();
  const scanned = new Set<string>();
  const components: Slot[][] = [];
  for (const slot of slots) {
    if (visited.has(slot)) continue;
    const component = [slot];
    visited.add(slot);
    for (const current of component) {
      for (const employeeId of current.candidates) {
        if (scanned.has(employeeId)) continue;
        scanned.add(employeeId);
        for (const neighbor of byEmployee.get(employeeId) ?? []) {
          if (visited.has(neighbor)) continue;
          component.push(neighbor);
          visited.add(neighbor);
        }
      }
    }
    components.push(component);
  }
  return components;
}

function solveComponent(index: ModelIndex, date: string, component: Slot[], day: DayAssignments): Assignment[] {
  // Branch on the scarcest process first. A bounded search can improve the first greedy plan.
  const slots = [...component].sort((a, b) => (
    a.candidates.length - a.missing - (b.candidates.length - b.missing)
    || a.candidates.length - b.candidates.length
    || b.missing - a.missing
    || a.rule.id.localeCompare(b.rule.id)
  ));
  const remaining = Array<number>(slots.length + 1).fill(0);
  for (let i = slots.length - 1; i >= 0; i -= 1) remaining[i] = remaining[i + 1]! + slots[i]!.missing;
  const optimistic = remaining[0]!;
  const chosen: Assignment[] = [];
  let best: Assignment[] = [];
  let steps = 0;

  function search(slotIndex: number, candidateIndex: number, filled: number): void {
    steps += 1;
    if (steps > MAX_SEARCH_STEPS || best.length === optimistic) return;
    if (chosen.length > best.length) best = [...chosen];
    const slot = slots[slotIndex];
    if (!slot || chosen.length + remaining[slotIndex]! - filled <= best.length) return;
    if (filled === slot.missing || candidateIndex === slot.candidates.length) {
      search(slotIndex + 1, 0, 0);
      return;
    }

    const employeeId = slot.candidates[candidateIndex]!;
    const employee = index.employees.get(employeeId)!;
    const key = personOn(date, employeeId);
    const previous = day.get(key) ?? [];
    if (!capacityForNewRule(index, employee, slot.rule, previous)) {
      const row = { date, employeeId, ruleId: slot.rule.id };
      day.set(key, [...previous, row]);
      chosen.push(row);
      search(slotIndex, candidateIndex + 1, filled + 1);
      chosen.pop();
      day.set(key, previous);
    }
    search(slotIndex, candidateIndex + 1, filled);
  }

  search(0, 0, 0);
  return best;
}

function schedule(
  model: Model,
  roster: Roster,
  changes: ReadonlySet<string>,
  related: readonly Assignment[],
  strategy: 'continuity' | 'rotation' = 'continuity',
  preserveIncumbents = true,
): Roster {
  const index = indexModel(model);
  const dates = new Set(rosterDates(roster.month));
  const workDays = neighboringWork(index, dates, related);
  const manualEdits = roster.manualEdits?.filter((pair) => !changes.has(pair.date) || index.rules.has(pair.ruleId));
  const locks = new Set((manualEdits ?? []).map((pair) => ruleOn(pair.date, pair.ruleId)));
  const fixed = roster.assignments.filter((row) => !changes.has(row.date)
    || (index.rules.has(row.ruleId) && (row.manual || locks.has(ruleOn(row.date, row.ruleId)))));
  const incumbents = new Set(preserveIncumbents ? roster.assignments.map(assignmentKey) : []);
  const fixedByDay = collectEmployeeDays(index, fixed, (date) => dates.has(date));
  const { accepted, blocked } = checkAssignedDays(index, fixedByDay, workDays);
  // Count distinct working dates. Covering two compatible processes on one date consumes one day of rest.
  const monthDays: WorkDays = new Map();
  const weekendDays: WorkDays = new Map();
  function countDate(row: Assignment) {
    const counts = [monthDays];
    if ([0, 6].includes(weekday(row.date))) counts.push(weekendDays);
    for (const map of counts) {
      const days = map.get(row.employeeId) ?? new Set<string>();
      days.add(row.date);
      map.set(row.employeeId, days);
    }
  }
  const fixedCount = new Map<string, number>();
  for (const row of [...accepted.values()].flat()) {
    countDate(row);
    const key = ruleOn(row.date, row.ruleId);
    fixedCount.set(key, (fixedCount.get(key) ?? 0) + 1);
  }

  const automatic: Assignment[] = [];
  for (const date of dates) {
    if (!changes.has(date)) continue;
    const week = monday(date);
    const weekend = [0, 6].includes(weekday(date));
    const slots: Slot[] = [];
    for (const rule of model.rules) {
      const key = ruleOn(date, rule.id);
      if (locks.has(key)) continue;
      const missing = demand(rule, date, index.holidays.has(date)) - (fixedCount.get(key) ?? 0);
      if (missing < 1) continue;
      const eligibility = index.eligibility.get(rule.id);
      if (!eligibility) continue;
      const candidates: { id: string; continuity: number; backup: number; week: number; weekend: number; month: number }[] = [];
      for (const [employeeId, kind] of eligibility) {
        const employee = index.employees.get(employeeId)!;
        const personDay = personOn(date, employeeId);
        if (blocked.has(personDay) || individualBlock(index, employee, rule, date) || restBlocked(workDays, employee, date)) continue;
        const current = accepted.get(personDay) ?? [];
        if (capacityForNewRule(index, employee, rule, current)) continue;
        const preferredOff = employee.preferredOff.includes(weekday(date));
        const incumbent = incumbents.has(assignmentKey({ date, ruleId: rule.id, employeeId }));
        const weekDates = workDays.get(personOn(week, employeeId));
        const scheduledToday = weekDates?.has(date) ?? false;
        candidates.push({
          id: employeeId,
          continuity: Number(!incumbent) * 2 + Number(preferredOff),
          backup: Number(kind === 'backup'),
          week: (weekDates?.size ?? 0) + Number(!scheduledToday),
          weekend: weekend ? (weekendDays.get(employeeId)?.size ?? 0) + Number(!scheduledToday) : 0,
          month: (monthDays.get(employeeId)?.size ?? 0) + Number(!scheduledToday),
        });
      }
      candidates.sort((a, b) => a.continuity - b.continuity
        || (strategy === 'continuity' ? a.backup - b.backup : 0)
        || a.week - b.week || a.weekend - b.weekend || a.month - b.month
        || a.backup - b.backup || a.id.localeCompare(b.id));
      if (candidates.length) slots.push({ rule, missing: Math.min(missing, candidates.length), candidates: candidates.map(({ id }) => id) });
    }

    for (const component of connectedSlots(slots)) {
      for (const row of solveComponent(index, date, component, accepted)) {
        automatic.push(row);
        countDate(row);
        addWorkDay(workDays, date, row.employeeId);
      }
    }
  }

  const assignments = [...fixed, ...automatic].sort((a, b) => (
    a.date.localeCompare(b.date) || a.ruleId.localeCompare(b.ruleId) || a.employeeId.localeCompare(b.employeeId)
  ));
  return { ...roster, status: 'draft', assignments, ...(manualEdits ? { manualEdits } : {}) };
}

/** Preview the whole month, retaining manual choices but without favoring previous automatic assignments. */
export function alternativeRoster(model: Model, roster: Roster, related: readonly Assignment[], strategy: 'rotation' | 'continuity'): Roster {
  return schedule(model, roster, new Set(rosterDates(roster.month)), related, strategy, false);
}

export function generateRoster(model: Model, month: string, related: readonly Assignment[] = []): Roster {
  return schedule(model, { month, status: 'draft', assignments: [] }, new Set(rosterDates(month)), related);
}

export function repairRoster(model: Model, roster: Roster, dates: string[], related: readonly Assignment[] = []): Roster {
  const monthDates = new Set(rosterDates(roster.month));
  const changes = new Set(dates.filter((date) => monthDates.has(date)));
  return changes.size ? schedule(model, roster, changes, related) : roster;
}
