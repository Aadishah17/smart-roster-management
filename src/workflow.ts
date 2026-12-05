import { isMonth } from './domain/model.js';
import type { Roster } from './domain/model.js';
import type { Workspace } from './workspace.js';

export type WorkflowAction = { kind: 'approve'; podId: string; month: string }
  | { kind: 'invite'; podId: string; digest: string };
export interface Workflow {
  grants: { podId: string; leadId: string; digest: string }[];
  approvals: { month: string; podId: string; leadId: string; at: string }[];
  notices: { month: string; at: string; message: string }[];
}
export type WorkflowActor = 'operations' | 'local' | { podId: string };
export class WorkflowError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function requiredPods(workspace: Workspace) {
  const active = new Set(workspace.model.employees.map(employee => employee.podId));
  return workspace.model.pods.filter(pod => active.has(pod.id));
}
export function allPodsApproved(workspace: Workspace, month: string) {
  return requiredPods(workspace).every(pod => !!pod.leadId && workspace.workflow?.approvals.some(
    approval => approval.month === month && approval.podId === pod.id && approval.leadId === pod.leadId));
}

function samePlan(left?: Roster, right?: Roster) {
  return !!left && !!right && JSON.stringify(left.assignments) === JSON.stringify(right.assignments)
    && JSON.stringify(left.manualEdits ?? []) === JSON.stringify(right.manualEdits ?? []);
}

function configurationForMonth(workspace: Workspace, month: string) {
  const {events, holidays, ...rules} = workspace.model;
  return JSON.stringify({...rules, events: events.filter(event => event.date.startsWith(month)), holidays: holidays.filter(day => day.date.startsWith(month))});
}

export function applyWorkflow(previous: Workspace, proposed: Workspace, actor: WorkflowActor,
  mode: 'edit' | 'reset' | 'undo' = 'edit', at = new Date().toISOString()): Workspace {
  const { workflowAction: action, workflow: _ignore, ...snapshot } = proposed;
  const next = { ...snapshot, rosters: { ...snapshot.rosters } };
  const { grants = [], approvals = [], notices = [] } = previous.workflow ?? {};
  const planChanged = (month: string) => !samePlan(previous.rosters[month], next.rosters[month])
    || configurationForMonth(previous,month) !== configurationForMonth(next,month);
  const lead = typeof actor === 'object';
  if (lead && (action?.kind !== 'approve' || mode !== 'edit' || JSON.stringify(previous.model) !== JSON.stringify(next.model)
    || JSON.stringify(previous.rosters) !== JSON.stringify(next.rosters))) {
    throw new WorkflowError(403, 'This review link can only approve its own pod.');
  }
  const sourceApprovals = mode === 'undo' ? proposed.workflow?.approvals ?? [] : approvals;
  const state: Workflow = {
    grants: grants.filter(g => mode !== 'reset' && next.model.pods.some(p => p.id === g.podId && p.leadId === g.leadId)),
    approvals: sourceApprovals.filter(a => (mode === 'undo' || !planChanged(a.month)) && !!next.rosters[a.month]),
    notices: [...notices],
  };
  if (action) {
    if (mode !== 'edit' || !['invite', 'approve'].includes(action.kind)) throw new WorkflowError(400, 'Invalid review action.');
    const pod = requiredPods(next).find(p => p.id === action.podId);
    if (!pod?.leadId) throw new WorkflowError(400, 'Assign a lead to this pod before requesting approval.');
    if (action.kind === 'invite') {
      if (lead || typeof action.digest !== 'string' || !/^[a-f0-9]{64}$/.test(action.digest)) throw new WorkflowError(403, 'Invalid pod invitation.');
      state.grants = state.grants.filter(g => g.podId !== pod.id);
      state.grants.push({ podId: pod.id, leadId: pod.leadId, digest: action.digest });
    } else {
      if (!(actor === 'local' || (lead && actor.podId === pod.id))) throw new WorkflowError(403, 'Use the assigned pod lead review link to approve.');
      if (!isMonth(action.month) || next.rosters[action.month]?.status !== 'draft') throw new WorkflowError(400, 'Only a saved draft can receive pod approval.');
      if (!state.approvals.some(a => a.podId === pod.id && a.month === action.month)) state.approvals.push({podId: pod.id, leadId: pod.leadId, month: action.month, at});
    }
  }
  const result = { ...next, workflow: state };
  for (const month of new Set([...Object.keys(previous.rosters), ...Object.keys(next.rosters)])) {
    const old = previous.rosters[month];
    let roster = next.rosters[month];
    if (mode === 'edit' && previous.rosters[month]?.status === 'published' && roster?.status === 'published' && planChanged(month)) {
      roster = next.rosters[month] = {...roster, status: 'draft'};
    }
    const wasPublished = old?.status === 'published';
    const publishing = roster?.status === 'published' && (!wasPublished || planChanged(month));
    if (publishing && mode !== 'undo' && !allPodsApproved(result, month)) throw new WorkflowError(422, 'Collect current pod lead approvals before operations publishes this roster.');
    let message = '';
    if (wasPublished && roster?.status !== 'published') {
      message = roster ? 'Published roster reopened for review. Check the revised schedule.' : 'Published roster removed from the workspace.';
    } else if (publishing) message = 'Operations approved and published the roster.';
    if (message) state.notices.unshift({ month, at, message });
  }
  state.notices = state.notices.slice(0, 100);
  return state.approvals.length || state.grants.length || state.notices.length ? result : next;
}
