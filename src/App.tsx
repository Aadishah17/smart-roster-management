import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowRight, CalendarDays, CalendarRange, Check, ChevronLeft, ChevronRight, CircleHelp, Link2,
  ClipboardCheck, Clock3, Database, LayoutGrid, ListRestart, RefreshCw, Settings2, ShieldAlert,
  UsersRound, X,
} from 'lucide-react';
import RosterView from './Roster';
import Settings from './Settings';
import Alternatives from './Alternatives';
import { RosterExport } from './RosterExport';
import { regenerateAfterModelChange } from './domain/regeneration';
import { ApprovalPanel, NotificationFeed } from './ApprovalPanel';
import { allPodsApproved, applyWorkflow } from './workflow';
import { isMonth, monthDates, monthLabel } from './domain/model';
import type { EmployeeEvent, Model, Roster } from './domain/model';
import { generateRoster, repairRoster, validateRoster } from './domain/scheduler';
import { demoMonth, demoScenarios } from './domain/seed';
import { freshWorkspace, openWorkspace, readWorkspace, writeWorkspace } from './workspace';
import type { Workspace } from './workspace';
import { createSharedAccess, readSharedWorkspace, writeSharedWorkspace } from './sharedWorkspace';

type StoredWorkspace = Awaited<ReturnType<typeof readWorkspace>>;
type SaveMode = 'edit' | 'reset' | 'undo';
type Page = 'roster' | 'configuration';
type Modal = 'demo' | 'reset' | 'undo' | 'guide' | 'share' | 'compare';
const centralHost = import.meta.env.MODE === 'central' || import.meta.env.MODE === 'firebase';

function otherAssignments(workspace: Workspace, month: string) {
  return Object.values(workspace.rosters).filter((record) => record.month !== month).flatMap((record) => record.assignments);
}

function replaceRoster(workspace: Workspace, roster: Roster): Workspace {
  const next = { ...workspace, rosters: { ...workspace.rosters, [roster.month]: roster } };
  for (const record of Object.values(next.rosters)) {
    if (record.status === 'published' && !validateRoster(next.model, record, otherAssignments(next, record.month)).canPublish) {
      next.rosters[record.month] = { ...record, status: 'draft' };
    }
  }
  return next;
}

function moveMonth(month: string, direction: number) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + direction);
  return date.toISOString().slice(0, 7);
}

function AppDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="app-dialog" aria-labelledby="app-dialog-title" onClose={onClose}>
      <div className="app-dialog-heading">
        <h2 id="app-dialog-title">{title}</h2>
        <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose}><X size={20} /></button>
      </div>
      {children}
    </dialog>
  );
}

