import { useState } from 'react';
import type { Workspace } from './workspace';
import { makeReviewLink, type SharedAccess } from './sharedWorkspace';
import { requiredPods } from './workflow';
import { monthLabel } from './domain/model';
import './approval.css';

interface Props {
  workspace: Workspace;
  month: string;
  access?: SharedAccess;
  saving: boolean;
  save: (workspace: Workspace, message: string) => Promise<boolean>;
}
export function ApprovalPanel({workspace, month, access, saving, save}: Props) {
  const [link, setLink] = useState<{podId: string; value: string; digest: string}>();
  const [error, setError] = useState('');
  const roster = workspace.rosters[month];
  if (!roster) return null;
  const pods = requiredPods(workspace).filter(p => !access?.podId || p.id === access.podId);
  async function invite(podId: string) {
    if (!access) return;
    setError('');
    try {
      const invitation = await makeReviewLink(access, podId, month);
      if (await save({...workspace, workflowAction: {kind: 'invite', podId, digest: invitation.digest}}, 'Private pod review link created.')) {
        setLink({podId, value: invitation.link, digest: invitation.digest});
      }
    } catch (cause) {setError(cause instanceof Error ? cause.message : 'Could not create a review link.');}
  }
  const staff = new Map(workspace.model.employees.filter(p => p.podId === access?.podId).map(p => [p.id,p.name]));
  const rules = new Map(workspace.model.rules.map(r => [r.id,r]));
  const brands = new Map(workspace.model.brands.map(b => [b.id,b.name]));
  const processes = new Map(workspace.model.processes.map(p => [p.id,p.name]));
  const rows = access?.podId ? roster.assignments.filter(a => staff.has(a.employeeId)).sort((a,b) => a.date.localeCompare(b.date)) : [];
  return <details className="workflow-panel" open={access?.podId ? true : undefined}>
    <summary>Pod approvals</summary>
    <p>{access?.podId ? 'Review this month’s assignments and approve your pod’s draft.' : access
      ? 'Share a private review link with each pod lead. Operations can publish after every staffed pod approves. Creating another link replaces the previous link for that pod.'
      : 'Browser-local demo: use each pod’s approval button to act as its lead. Operations can then publish the roster.'}</p>
    {error && <p role="alert">{error}</p>}
    <ul>{pods.map(pod => {
      const signed = workspace.workflow?.approvals.find(a => a.month === month && a.podId === pod.id && a.leadId === pod.leadId);
      const lead = workspace.model.employees.find(p => p.id === pod.leadId);
      const invitation = workspace.workflow?.grants.find(g => g.podId === pod.id);
      return <li key={pod.id}><div><strong>{pod.name}</strong><small>{lead?.name ?? 'Assign a pod lead in Configuration'} · {signed ? 'Approved' : 'Pending approval'}</small></div>
        {roster.status === 'draft' && lead && (access && !access.podId
          ? <button type="button" className="button button-subtle" aria-label={'Create review link for ' + pod.name} disabled={saving} onClick={() => void invite(pod.id)}>{invitation ? 'Replace review link' : 'Create review link'}</button>
          : <button type="button" className="button button-subtle" aria-label={'Approve ' + pod.name} disabled={saving || !!signed}
            onClick={() => void save({...workspace, workflowAction:{kind:'approve',podId:pod.id,month}}, pod.name + ' approved.')}>{signed ? 'Approved' : 'Approve ' + pod.name}</button>)}
        {link?.podId === pod.id && invitation?.digest === link.digest && <label>Review link for {pod.name}<input className="field" readOnly value={link.value} onFocus={event => event.currentTarget.select()}/></label>}
      </li>;
    })}</ul>
    {access?.podId && <details><summary>Pod assignments ({rows.length})</summary>
      {rows.length ? <div className="workflow-table"><table><thead><tr>{['Date','Employee','Brand','Process'].map(c => <th key={c}>{c}</th>)}</tr></thead><tbody>
        {rows.map(a => { const rule = rules.get(a.ruleId); return <tr key={[a.date,a.ruleId,a.employeeId].join('/')}><td>{a.date}</td><td>{staff.get(a.employeeId)}</td><td>{brands.get(rule?.brandId ?? '') ?? 'Removed brand'}</td><td>{processes.get(rule?.processId ?? '') ?? 'Removed process'}</td></tr>; })}
      </tbody></table></div> : <p>No assignments for this pod.</p>}</details>}
  </details>;
}

export function NotificationFeed({workspace}: {workspace: Workspace}) {
  const events = workspace.workflow?.notices ?? [];
  return <details className="workflow-panel"><summary>Roster notifications</summary>
    {events.length ? <ol>{events.map((event,i) => <li key={event.at + event.month + i}><div><strong>{monthLabel(event.month)}</strong> {event.message}
      <small><time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time></small></div></li>)}</ol>
      : <p>Publication and changes to published schedules will appear here.</p>}
  </details>;
}
