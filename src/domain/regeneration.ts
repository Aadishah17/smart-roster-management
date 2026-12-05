import { monthDates, weekday, type Employee, type Model } from './model.js';
import { repairRoster, requiredCoverage, validateRoster } from './scheduler.js';
import type { Workspace } from '../workspace.js';

// A changed or moved record contributes both its old and new dates.
function changedRows<T extends { id: string }>(before: T[], after: T[], signature: (row: T) => unknown) {
  const oldRows = new Map(before.map(row => [row.id, row]));
  const newRows = new Map(after.map(row => [row.id, row]));
  const changes: { old?: T; next?: T }[] = [];
  for (const id of new Set([...oldRows.keys(), ...newRows.keys()])) {
    const old = oldRows.get(id);
    const next = newRows.get(id);
    if (!old || !next || JSON.stringify(signature(old)) !== JSON.stringify(signature(next))) {
      changes.push({ old, next });
    }
  }
  return changes;
}

function schedulingInputs(employee: Employee) {
  return [employee.capacity, employee.hardOff, employee.preferredOff, employee.worksHolidays, employee.maxWeekDays];
}

function affectedDates(before: Model, after: Model, savedDates: string[]) {
  const dates = new Set<string>();
  const datedChanges = [
    ...changedRows(before.events, after.events, e => [e.date, e.employeeId, e.kind]),
    ...changedRows(before.holidays, after.holidays, h => h.date),
  ];
  for (const { old, next } of datedChanges) {
    if (old) dates.add(old.date);
    if (next) dates.add(next.date);
  }

  const peopleChanged = changedRows(before.employees, after.employees, schedulingInputs);
  const allocationsChanged = changedRows(before.allocations, after.allocations, a => [a.employeeId, a.ruleId, a.kind]);
  const affectedRuleIds = new Set<string>();
  for (const { old, next } of allocationsChanged) {
    if (old) affectedRuleIds.add(old.ruleId);
    if (next) affectedRuleIds.add(next.ruleId);
  }
  const changedAllocations = [
    ...before.rules.filter(rule => affectedRuleIds.has(rule.id)),
    ...after.rules.filter(rule => affectedRuleIds.has(rule.id)),
  ];
  const holidays = new Set([...before.holidays, ...after.holidays].map(row => row.date));
  for (const date of savedDates) {
    const day = weekday(date);
    const employeeChange = peopleChanged.some(({ old, next }) => !old || !next
      || old.capacity !== next.capacity || old.maxWeekDays !== next.maxWeekDays
      || old.hardOff.includes(day) !== next.hardOff.includes(day)
      || old.preferredOff.includes(day) !== next.preferredOff.includes(day)
      || (holidays.has(date) && old.worksHolidays !== next.worksHolidays));
    if (employeeChange || changedAllocations.some(rule =>
      requiredCoverage(before, rule, date) > 0 || requiredCoverage(after, rule, date) > 0)) dates.add(date);
  }

  const rulesChanged = changedRows(before.rules, after.rules, rule => rule);
  for (const { old, next } of rulesChanged) {
    for (const date of savedDates) {
      const was = old ? requiredCoverage(before, old, date) : 0;
      const now = next ? requiredCoverage(after, next, date) : 0;
      if (was !== now || (now > 0 && (old?.cost !== next?.cost || old?.exclusive !== next?.exclusive))) {
        dates.add(date);
      }
    }
  }
  return dates;
}

function weekOf(date: string) {
  const monday = new Date(date + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  return monday.toISOString().slice(0, 10);
}

/** Rebuild affected schedules in the same revision as the model edit. */
export function regenerateAfterModelChange(workspace: Workspace, model: Model): Workspace {
  const rosters = { ...workspace.rosters };
  const months = Object.keys(rosters).sort();
  const calendar = months.map(month => ({ month, dates: monthDates(month) }));
  const touched = affectedDates(workspace.model, model, calendar.flatMap(row => row.dates));
  const currentRules = new Set(model.rules.map(row => row.id));
  for (const roster of Object.values(rosters)) {
    for (const item of [...roster.assignments, ...(roster.manualEdits ?? [])]) {
      if (!currentRules.has(item.ruleId)) touched.add(item.date);
    }
  }
  const related = (month: string) => Object.values(rosters).filter(row => row.month !== month).flatMap(row => row.assignments);

  for (const { month, dates } of calendar) {
    const selected = dates.filter(date => touched.has(date));
    if (selected.length) rosters[month] = repairRoster(model, rosters[month], selected, related(month));
  }

  // A newly free weekly workday can fill a different date, including next month.
  // Revisit only gaps in those weeks; already-covered neighboring days stay fixed.
  if (model.employees.some(person => person.maxWeekDays > 0 && person.maxWeekDays < 7)) {
    const weeks = new Set([...touched].map(weekOf));
    for (const { month, dates } of calendar) {
      if (!dates.some(date => weeks.has(weekOf(date)))) continue;
      const neighbors = related(month);
      const previous = rosters[month];
      const validation = validateRoster(model, previous, neighbors);
      const gaps = validation.conflicts.filter(issue => issue.kind === 'shortage' && weeks.has(weekOf(issue.date)));
      if (gaps.length) {
        const repaired = repairRoster(model, previous, [...new Set(gaps.map(issue => issue.date))], neighbors);
        if (JSON.stringify(repaired.assignments) !== JSON.stringify(previous.assignments)) rosters[month] = repaired;
      }
      if (rosters[month].status === 'published' && !validation.canPublish) {
        rosters[month] = { ...rosters[month], status: 'draft' };
      }
    }
  }
  return { ...workspace, model, rosters };
}
