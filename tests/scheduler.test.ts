import { describe, expect, it } from 'vitest';
import type { Assignment, CoverageRule, Employee, Model, Roster } from '../src/domain/model';
import { createDemoModel, demoMonth, demoScenarios } from '../src/domain/seed';
import { employeeDayStatus, generateRoster, repairRoster, requiredCoverage, rosterDates, validateRoster } from '../src/domain/scheduler';

const MONDAY = '2026-02-02';
const TUESDAY = '2026-02-03';
const SUNDAY = '2026-02-08';
const MONTH = '2026-02';

function employee(id: string, overrides: Partial<Employee> = {}): Employee {
  return { id, name: id, podId: 'pod', role: 'Specialist', capacity: 2, worksHolidays: true, hardOff: [], preferredOff: [], maxWeekDays: 0, ...overrides };
}

function coverageRule(id: string, overrides: Partial<CoverageRule> = {}): CoverageRule {
  return { id, brandId: id, processId: 'support', calendar: 'daily', minimum: 0, weekdayMinimum: {}, dateMinimum: { [MONDAY]: 1 }, cost: 1, exclusive: false, ...overrides };
}

function model(employees: Employee[], rules: CoverageRule[], eligible: Array<[employeeId: string, ruleId: string, kind?: 'primary' | 'backup']>): Model {
  return {
    employees,
    pods: [{ id: 'pod', name: 'Pod', leadId: employees[0]?.id ?? '' }],
    brands: rules.map((rule) => ({ id: rule.brandId, name: rule.brandId })),
    processes: [{ id: 'support', name: 'Customer Support' }],
    rules,
    allocations: eligible.map(([employeeId, ruleId, kind = 'primary']) => ({ id: `${employeeId}-${ruleId}`, employeeId, ruleId, kind })),
    events: [],
    holidays: [],
  };
}

function assignment(employeeId: string, ruleId: string, date = MONDAY, manual = false): Assignment {
  return manual ? { employeeId, ruleId, date, manual } : { employeeId, ruleId, date };
}

function draft(assignments: Assignment[] = [], month = MONTH): Roster {
  return { month, status: 'draft', assignments };
}

describe('monthly roster', () => {
  it('generates a deterministic, feasible 32-employee demo month and respects approved events', () => {
    const demo = createDemoModel();
    const roster = generateRoster(demo, demoMonth);
    const checked = validateRoster(demo, roster);
    expect(demo.employees).toHaveLength(32);
    expect(checked.coverage.filter((entry) => entry.required > 0).length).toBeGreaterThan(1_000);
    expect(checked.canPublish).toBe(true);
    expect(checked.conflicts).toEqual([]);
    expect(checked.validAssignments).toHaveLength(roster.assignments.length);
    expect(generateRoster(demo, demoMonth)).toEqual(roster);
    for (const event of demo.events) {
      const person = demo.employees.find(({ id }) => id === event.employeeId)!;
      expect(employeeDayStatus(demo, roster, person, event.date)).toBe(event.kind);
      expect(roster.assignments.some(({ employeeId, date }) => employeeId === event.employeeId && date === event.date)).toBe(false);
    }
  });

  it('handles leap and ordinary February, and rejects out-of-month assignments', () => {
    expect(rosterDates('2024-02')).toHaveLength(29);
    expect(rosterDates(MONTH)).toHaveLength(28);
    expect(rosterDates('2026-13')).toEqual([]);
    const team = model([employee('a')], [coverageRule('a')], [['a', 'a']]);
    expect(validateRoster(team, draft([assignment('a', 'a', '2026-02-29')])).conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'invalid-assignment', date: '2026-02-29' }),
    ]));
    expect(validateRoster(team, draft([], '2026-13')).canPublish).toBe(false);
  });

  it('reserves work in an adjacent month on the same Monday–Sunday week', () => {
    const month = '2026-05';
    const prior = '2026-04-30';
    const day = '2026-05-01';
    const team = model([employee('a', { maxWeekDays: 1 })], [coverageRule('a', { dateMinimum: { [prior]: 1, [day]: 1 } })], [['a', 'a']]);
    const neighbor = [assignment('a', 'a', prior)];
    expect(generateRoster(team, month, neighbor).assignments).toEqual([]);
    const checked = validateRoster(team, draft([assignment('a', 'a', day)], month), neighbor);
    expect(checked.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'rest', date: day }),
      expect.objectContaining({ kind: 'shortage', level: 'unresolved', date: day, actual: 0 }),
    ]));
  });

  it('does not reserve neighboring entries invalidated by approved leave or overlapping capacity', () => {
    const month = '2026-05';
    const prior = '2026-04-30';
    const day = '2026-05-01';
    const dates = { [prior]: 1, [day]: 1 };
    const team = model([employee('a', { maxWeekDays: 1 })], [
      coverageRule('a', { dateMinimum: dates }), coverageRule('b', { dateMinimum: { [prior]: 1 }, exclusive: true }),
    ], [['a', 'a'], ['a', 'b']]);
    const expected = [assignment('a', 'a', day)];
    const priorWork = [assignment('a', 'a', prior), assignment('a', 'b', prior)];
    expect(generateRoster(team, month, priorWork).assignments).toEqual(expected);
    expect(validateRoster(team, draft(expected, month), priorWork).canPublish).toBe(true);
    team.events.push({ id: 'leave', employeeId: 'a', date: prior, kind: 'leave', note: 'Approved' });
    expect(generateRoster(team, month, priorWork.slice(0, 1)).assignments).toEqual(expected);
    expect(validateRoster(team, draft(expected, month), priorWork.slice(0, 1)).canPublish).toBe(true);
  });
});

