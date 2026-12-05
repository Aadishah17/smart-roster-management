import { describe, expect, it } from 'vitest';
import type { Model, Roster } from '../src/domain/model';
import { rosterCsv } from '../src/domain/rosterCsv';
import { validateRoster } from '../src/domain/scheduler';

const model: Model = {
  pods: [{ id: 'p', name: 'East', leadId: 'e' }],
  employees: [{ id: 'e', name: 'Renée, "R"', podId: 'p', role: 'Lead', capacity: 1, hardOff: [], preferredOff: [], worksHolidays: true, maxWeekDays: 0 }],
  brands: [{ id: 'b', name: '=Example' }], processes: [{ id: 's', name: 'Support' }],
  rules: [{ id: 'r', brandId: 'b', processId: 's', calendar: 'daily', minimum: 1, weekdayMinimum: {}, dateMinimum: {}, cost: 1, exclusive: false }],
  allocations: [{ id: 'a', employeeId: 'e', ruleId: 'r', kind: 'primary' }],
  events: [{ id: 'l', employeeId: 'e', date: '2028-02-02', kind: 'leave', note: '' }], holidays: [],
};
const roster: Roster = {
  month: '2028-02', status: 'draft',
  assignments: ['2028-02-01', '2028-02-02'].map(date => ({ date, employeeId: 'e', ruleId: 'r' })),
};

describe('monthly roster CSV', () => {
  it('exports the complete leap month, employee status, validated assignments and uncovered demand', () => {
    const csv = rosterCsv(model, roster, validateRoster(model, roster));
    const rows = csv.trimEnd().split('\r\n');
    expect(rows).toHaveLength(1 + 2 * 29);
    expect(rows[1]).toContain('"working"');
    expect(rows[1]).toContain('"Valid"');
    expect(rows[2]).toContain('"leave"');
    expect(rows[2]).toContain('"Invalid"');
    expect(rows[3]).toContain('"free"');
    expect(rows[30]).toContain('"Covered"');
    expect(rows[30]).toContain('"1","1","draft"');
    expect(rows[31]).toContain('"Coverage gap"');
    expect(rows[31]).toContain('"1","0","draft"');
    expect(rows.at(-1)).toContain('2028-02-29');
  });

  it('encodes spreadsheet-safe, quoted UTF-8 labels', () => {
    const csv = rosterCsv(model, roster, validateRoster(model, roster));
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Renée, ""R"""');
    expect(csv).toContain('"\'=Example"');
  });

  it('retains unresolved assignments to a removed employee in draft exports', () => {
    const removedEmployee = { ...model, employees: [] };
    const csv = rosterCsv(removedEmployee, roster, validateRoster(removedEmployee, roster));
    expect(csv).toContain('"Employee","2028-02-01","e","","Removed employee","\'=Example","Support","Invalid"');
    expect(csv).toContain('"Coverage","2028-02-01","","","Coverage gap","\'=Example","Support","","1","0"');
  });
});
