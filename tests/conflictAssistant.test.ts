import { describe, expect, it } from 'vitest';
import { explainConflict, questionIntent } from '../src/domain/conflictAssistant';
import { createDemoModel, demoMonth, demoScenarios } from '../src/domain/seed';
import { generateRoster, repairRoster, validateRoster } from '../src/domain/scheduler';

describe('on-device conflict assistant', () => {
  it.each([
    ['What caused the uncovered shift?', 'cause'],
    ['Which replacement staff could help?', 'people'],
    ['How should we fix the issue?', 'repair'],
    ['How many positions are still open?', 'coverage'],
    ['What will the weather be tomorrow?', undefined],
    ['', undefined],
  ])('classifies or declines: %s', (query, expected) => expect(questionIntent(query!)).toBe(expected));

  it('explains the shared-team leave from current validator evidence', () => {
    const model = createDemoModel();
    const roster = generateRoster(model, demoMonth);
    const { date, employeeId } = demoScenarios[1];
    model.events.push({ date, employeeId, id: 'leave', kind: 'leave', note: '' });
    const repaired = repairRoster(model, roster, [date]);
    const conflict = validateRoster(model, repaired).conflicts.find(issue => issue.date === date && issue.ruleId === 'forma-field-support')!;
    expect(explainConflict(conflict, model.employees, 'How many positions are still open?').summary).toContain('1 of 2');
    const people = explainConflict(conflict, model.employees, 'Which backup candidates are available?');
    expect(people.evidence).toEqual(expect.arrayContaining([expect.stringMatching(/Priya Menon.+leave/i), expect.stringMatching(/Rohan Das.+already/i)]));
    expect(people.summary).toContain('no eligible person');
    expect(explainConflict(conflict, model.employees).summary).toBe(conflict.message);
    expect(explainConflict(conflict, model.employees, 'How can I fix this issue?').summary).toBe(conflict.action);
    expect(explainConflict(conflict, model.employees, 'temperature tomorrow').evidence).toEqual([]);
  });
});
