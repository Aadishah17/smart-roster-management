import { describe, expect, it } from 'vitest';
import { freshWorkspace, type Workspace } from '../src/workspace';
import { generateRoster, validateRoster } from '../src/domain/scheduler';
import { regenerateAfterModelChange } from '../src/domain/regeneration';
import { demoMonth, demoScenarios } from '../src/domain/seed';

function sample(...months: string[]) {
  const workspace = freshWorkspace();
  for (const month of months) {
    workspace.rosters[month] = generateRoster(workspace.model, month);
    workspace.rosters[month].status = 'published';
  }
  return workspace;
}

function applyLeave(workspace: Workspace, which: number) {
  const { date, employeeId } = demoScenarios[which];
  const event = { date, employeeId, id: 'absence', kind: 'leave' as const, note: '' };
  return regenerateAfterModelChange(workspace, { ...workspace.model, events: [...workspace.model.events, event] });
}

describe('automatic scheduling after configuration changes', () => {
  it('covers a new absence immediately and preserves other dates and months', () => {
    const original = sample(demoMonth, '2027-02');
    const date = demoScenarios[0].date;
    const next = applyLeave(original, 0);
    const repaired = next.rosters[demoMonth];
    expect(repaired.status).toBe('draft');
    expect(validateRoster(next.model, repaired).canPublish).toBe(true);
    expect(repaired.assignments).toContainEqual({date, ruleId: 'fable-fern-support', employeeId: 'employee-avni-thakur'});
    expect(repaired.assignments.filter(row => row.date !== date)).toEqual(original.rosters[demoMonth].assignments.filter(row => row.date !== date));
    expect(next.rosters['2027-02']).toBe(original.rosters['2027-02']);
  });

  it('revalidates locked manual assignments without silently replacing them', () => {
    const original = sample(demoMonth);
    const { date, employeeId } = demoScenarios[0];
    const lock = { date, ruleId: 'fable-fern-support' };
    original.rosters[demoMonth].manualEdits = [lock];
    const next = applyLeave(original, 0);
    const roster = next.rosters[demoMonth];
    expect(roster.manualEdits).toEqual([lock]);
    expect(roster.assignments).toContainEqual({ ...lock, employeeId });
    expect(validateRoster(next.model, roster).canPublish).toBe(false);
  });

  it('moves and cancels absences, preserving visible shortages until capacity returns', () => {
    const absent = applyLeave(sample(demoMonth), 1);
    const uncovered = validateRoster(absent.model, absent.rosters[demoMonth]).conflicts;
    expect(uncovered).toContainEqual(expect.objectContaining({ruleId: 'forma-field-support', required: 2, actual: 1}));
    const next = regenerateAfterModelChange(absent, { ...absent.model, events: absent.model.events.map(row =>
      row.id === 'absence' ? { ...row, date: '2026-12-17' } : row) });
    expect(next.rosters[demoMonth].assignments.some(row => row.date === '2026-12-10' && row.employeeId === demoScenarios[1].employeeId)).toBe(true);
    expect(next.rosters[demoMonth].assignments.some(row => row.date === '2026-12-17' && row.employeeId === demoScenarios[1].employeeId)).toBe(false);
    const back = regenerateAfterModelChange(next, { ...next.model, events: next.model.events.filter(row => row.id !== 'absence') });
    expect(validateRoster(back.model, back.rosters[demoMonth]).canPublish).toBe(true);
  });

  it('reuses weekly capacity freed by an absence across a month boundary', () => {
    const workspace = freshWorkspace();
    const first = '2026-04-30', second = '2026-05-01';
    const person = { ...workspace.model.employees[0], hardOff: [], maxWeekDays: 1, worksHolidays: true };
    const rule = { ...workspace.model.rules[0], minimum: 0, calendar: 'daily' as const, weekdayMinimum: {}, dateMinimum: { [first]: 1, [second]: 1 } };
    workspace.model = { ...workspace.model, employees: [person], rules: [rule], allocations: [{id: 'alloc', employeeId: person.id, ruleId: rule.id, kind: 'primary'}], events: [], holidays: [] };
    workspace.rosters['2026-04'] = generateRoster(workspace.model, '2026-04');
    workspace.rosters['2026-05'] = generateRoster(workspace.model, '2026-05', workspace.rosters['2026-04'].assignments);
    expect(workspace.rosters['2026-05'].assignments).toHaveLength(0);
    const next = regenerateAfterModelChange(workspace, { ...workspace.model, events: [{ id: 'leave', employeeId: person.id, date: first, kind: 'comp-off', note: '' }] });
    expect(next.rosters['2026-04'].assignments).toHaveLength(0);
    expect(next.rosters['2026-05'].assignments).toEqual([{date: second, employeeId: person.id, ruleId: rule.id}]);
  });

  it('changes only the date of a new staffing override and keeps an unchanged published month intact', () => {
    const original = sample(demoMonth, '2027-02');
    const date = demoScenarios[0].date;
    const rules = original.model.rules.map(rule => rule.id === 'fable-fern-support'
      ? { ...rule, dateMinimum: { ...rule.dateMinimum, [date]: 0 } } : rule);
    const next = regenerateAfterModelChange(original, { ...original.model, rules });
    expect(next.rosters[demoMonth].assignments.some(row => row.date === date && row.ruleId === 'fable-fern-support')).toBe(false);
    expect(next.rosters['2027-02']).toBe(original.rosters['2027-02']);
  });

  it('automatically reallocates recurring mandatory days off', () => {
    const original = sample(demoMonth);
    const { employeeId, date } = demoScenarios[0];
    const employees = original.model.employees.map(person => person.id === employeeId
      ? { ...person, hardOff: [...person.hardOff, 2] } : person);
    const next = regenerateAfterModelChange(original, { ...original.model, employees });
    const roster = next.rosters[demoMonth];
    expect(roster.assignments.some(row => row.employeeId === employeeId && new Date(row.date).getUTCDay() === 2)).toBe(false);
    expect(roster.assignments).toContainEqual({ date, ruleId: 'fable-fern-cart', employeeId: 'employee-avni-thakur' });
  });
});
