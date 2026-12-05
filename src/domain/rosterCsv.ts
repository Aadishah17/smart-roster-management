import { monthDates, type Assignment, type Model, type Roster } from './model';
import { employeeDayStatus, type ValidationResult } from './scheduler';

function csvField(value: string | number): string {
  let text = String(value);
  // A quoted formula can still execute when the CSV is opened in a spreadsheet.
  if (/^\s*[=+@-]|^[\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function rosterCsv(model: Model, roster: Roster, validation: ValidationResult): string {
  const rows: (string | number)[][] = [[
    'Record', 'Date', 'Employee', 'Pod', 'Status', 'Brand', 'Process', 'Assignment check',
    'Required staff', 'Valid staff', 'Roster status',
  ]];
  const pods = new Map(model.pods.map(pod => [pod.id, pod.name]));
  const brands = new Map(model.brands.map(brand => [brand.id, brand.name]));
  const processes = new Map(model.processes.map(process => [process.id, process.name]));
  const rules = new Map(model.rules.map(rule => [rule.id, rule]));
  const assignmentKey = (row: Assignment) => JSON.stringify([row.date, row.employeeId, row.ruleId]);
  const valid = new Set(validation.validAssignments.map(assignmentKey));
  const days = new Map<string, Assignment[]>();
  for (const assignment of roster.assignments) {
    const key = assignment.date + '/' + assignment.employeeId;
    const work = days.get(key) ?? [];
    work.push(assignment);
    days.set(key, work);
  }
  for (const date of monthDates(roster.month)) {
    for (const employee of model.employees) {
      const assignments = days.get(date + '/' + employee.id) ?? [];
      const status = employeeDayStatus(model, { ...roster, assignments }, employee, date);
      const leading = ['Employee', date, employee.name, pods.get(employee.podId) ?? employee.podId, status];
      if (!assignments.length) rows.push([...leading, '', '', '', '', '', roster.status]);
      for (const assignment of assignments) {
        const rule = rules.get(assignment.ruleId);
        rows.push([
          ...leading, rule ? brands.get(rule.brandId) ?? rule.brandId : assignment.ruleId,
          rule ? processes.get(rule.processId) ?? rule.processId : '',
          valid.delete(assignmentKey(assignment)) ? 'Valid' : 'Invalid', '', '', roster.status,
        ]);
      }
    }
  }
  // A manually locked draft can retain an assignment after its employee is removed.
  const employees = new Set(model.employees.map(employee => employee.id));
  for (const row of roster.assignments) {
    if (employees.has(row.employeeId)) continue;
    const rule = rules.get(row.ruleId);
    rows.push([
      'Employee', row.date, row.employeeId, '', 'Removed employee',
      rule ? brands.get(rule.brandId) ?? rule.brandId : row.ruleId,
      rule ? processes.get(rule.processId) ?? rule.processId : '',
      'Invalid', '', '', roster.status,
    ]);
  }
  for (const entry of validation.coverage) {
    let status = 'Covered';
    if (entry.required === 0) status = 'No coverage required';
    else if (entry.actual < entry.required) status = 'Coverage gap';
    rows.push([
      'Coverage', entry.date, '', '', status, brands.get(entry.brandId) ?? entry.brandId,
      processes.get(entry.processId) ?? entry.processId, '', entry.required, entry.actual, roster.status,
    ]);
  }
  return '\uFEFF' + rows.map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}
