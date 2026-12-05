import { describe, expect, it } from 'vitest';
import type { Model } from '../src/domain/model';
import { weekday } from '../src/domain/model';
import { alternativeRoster, generateRoster, validateRoster } from '../src/domain/scheduler';

function pair(): Model {
  return {
    employees: ['a', 'b'].map(id => ({ id, name: id, role: 'Support', capacity: 1, maxWeekDays: 7,
      hardOff: [], preferredOff: [], worksHolidays: true, podId: 'ops' })),
    pods: [{ id: 'ops', name: 'Operations', leadId: 'a' }],
    brands: [{ id: 'brand', name: 'Brand' }],
    processes: [{ id: 'support', name: 'Support' }],
    rules: [{ id: 'r', brandId: 'brand', processId: 'support', calendar: 'daily', minimum: 1,
      weekdayMinimum: {}, dateMinimum: {}, exclusive: false, cost: 1 }],
    allocations: ['a', 'b'].map(id => ({ id, employeeId: id, ruleId: 'r', kind: 'primary' })),
    events: [], holidays: [],
  };
}

describe('weekly rest rotation and alternative plans', () => {
  it('shares weekly rest and weekend shifts among interchangeable primary staff', () => {
    const model = pair();
    const result = generateRoster(model, '2026-02');
    expect(validateRoster(model, result).canPublish).toBe(true);
    const shifts = result.assignments.filter(row => row.employeeId === 'a');
    expect(shifts).toHaveLength(14);
    expect(shifts.filter(row => [0, 6].includes(weekday(row.date)))).toHaveLength(4);
    const wholeWeek = shifts.filter(row => row.date >= '2026-02-02' && row.date <= '2026-02-08');
    expect([3, 4]).toContain(wholeWeek.length);
  });

  it('preserves locked slots, drafts a genuinely different plan, and leaves the source undisturbed', () => {
    const model = pair();
    model.allocations[1].kind = 'backup';
    const current = generateRoster(model, '2026-02');
    current.status = 'published';
    const fixed = { date: '2026-02-03', ruleId: 'r' };
    const empty = { date: '2026-02-04', ruleId: 'r' };
    current.manualEdits = [fixed, empty];
    current.assignments = current.assignments.filter(row => row.date !== empty.date);
    const snapshot = structuredClone(current);
    const rotated = alternativeRoster(model, current, [], 'rotation');
    expect(rotated.assignments.some(row => row.employeeId === 'b')).toBe(true);
    expect(rotated.assignments.filter(row => row.date === fixed.date || row.date === empty.date))
      .toEqual([{ ...fixed, employeeId: 'a' }]);
    expect(rotated.status).toBe('draft');
    expect(rotated.manualEdits).toEqual([fixed, empty]);
    expect(validateRoster(model, rotated).conflicts.map(row => row.date)).toEqual([empty.date]);
    expect(alternativeRoster(model, rotated, [], 'continuity').assignments).toEqual(current.assignments);
    expect(current).toEqual(snapshot);
  });

  it('counts two processes worked on one date as one workday and is stable across input order', () => {
    const model = pair();
    for (const person of model.employees) person.capacity = 2;
    model.rules.push({ ...model.rules[0], id: 'r2', processId: 'retention' });
    model.processes.push({ id: 'retention', name: 'Retention' });
    model.allocations.push(...model.allocations.map(item => ({ ...item, id: item.id + '2', ruleId: 'r2' })));
    const generated = generateRoster(model, '2026-02');
    const daysA = new Set(generated.assignments.filter(row => row.employeeId === 'a').map(row => row.date));
    expect(generated.assignments).toHaveLength(56);
    expect(daysA.size).toBe(14);
    model.rules.reverse();
    model.employees.reverse();
    model.allocations.reverse();
    expect(generateRoster(model, '2026-02')).toEqual(generated);
  });
});