describe('operating calendars and availability', () => {
  it('observes Sunday and holiday closures before daily overrides', () => {
    const daily = coverageRule('a', { minimum: 1, weekdayMinimum: { 1: 2 }, dateMinimum: { [MONDAY]: 3, [TUESDAY]: 0, [SUNDAY]: 4 } });
    const exceptHolidays = { ...daily, calendar: 'except-holidays' } as const;
    const exceptBoth = { ...daily, calendar: 'except-sundays-holidays' } as const;
    const team = model([], [], []);
    team.holidays.push({ id: 'h', date: MONDAY, name: 'Fictional holiday' });
    expect(requiredCoverage(team, daily, MONDAY)).toBe(3);
    expect(requiredCoverage(team, exceptHolidays, MONDAY)).toBe(0);
    expect(requiredCoverage(team, exceptBoth, MONDAY)).toBe(0);
    expect(requiredCoverage(team, daily, SUNDAY)).toBe(4);
    expect(requiredCoverage(team, exceptHolidays, SUNDAY)).toBe(4);
    expect(requiredCoverage(team, exceptBoth, SUNDAY)).toBe(0);
    expect(requiredCoverage(team, daily, '2026-02-09')).toBe(2);
    expect(requiredCoverage(team, daily, TUESDAY)).toBe(0);
  });

  it('proves a shortage for a sole employee on approved leave or a weekly off', () => {
    const team = model([employee('a', { hardOff: [0] })], [coverageRule('a', { dateMinimum: { [MONDAY]: 1, [SUNDAY]: 1 } })], [['a', 'a']]);
    team.events.push({ id: 'leave', employeeId: 'a', date: MONDAY, kind: 'leave', note: '' });
    expect(validateRoster(team, generateRoster(team, MONTH)).conflicts).toEqual([
      expect.objectContaining({ date: MONDAY, required: 1, actual: 0, kind: 'shortage', level: 'proven', options: [expect.objectContaining({ available: false, reason: expect.stringMatching(/approved leave/) })] }),
      expect.objectContaining({ date: SUNDAY, required: 1, actual: 0, kind: 'shortage', level: 'proven', options: [expect.objectContaining({ available: false, reason: expect.stringMatching(/mandatory weekly/) })] }),
    ]);
  });

  it('prefers a worker without a preference conflict and uses a preferred off for coverage when necessary', () => {
    const team = model([employee('a', { preferredOff: [1] }), employee('b')], [coverageRule('a')], [['a', 'a'], ['b', 'a', 'backup']]);
    expect(generateRoster(team, MONTH).assignments).toEqual([assignment('b', 'a')]);
    team.events.push({ id: 'comp', employeeId: 'b', date: MONDAY, kind: 'comp-off', note: '' });
    const roster = generateRoster(team, MONTH);
    const checked = validateRoster(team, roster);
    expect(roster.assignments).toEqual([assignment('a', 'a')]);
    expect(checked.canPublish).toBe(true);
    expect(checked.preferences).toEqual([expect.objectContaining({ employeeId: 'a', date: MONDAY, ruleIds: ['a'] })]);
  });
});