export default function App() {
  const [stored, setStored] = useState<StoredWorkspace>();
  const [page, setPage] = useState<Page>('roster');
  const [month, setMonth] = useState(() => {
    const selected = new URL(window.location.href).searchParams.get('month');
    return selected && isMonth(selected) ? selected : demoMonth;
  });
  const [modal, setModal] = useState<Modal>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [saving, setSaving] = useState(false);
  const [sharedAccess, setSharedAccess] = useState<ReturnType<typeof createSharedAccess>>();
  const [initialError, setInitialError] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<StoredWorkspace>();
  const [copied, setCopied] = useState(false);
  const database = useRef<IDBDatabase>(null);
  const saveLock = useRef(false);

  useEffect(() => {
    let disposed = false;
    async function load() {
      try {
        if (centralHost) {
          const access = createSharedAccess();
          const result = await readSharedWorkspace(access.key);
          if (!disposed) { setSharedAccess(access); setStored(result); }
          return;
        }
        const connection = await openWorkspace();
        database.current = connection;
        const result = await readWorkspace(connection);
        if (!disposed) setStored(result);
      } catch (cause) {
        if (centralHost) {
          if (!disposed) {
            setInitialError(true);
            setError(cause instanceof Error ? cause.message : 'The shared database could not be reached.');
          }
          return;
        }
        database.current?.close();
        database.current = null;
        if (!disposed) {
          setStored({ workspace: freshWorkspace(), revision: 0 });
          setStorageWarning('Saved data is unavailable in this browser. Changes in this tab will last until you reload.');
        }
      }
    }
    void load();
    return () => {
      disposed = true;
      database.current?.close();
    };
  }, []);

  const revision = stored?.revision;
  const leadView = Boolean(sharedAccess?.podId);
  useEffect(() => {
    if (revision === undefined || (!sharedAccess && !database.current)) return;
    let active = true;
    let checking = false;
    async function check() {
      if (checking || document.hidden || saveLock.current) return;
      checking = true;
      try {
        const latest = sharedAccess ? await readSharedWorkspace(sharedAccess.key) : await readWorkspace(database.current!);
        if (active && latest.revision > revision!) setAvailableUpdate(latest);
      } catch {
        // A transient polling failure leaves the current editor intact.
      } finally { checking = false; }
    }
    const timer = window.setInterval(check, 30000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [revision, sharedAccess]);

  const workspace = stored?.workspace;
  const roster = workspace?.rosters[month];
  const related = useMemo(() => workspace ? otherAssignments(workspace, month) : [], [workspace, month]);
  const validation = useMemo(() => workspace && roster && !leadView
    ? validateRoster(workspace.model, roster, related)
    : undefined, [workspace, roster, related, leadView]);

  async function save(next: Workspace, status: string, mode: SaveMode = 'edit') {
    if (!stored || saveLock.current) return false;
    saveLock.current = true;
    setSaving(true);
    setError('');
    try {
      const inMemoryBackup = mode === 'reset' ? stored.workspace : mode === 'edit' ? stored.backup : undefined;
      const updated = sharedAccess ? await writeSharedWorkspace(sharedAccess.key, stored, next, mode) : database.current
        ? await writeWorkspace(database.current, stored, next, mode)
        : { workspace: applyWorkflow(stored.workspace, next, 'local', mode), revision: stored.revision + 1, backup: inMemoryBackup };
      setStored(updated);
      setMessage(status);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The change could not be saved.');
      return false;
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  function launchPage(destination: Page) {
    setPage(destination);
    window.scrollTo(0, 0);
  }

  function selectMonth(selected: string) {
    if (!isMonth(selected)) return;
    setMonth(selected);
    setMessage('');
    setError('');
  }

  function generate() {
    if (!workspace) return;
    // A second run keeps keyed manual edits. Reset restores a completely fresh scenario.
    const next = roster
      ? repairRoster(workspace.model, roster, monthDates(month), otherAssignments(workspace, month))
      : generateRoster(workspace.model, month, otherAssignments(workspace, month));
    void save(replaceRoster(workspace, next), `${monthLabel(month)} draft generated. You can review or edit coverage before publishing.`);
  }

  function repair(dates: string[]) {
    if (!workspace || !roster || !dates.length) return;
    const next = repairRoster(workspace.model, roster, dates, otherAssignments(workspace, month));
    const after = validateRoster(workspace.model, next, otherAssignments(workspace, month));
    const count = after.conflicts.length;
    void save(replaceRoster(workspace, next), count
      ? `Repair checked ${dates.length} ${dates.length === 1 ? 'day' : 'days'}. ${count} mandatory ${count === 1 ? 'issue remains' : 'issues remain'}.`
      : 'Repair complete. All mandatory checks pass.');
  }

  async function editAssignments(date: string, ruleId: string, employeeIds: string[]) {
    if (!workspace || !roster || date.slice(0, 7) !== month || !workspace.model.rules.some((rule) => rule.id === ruleId)) return false;
    const assignments = roster.assignments.filter((entry) => entry.date !== date || entry.ruleId !== ruleId);
    assignments.push(...[...new Set(employeeIds)].map((employeeId) => ({ date, ruleId, employeeId, manual: true })));
    const manualEdits = (roster.manualEdits ?? []).filter((entry) => entry.date !== date || entry.ruleId !== ruleId);
    manualEdits.push({ date, ruleId });
    const next: Roster = { ...roster, status: 'draft', assignments, manualEdits };
    return save(replaceRoster(workspace, next), 'Manual schedule edit saved and checked.');
  }

  async function clearManualAssignment(date: string, ruleId: string) {
    if (!workspace || !roster || date.slice(0, 7) !== month) return false;
    const assignments = roster.assignments.filter((entry) => entry.date !== date || entry.ruleId !== ruleId);
    const manualEdits = (roster.manualEdits ?? []).filter((entry) => entry.date !== date || entry.ruleId !== ruleId);
    const next = repairRoster(workspace.model, { ...roster, assignments, manualEdits }, [date], otherAssignments(workspace, month));
    return save(replaceRoster(workspace, next), 'Automatic scheduling restored for this process and date.');
  }

  async function changeModel(model: Model) {
    return workspace ? save(regenerateAfterModelChange(workspace, model), 'Configuration saved. Affected rosters have been recalculated.') : false;
  }

  async function addEvent(event: EmployeeEvent, demo = false) {
    if (!workspace) return false;
    if (!workspace.model.employees.some((employee) => employee.id === event.employeeId)) {
      setError('That employee is no longer in this workspace. Restore the demo data to use this scenario.');
      return false;
    }
    if (workspace.model.events.some((item) => item.employeeId === event.employeeId && item.date === event.date && (demo || item.id !== event.id))) {
      setError('This employee already has an availability entry for that day. Edit it in Configuration.');
      return false;
    }
    const events = [...workspace.model.events.filter((item) => item.id !== event.id), event];
    const next = regenerateAfterModelChange(workspace, { ...workspace.model, events });
    const saved = await save(next, 'Availability saved. Affected assignments have been regenerated and checked.');
    if (saved) {
      if (demo) {
        setMonth(demoMonth);
        launchPage('roster');
        setModal(undefined);
      }
    }
    return saved;
  }

  function publish() {
    if (!workspace || !roster || !validation?.canPublish || leadView || !allPodsApproved(workspace, month)) return;
    void save(replaceRoster(workspace, { ...roster, status: 'published' }), `${monthLabel(month)} roster published in this workspace.`);
  }

  async function reset(mode: 'reset' | 'undo') {
    if (!stored) return;
    const next = mode === 'reset' ? freshWorkspace() : stored.backup;
    if (!next) return;
    const result = await save(next, mode === 'reset' ? 'The original demo data has been restored.' : 'Your previous workspace has been restored.', mode);
    if (result) {
      setModal(undefined);
      setMonth(demoMonth);
      launchPage('roster');
    }
  }

  const model = workspace?.model;
  const mandatory = validation?.conflicts.length ?? 0;
  const requiredRows = validation?.coverage.filter((entry) => entry.required > 0) ?? [];
  const coveredRows = requiredRows.filter((entry) => entry.actual >= entry.required).length;
  const gaps = requiredRows.length - coveredRows;
  const working = new Set(validation?.validAssignments.map(({ employeeId }) => employeeId));
  const stateLabel = roster?.status === 'published' ? 'Published' : roster ? 'Draft' : 'Not generated';

  return (
    <div className="app-layout">
      <a className="skip-link" href="#workspace-main">Skip to workspace</a>
      <aside className="app-sidebar" aria-label="Shiftline">
        <button className="brand-lockup" type="button" onClick={() => launchPage('roster')} aria-label="Shiftline Roster management home">
          <img width="38" height="38" src={`${import.meta.env.BASE_URL}shiftline.svg`} alt="" />
          <span><strong>Shiftline</strong><small>Roster management</small></span>
        </button>
        <nav className="app-nav" aria-label="Main navigation">
          <button aria-current={page === 'roster' ? 'page' : undefined} type="button" onClick={() => launchPage('roster')}><CalendarRange size={19} /> Monthly roster</button>
          {!leadView && <button aria-current={page === 'configuration' ? 'page' : undefined} type="button" onClick={() => launchPage('configuration')}><Settings2 size={19} /> Configuration</button>}
        </nav>
        {!leadView && <div className="app-sidebar-bottom">
          <div className="sidebar-demo">
            <div className="sidebar-demo-heading"><Database size={17} /> Demo workspace</div>
            <p>{centralHost ? 'Fictional teams and brands. Changes are saved to your shared workspace.' : 'Fictional teams and brands. Changes are saved in this browser.'}</p>
            <button type="button" onClick={() => setModal('demo')}>Demo scenarios <ArrowRight size={15} /></button>
          </div>
          {sharedAccess && <button type="button" className="side-link" onClick={() => { setCopied(false); setModal('share'); }}><Link2 size={17} /> Workspace edit link</button>}
          <button className="side-link" type="button" onClick={() => setModal('reset')}><ListRestart size={17} /> Reset demo data</button>
          {stored?.backup && <button className="side-link" type="button" onClick={() => setModal('undo')}><RefreshCw size={17} /> Undo demo reset</button>}
        </div>}
      </aside>

      <main id="workspace-main" className="app-main" tabIndex={-1}>
        <div className="app-topbar">
          <div className="app-breadcrumb"><LayoutGrid size={16} /><span>Operations</span><ChevronRight size={13} /><strong>{page === 'roster' ? 'Roster' : 'Configuration'}</strong></div>
          <button className="app-top-help" type="button" onClick={() => setModal('guide')}><CircleHelp size={16} /> Scheduling guide</button>
        </div>

        <div className="app-content">
          {availableUpdate && stored && availableUpdate.revision > stored.revision && <div className="app-feedback" role="status">
            A newer version of this workspace is available.
            <button type="button" className="button button-subtle" disabled={saving} onClick={() => {
              setStored(availableUpdate); setAvailableUpdate(undefined); setMessage('Latest roster and notifications loaded.'); setError('');
            }}>Load changes</button>
          </div>}
          {workspace && <NotificationFeed workspace={workspace} />}
          {storageWarning && <div className="app-feedback app-feedback-error" role="status">{storageWarning}</div>}
          {error && <div className="app-feedback app-feedback-error" role="alert"><ShieldAlert size={17} /> {error}<button type="button" className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15} /></button></div>}
          {!model ? (initialError ? <button className="button button-primary" type="button" onClick={() => window.location.reload()}>Retry opening workspace</button> : <p className="app-loading" role="status">Opening the demo workspace…</p>) : page === 'configuration' ? (
            <>
              <div className="app-heading">
                <div><h1>Configuration</h1><p>Manage the people, client rules and approved availability behind your roster.</p></div>
                <button className="button button-subtle" type="button" onClick={() => launchPage('roster')}><CalendarDays size={17} /> Back to roster</button>
              </div>
              {message && <p className="app-feedback" role="status"><Check size={16} /> {message}</p>}
              <Settings model={model} onChange={changeModel} />
            </>
          ) : (
            <>
              <div className="app-heading">
                <div><h1>{leadView ? 'Pod roster review' : 'Monthly roster'}</h1><p>{leadView ? 'Review your pod’s assignments and record your decision.' : 'Plan staffing and check coverage across teams, brands and processes.'}</p></div>
                {!leadView && <div className="app-heading-actions">
                  <button className="button button-primary" type="button" onClick={generate} disabled={saving}><RefreshCw size={16} /> {roster ? 'Regenerate roster' : 'Generate roster'}</button>
                  {roster && <button className="button button-subtle" type="button" onClick={publish} disabled={saving || !validation?.canPublish || !allPodsApproved(workspace!, month) || roster.status === 'published'} aria-describedby={mandatory ? 'publish-help' : undefined}><ClipboardCheck size={17} /> {roster.status === 'published' ? 'Published' : 'Publish roster'}</button>}
                  {roster && <button type="button" className="button button-subtle" onClick={() => setModal('compare')}>Compare plans</button>}
                  {roster && validation && <RosterExport model={model} roster={roster} validation={validation} />}
                </div>}
              </div>

              <div className="app-period">
                <div className="month-picker" role="group" aria-label="Choose roster month">
                  <button className="icon-button" type="button" aria-label="Previous month" disabled={!isMonth(moveMonth(month, -1))} onClick={() => selectMonth(moveMonth(month, -1))}><ChevronLeft size={18} /></button>
                  <label><span className="sr-only">Roster month</span><input type="month" min="1900-01" max="2199-12" value={month} onChange={(event) => selectMonth(event.currentTarget.value)} /></label>
                  <button className="icon-button" type="button" aria-label="Next month" disabled={!isMonth(moveMonth(month, 1))} onClick={() => selectMonth(moveMonth(month, 1))}><ChevronRight size={18} /></button>
                </div>
                <div className={`app-state${roster?.status === 'published' ? ' is-published' : ''}`}><span />{stateLabel}</div>
                {!leadView && workspace && roster?.status === 'draft' && mandatory === 0 && !allPodsApproved(workspace, month) && <span className="approval-help">Pod lead approvals required before publishing.</span>}
                {mandatory > 0 && <span id="publish-help" className="publish-help">Resolve {mandatory} mandatory {mandatory === 1 ? 'issue' : 'issues'} before publishing.</span>}
              </div>

              {!leadView && <div className="app-metrics" role="group" aria-label="Roster summary">
                <div className="metric-card"><span className="metric-icon"><UsersRound size={18} /></span><div><p>Team members</p><strong>{roster ? `${working.size} / ${model.employees.length}` : model.employees.length}</strong><small>{roster ? 'Assigned at least one day' : `Across ${model.pods.length} operational pods`}</small></div></div>
                <div className="metric-card"><span className="metric-icon"><ClipboardCheck size={18} /></span><div><p>Coverage</p><strong>{roster ? `${requiredRows.length ? Math.round(100 * coveredRows / requiredRows.length) : 100}%` : '—'}</strong><small>{roster ? `${coveredRows.toLocaleString()} of ${requiredRows.length.toLocaleString()} required process-days` : 'Calculated after generation'}</small></div></div>
                <div className={`metric-card${gaps ? ' metric-alert' : ''}`}><span className="metric-icon"><ShieldAlert size={18} /></span><div><p>Coverage gaps</p><strong>{roster ? gaps : '—'}</strong><small>{roster ? `${mandatory} mandatory ${mandatory === 1 ? 'issue' : 'issues'} in total` : 'Checked before publishing'}</small></div></div>
                <div className="metric-card"><span className="metric-icon"><Clock3 size={18} /></span><div><p>Client operations</p><strong>{model.brands.length}</strong><small>{model.rules.length} brand-process rules</small></div></div>
              </div>}

              {message && <p className="app-feedback" role="status"><Check size={16} /> {message}</p>}
              {leadView && !roster && <p>This month has no roster to review.</p>}
              {roster && workspace && <ApprovalPanel workspace={workspace} month={month} access={sharedAccess} saving={saving} save={save} />}
              {!leadView && <RosterView key={month} model={model} roster={roster} validation={validation} onManualChange={editAssignments} onAddEvent={addEvent} onClearManual={clearManualAssignment} onRepair={repair} onSettings={() => launchPage('configuration')} onGenerate={generate} />}
            </>
          )}
        </div>
      </main>

      {modal === 'compare' && workspace && roster && !leadView && <AppDialog title="Compare roster plans" onClose={() => setModal(undefined)}>
        <Alternatives model={workspace.model} roster={roster} related={related} saving={saving} onApply={async plan => {
          const saved = await save(replaceRoster(workspace, plan), 'Alternative saved as the current draft.');
          if (saved) setModal(undefined);
          return saved;
        }} />
      </AppDialog>}
      {modal === 'share' && sharedAccess && (
        <AppDialog title="Workspace edit link" onClose={() => setModal(undefined)}>
          <p>Anyone with this private link can view and edit this workspace. Use it to open the same roster on another device or share it with another manager.</p>
          <label className="shared-link-field">Private edit link <input className="field" readOnly value={sharedAccess.link} onFocus={(event) => event.target.select()} /></label>
          <button type="button" className="button button-primary" onClick={async () => {
            try { await navigator.clipboard.writeText(sharedAccess.link); setCopied(true); }
            catch { document.querySelector<HTMLInputElement>('.shared-link-field input')?.select(); }
          }}>{copied ? 'Copied edit link' : 'Copy private link'}</button>
        </AppDialog>
      )}
      {modal === 'demo' && (
        <AppDialog title="Demo scenarios" onClose={() => setModal(undefined)}>
          <p>Use the original December 2026 dataset to try an absence after generation.</p>
          {!workspace?.rosters[demoMonth] && <p className="dialog-note">Generate the December 2026 roster before applying a scenario.</p>}
          <div className="demo-scenarios">
            {demoScenarios.map((scenario) => {
              const applied = model?.events.some((entry) => entry.employeeId === scenario.employeeId && entry.date === scenario.date);
              return <div key={`${scenario.employeeId}-${scenario.date}`} className="demo-scenario"><h3>{scenario.label}</h3><p>{scenario.description}</p><button disabled={applied || saving || !workspace?.rosters[demoMonth]} type="button" className="button button-subtle" onClick={() => { void addEvent({ id: crypto.randomUUID(), employeeId: scenario.employeeId, date: scenario.date, kind: 'leave', note: scenario.label }, true); }}>{applied ? 'Already applied' : 'Add approved leave'}</button></div>;
            })}
          </div>
          {error && <div className="dialog-note" role="alert">{error}</div>}
        </AppDialog>
      )}
      {(modal === 'reset' || modal === 'undo') && (
        <AppDialog title={modal === 'reset' ? 'Reset demo data?' : 'Restore the pre-reset workspace?'} onClose={() => setModal(undefined)}>
          <p>{modal === 'reset' ? 'This replaces the configuration and rosters in this workspace with the original fictional dataset. You can undo the latest reset from the sidebar.' : 'This restores the configuration and rosters saved before the latest reset. Changes made since that reset will be replaced.'}</p>
          {error && <div className="dialog-note" role="alert">{error}</div>}
          <div className="dialog-actions"><button type="button" className="button button-subtle" onClick={() => setModal(undefined)}>Cancel</button><button type="button" className="button button-primary" disabled={saving || !stored} onClick={() => { void reset(modal); }}>{modal === 'reset' ? 'Reset demo data' : 'Restore workspace'}</button></div>
        </AppDialog>
      )}
      {modal === 'guide' && (
        <AppDialog title="Scheduling guide" onClose={() => setModal(undefined)}>
          <dl className="guide-list">
            <div><dt>Daily staffing</dt><dd>Each process has its own operating calendar and staffing minimum. A holiday or Sunday closes only the processes configured to close that day.</dd></div>
            <div><dt>Eligibility and capacity</dt><dd>Primary and backup allocations both define eligibility. Each assignment uses its configured capacity points. Exclusive work takes the whole day.</dd></div>
            <div><dt>Availability and rest</dt><dd>Approved leave, comp-offs, unavailable dates, fixed weekly offs and configured weekly limits are required. Preferred weekly offs may be used to cover demand.</dd></div>
            <div><dt>Coverage and publishing</dt><dd>Only valid assignments count. Candidate supply can prove a shortage. Other unresolved gaps can require a different arrangement or a rule change. Publishing requires every mandatory check to pass and pod leads to approve the draft.</dd></div>
            <div><dt>Repairing a draft</dt><dd>Repair revisits the selected dates and keeps manual entries when possible. Review any remaining gap or invalid assignment before publishing.</dd></div>
          </dl>
        </AppDialog>
      )}
    </div>
  );
}
