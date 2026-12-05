import { useMemo, useState } from 'react';
import type { Assignment, Model, Roster } from './domain/model';
import { monthDates, weekday } from './domain/model';
import { alternativeRoster, validateRoster } from './domain/scheduler';
import './alternatives.css';

interface Props {
  model: Model;
  roster: Roster;
  related: Assignment[];
  saving: boolean;
  onApply: (plan: Roster) => Promise<boolean> | void;
}

function summarize(model: Model, roster: Roster, related: Assignment[]) {
  const { coverage, conflicts, preferences, validAssignments } = validateRoster(model, roster, related);
  const byEmployee = new Map(model.employees.map(({ id }) => [id, new Set<string>()]));
  const backups = new Set(model.allocations.filter(row => row.kind === 'backup').map(row => JSON.stringify([row.employeeId, row.ruleId])));
  let backupCount = 0;
  for (const row of validAssignments) {
    byEmployee.get(row.employeeId)?.add(row.date);
    if (backups.has(JSON.stringify([row.employeeId, row.ruleId]))) backupCount++;
  }
  let mostWork = 0;
  let mostWeekends = 0;
  for (const dates of byEmployee.values()) {
    mostWork = Math.max(mostWork, dates.size);
    mostWeekends = Math.max(mostWeekends, [...dates].filter(date => [0, 6].includes(weekday(date))).length);
  }
  const metrics = [
    conflicts.length,
    coverage.reduce((sum, row) => sum + Math.max(0, row.required - row.actual), 0),
    preferences.length,
    backupCount,
    model.employees.length ? monthDates(roster.month).length - mostWork : '—',
    mostWeekends,
  ];
  return { metrics, byEmployee };
}

function assignmentsByProcess(roster: Roster) {
  const groups = new Map<string, string[]>();
  for (const row of roster.assignments) {
    const key = JSON.stringify([row.date, row.ruleId]);
    const group = groups.get(key) ?? [];
    group.push(row.employeeId);
    groups.set(key, group);
  }
  for (const group of groups.values()) group.sort();
  return groups;
}

function differences(current: Roster, preview: Roster) {
  const before = assignmentsByProcess(current);
  const after = assignmentsByProcess(preview);
  const rows = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const left = before.get(key) ?? [];
    const right = after.get(key) ?? [];
    if (JSON.stringify(left) === JSON.stringify(right)) continue;
    const [date, ruleId] = JSON.parse(key) as [string, string];
    rows.push({ date, ruleId, left, right });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.ruleId.localeCompare(b.ruleId));
}

const measures = ['Mandatory issues', 'Unfilled positions', 'Preferred days off worked', 'Backup assignments', 'Fewest days without work for one employee', 'Most weekend days worked by one employee'];

export default function Alternatives({ model, roster, related, saving, onApply }: Props) {
  const [strategy, setStrategy] = useState<'rotation' | 'continuity'>('rotation');
  const [chosenDate, setChosenDate] = useState('');
  const [weekIndex, setWeekIndex] = useState(0);
  const [saveFailed, setSaveFailed] = useState(false);
  const preview = useMemo(() => alternativeRoster(model, roster, related, strategy), [model, roster, related, strategy]);
  const current = useMemo(() => summarize(model, roster, related), [model, roster, related]);
  const proposed = useMemo(() => summarize(model, preview, related), [model, preview, related]);
  const changes = useMemo(() => differences(roster, preview), [roster, preview]);
  const dates = [...new Set(changes.map(change => change.date))];
  const date = dates.includes(chosenDate) ? chosenDate : dates[0];
  const names = (ids: string[]) => ids.map(id => model.employees.find(person => person.id === id)?.name ?? id).join(', ') || 'Unassigned';
  const weeks: string[][] = [];
  for (const day of monthDates(roster.month)) {
    if (!weeks.length || weekday(day) === 1) weeks.push([]);
    weeks[weeks.length - 1].push(day);
  }
  const week = weeks[weekIndex] ?? [];
  return <section className="plan-comparison">
    <label>Alternative plan
      <select value={strategy} onChange={event => { setStrategy(event.target.value as typeof strategy); setSaveFailed(false); }}>
        <option value="rotation">Balance weekly rest across eligible staff</option>
        <option value="continuity">Prioritize primary staff</option>
      </select>
    </label>
    <p>{strategy === 'rotation'
      ? 'Eligible backups join the rotation to spread working days and weekend duties. Manual edits stay in place.'
      : 'Primary staff get first choice after days-off preferences. Working days and weekend duties break ties. Manual edits stay in place.'}</p>
    <table><caption>Monthly plan comparison</caption>
      <thead><tr><th scope="col">Measure</th><th scope="col">Current</th><th scope="col">Alternative</th></tr></thead>
      <tbody>{measures.map((label, i) => <tr key={label}><th scope="row">{label}</th><td>{current.metrics[i]}</td><td>{proposed.metrics[i]}</td></tr>)}</tbody>
    </table>
    <details><summary>Weekly rest by employee</summary>
      <label>Week in roster month
        <select value={weekIndex} onChange={event => setWeekIndex(Number(event.target.value))}>
          {weeks.map((days, i) => <option key={days[0]} value={i}>{days[0]} – {days[days.length - 1]}</option>)}
        </select>
      </label>
      <p>Days without a valid assignment in the selected period, including leave, holidays and weekly offs.</p>
      <table><caption>Days without work per employee</caption><thead><tr><th scope="col">Employee</th><th scope="col">Current</th><th scope="col">Alternative</th></tr></thead>
        <tbody>{model.employees.map(employee => <tr key={employee.id}><th scope="row">{employee.name}</th>
          <td>{week.filter(day => !current.byEmployee.get(employee.id)?.has(day)).length}</td>
          <td>{week.filter(day => !proposed.byEmployee.get(employee.id)?.has(day)).length}</td></tr>)}</tbody>
      </table>
    </details>
    {changes.length > 0 ? <>
      <label>Changed assignments by date
        <select value={date} onChange={event => setChosenDate(event.target.value)}>
          {dates.map(day => <option key={day}>{day}</option>)}
        </select>
      </label>
      <ul className="plan-differences">{changes.filter(change => change.date === date).map(change => {
        const rule = model.rules.find(item => item.id === change.ruleId);
        const brand = model.brands.find(item => item.id === rule?.brandId)?.name;
        const process = model.processes.find(item => item.id === rule?.processId)?.name;
        return <li key={change.ruleId}><strong>{brand && process ? [brand, process].join(' · ') : change.ruleId}</strong>
          <span>Current · {names(change.left)}</span><span>Alternative · {names(change.right)}</span></li>;
      })}</ul>
      <p>{changes.length} brand-process assignments would change across {dates.length} {dates.length === 1 ? 'date' : 'dates'}.</p>
      <button className="button button-primary" type="button" disabled={saving} onClick={async () => {
        setSaveFailed((await onApply(preview)) === false);
      }}>Apply as draft</button>
    </> : <p role="status">Both plans assign the same employees on every date.</p>}
    {saveFailed && <p role="alert">The alternative could not be saved. Close this dialog to review the workspace error.</p>}
  </section>;
}