describe('capacity and independent validation', () => {
  it('finds a rearrangement across brands with one-person processes and overlapping eligibility', () => {
    const staff = ['a', 'b', 'c'].map((id) => employee(id, { capacity: 1 }));
    const team = model(staff, ['a', 'b', 'c'].map((id) => coverageRule(id)), [
      ['a', 'a'], ['b', 'a', 'backup'], ['a', 'b'], ['c', 'b', 'backup'], ['a', 'c'], ['c', 'c', 'backup'],
    ]);
    const roster = generateRoster(team, MONTH);
    expect(roster.assignments).toHaveLength(3);
    expect(roster.assignments.find(({ ruleId }) => ruleId === 'a')?.employeeId).toBe('b');
    expect(validateRoster(team, roster).canPublish).toBe(true);
  });

  it('allows compatible shared work, checks distinct headcount, and withholds overbooked work', () => {
    const team = model([employee('a')], [coverageRule('a'), coverageRule('b'), coverageRule('c')], [['a', 'a'], ['a', 'b'], ['a', 'c']]);
    const generated = generateRoster(team, MONTH);
    const checked = validateRoster(team, generated);
    expect(generated.assignments).toHaveLength(2);
    expect(checked.conflicts).toEqual([expect.objectContaining({ kind: 'shortage', level: 'unresolved', required: 1, actual: 0 })]);
    expect(validateRoster(team, draft([assignment('a', 'a'), assignment('a', 'b'), assignment('a', 'c', MONDAY, true)])).validAssignments).toEqual([]);

    team.rules[0]!.dateMinimum[MONDAY] = 2;
    const duplicate = validateRoster(team, draft([assignment('a', 'a'), assignment('a', 'a')]));
    expect(duplicate.validAssignments).toEqual([assignment('a', 'a')]);
    expect(duplicate.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'invalid-assignment', ruleId: 'a', message: expect.stringMatching(/appears twice/) }),
      expect.objectContaining({ kind: 'shortage', ruleId: 'a', required: 2, actual: 1, level: 'proven' }),
    ]));
  });

  it('rejects ineligible employees and exclusive work conflicts when capacity would otherwise fit', () => {
    const team = model([employee('a'), employee('b')], [coverageRule('a', { exclusive: true }), coverageRule('b')], [['a', 'a'], ['a', 'b']]);
    const checked = validateRoster(team, draft([assignment('a', 'a'), assignment('a', 'b'), assignment('b', 'b')]));
    expect(checked.canPublish).toBe(false);
    expect(checked.validAssignments).toEqual([]);
    expect(checked.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'invalid-assignment', employeeIds: ['b'] }),
      expect.objectContaining({ kind: 'capacity', ruleId: 'a', message: expect.stringMatching(/exclusive/) }),
      expect.objectContaining({ kind: 'capacity', ruleId: 'b', message: expect.stringMatching(/exclusive/) }),
    ]));
  });
});

