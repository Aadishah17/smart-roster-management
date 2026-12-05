import type { StoredWorkspace, Workspace } from '../src/workspace.js';

export function reviewSnapshot(snapshot: StoredWorkspace, podId: string): StoredWorkspace {
  const ws = snapshot.workspace;
  const model = ws.model;
  const employees = model.employees.filter(e => e.podId === podId);
  const ids = new Set(employees.map(e => e.id));
  const allocations = model.allocations.filter(a => ids.has(a.employeeId));
  const ruleIds = new Set(allocations.map(a => a.ruleId));
  const rosters: Workspace['rosters'] = {};
  for (const r of Object.values(ws.rosters)) {
    const assignments = r.assignments.filter(a => ids.has(a.employeeId));
    for (const a of assignments) ruleIds.add(a.ruleId);
    rosters[r.month] = {month:r.month, status:r.status, assignments};
  }
  const rules = model.rules.filter(r => ruleIds.has(r.id));
  const brandIds = new Set(rules.map(r => r.brandId));
  const processIds = new Set(rules.map(r => r.processId));
  return {revision: snapshot.revision, workspace: {version: 1, rosters, model: {
    employees, allocations, rules, pods:model.pods.filter(p => p.id === podId),
    brands:model.brands.filter(b => brandIds.has(b.id)), processes:model.processes.filter(p => processIds.has(p.id)),
    holidays:model.holidays, events:model.events.filter(e => ids.has(e.employeeId)).map(e => ({...e,note:''})),
  }, workflow:{grants:[],approvals:ws.workflow?.approvals.filter(a => a.podId === podId) ?? [], notices:ws.workflow?.notices ?? []}}};
}