describe('changes after generation', () => {
  it('shows both single-primary gaps and repairs them with an eligible backup on the affected date', () => {
    const demo = createDemoModel();
    const roster = generateRoster(demo, demoMonth);
    const { date, employeeId } = demoScenarios[0]!;
    demo.events.push({ id: 'change', date, employeeId, kind: 'leave', note: 'Approved' });
    const gaps = validateRoster(demo, roster).conflicts.filter((issue) => issue.kind === 'shortage' && issue.date === date);
    expect(gaps.map(({ ruleId }) => ruleId)).toEqual(['fable-fern-cart', 'fable-fern-support']);
    for (const gap of gaps) expect(gap.options).toContainEqual(expect.objectContaining({ employeeId: 'employee-avni-thakur', kind: 'backup', available: true }));
    const repaired = repairRoster(demo, roster, [date]);
    expect(validateRoster(demo, repaired).canPublish).toBe(true);
    expect(repaired.assignments.filter((row) => row.date !== date)).toEqual(roster.assignments.filter((row) => row.date !== date));
  });

  it('picks up an uncovered shared process but leaves under-staffed Support visible', () => {
    const demo = createDemoModel();
    const roster = generateRoster(demo, demoMonth);
    const { date, employeeId } = demoScenarios[1]!;
    demo.events.push({ id: 'change', date, employeeId, kind: 'leave', note: 'Approved' });
    const repaired = repairRoster(demo, roster, [date]);
    const checked = validateRoster(demo, repaired);
    expect(checked.canPublish).toBe(false);
    expect(checked.conflicts).toEqual([
      expect.objectContaining({ date, ruleId: 'forma-field-support', required: 2, actual: 1, level: 'proven' }),
    ]);
    expect(repaired.assignments).toContainEqual({ date, ruleId: 'forma-field-retention', employeeId: 'employee-shreya-kapoor' });
  });

  it('preserves deliberate empty locks and marks any retained invalid manual intent', () => {
    const team = model([employee('a')], [coverageRule('a'), coverageRule('b')], [['a', 'a'], ['a', 'b']]);
    const roster = { ...draft([assignment('a', 'a', MONDAY, true)]), manualEdits: [{ date: MONDAY, ruleId: 'b' }] };
    team.events.push({ id: 'leave', employeeId: 'a', date: MONDAY, kind: 'leave', note: '' });
    const repaired = repairRoster(team, roster, [MONDAY]);
    expect(repaired.assignments).toEqual(roster.assignments);
    expect(repaired.manualEdits).toEqual(roster.manualEdits);
    expect(validateRoster(team, repaired).conflicts).toContainEqual(expect.objectContaining({ kind: 'invalid-assignment', ruleId: 'a' }));
    team.events = [];
    const edited = repairRoster(team, roster, [MONDAY]);
    expect(edited.assignments).toEqual([assignment('a', 'a', MONDAY, true)]);
    expect(validateRoster(team, edited).canPublish).toBe(false);
  });

  it('clears deleted-rule manual rows and locks only on expressly repaired dates', () => {
    const team = model([employee('a')], [coverageRule('a')], [['a', 'a']]);
    const roster: Roster = {
      ...draft([assignment('a', 'deleted', MONDAY, true), assignment('a', 'deleted', TUESDAY, true)]),
      manualEdits: [{ date: MONDAY, ruleId: 'deleted' }, { date: TUESDAY, ruleId: 'deleted' }],
    };
    expect(validateRoster(team, roster).conflicts.filter(({ kind }) => kind === 'invalid-assignment')).toHaveLength(2);
    const repaired = repairRoster(team, roster, [MONDAY]);
    expect(repaired.assignments).toEqual([assignment('a', 'a'), assignment('a', 'deleted', TUESDAY, true)]);
    expect(repaired.manualEdits).toEqual([{ date: TUESDAY, ruleId: 'deleted' }]);
    expect(validateRoster(team, repairRoster(team, repaired, [TUESDAY])).canPublish).toBe(true);
  });
});
