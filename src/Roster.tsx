import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { AlertCircle, ArrowRight, Building2, CalendarDays, ClipboardList, Filter, Layers3, UserRound, Users, X } from 'lucide-react';
import { calendarLabels, monthDates, weekday, type CoverageRule, type Employee, type EmployeeEvent, type Model, type Roster as MonthRoster } from './domain/model';
import { employeeDayStatus, type CoverageEntry, type RosterConflict, type ValidationResult } from './domain/scheduler';
import { ConflictAssistant } from './ConflictAssistant';
import './roster.css';

interface RosterProps {
  model: Model;
  roster: MonthRoster | undefined;
  validation: ValidationResult | undefined;
  onManualChange: (date: string, ruleId: string, employeeIds: string[]) => Promise<boolean>;
  onClearManual?: (date: string, ruleId: string) => Promise<boolean>;
  onAddEvent: (event: EmployeeEvent) => Promise<boolean>;
  onRepair: (dates: string[]) => void;
  onSettings: () => void;
  onGenerate?: () => void;
}

type View = 'company' | 'pods' | 'brands' | 'processes' | 'employees';
type GridRow = { id: string; kind: 'employee' | 'rule'; title: string; subtitle: string };
type RowGroup = { id: string; title: string; rows: GridRow[] };
type Selection = { date: string; id: string; kind: GridRow['kind'] };
type Editor = { date: string; employee: Employee } | { date: string; rule: CoverageRule };

const views = [
  { id: 'company', name: 'Company', icon: Building2 },
  { id: 'pods', name: 'Pods', icon: Users },
  { id: 'brands', name: 'Brands', icon: Layers3 },
  { id: 'processes', name: 'Processes', icon: ClipboardList },
  { id: 'employees', name: 'Employees', icon: UserRound },
] as const;

const statuses = {
  working: { text: 'W', label: 'Working', style: 'working' },
  'weekly-off': { text: 'Off', label: 'Weekly off', style: 'weekly-off' },
  holiday: { text: 'H', label: 'Holiday off', style: 'holiday' },
  leave: { text: 'L', label: 'Approved leave', style: 'leave' },
  'comp-off': { text: 'CO', label: 'Approved comp-off', style: 'comp-off' },
  unavailable: { text: 'U', label: 'Unavailable', style: 'unavailable' },
  free: { text: '—', label: 'Unassigned', style: 'unassigned' },
  covered: { text: '1/1', label: 'Covered', style: 'covered' },
  gap: { text: '0/1', label: 'Coverage gap', style: 'gap' },
  closed: { text: '—', label: 'No coverage required', style: 'closed' },
};

type Status = keyof typeof statuses;
const employeeLegend: Status[] = ['working', 'weekly-off', 'holiday', 'leave', 'comp-off', 'unavailable', 'free'];
const coverageLegend: Status[] = ['covered', 'gap', 'closed'];
const dateFormatter = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekdays = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const eventOptions = [
  { value: 'leave', label: 'Approved leave' },
  { value: 'comp-off', label: 'Approved comp-off' },
  { value: 'unavailable', label: 'Unavailable' },
] as const;

function dateText(date: string) {
  return dateFormatter.format(new Date(`${date}T00:00:00Z`));
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
}

function keyFor(date: string, id: string) {
  return `${date}|${id}`;
}

function rosterGroups(model: Model, view: View, filter: string): RowGroup[] {
  const employeeRow = (employee: Employee): GridRow => ({ kind: 'employee', id: employee.id, title: employee.name, subtitle: employee.role });
  if (view === 'employees') return [{ id: 'employees', title: '', rows: model.employees.filter((employee) => !filter || employee.id === filter).map(employeeRow) }];
  if (view === 'company' || view === 'pods') {
    return model.pods.filter((pod) => !filter || pod.id === filter).map((pod) => ({
      id: pod.id,
      title: `${pod.name} · Lead: ${model.employees.find((employee) => employee.id === pod.leadId)?.name ?? 'Unassigned'}`,
      rows: model.employees.filter((employee) => employee.podId === pod.id).map(employeeRow),
    }));
  }
  const byBrand = view === 'brands';
  return (byBrand ? model.brands : model.processes).filter((item) => !filter || item.id === filter).map((item) => ({
    id: item.id,
    title: item.name,
    rows: model.rules.filter((rule) => (byBrand ? rule.brandId : rule.processId) === item.id).map((rule): GridRow => ({
      kind: 'rule',
      id: rule.id,
      title: (byBrand ? model.processes.find((process) => process.id === rule.processId) : model.brands.find((brand) => brand.id === rule.brandId))?.name ?? 'Unknown record',
      subtitle: calendarLabels[rule.calendar],
    })),
  })).filter((group) => group.rows.length > 0);
}

function Chip({ kind, children }: { kind: Status; children?: ReactNode }) {
  return <span className="roster-chip" data-kind={statuses[kind].style}>{children ?? statuses[kind].text}</span>;
}

function Dialog({ title, onClose, children, onSubmit }: { title: string; onClose: () => void; children: ReactNode; onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<boolean> }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      setFailed(!await onSubmit(event));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog ref={ref} className="roster-dialog" aria-labelledby="roster-dialog-title" onClose={onClose} onCancel={(event) => { if (saving) event.preventDefault(); }}>
      <form onSubmit={(event) => { void submit(event); }} aria-busy={saving}>
        <div className="roster-dialog-head">
          <h2 id="roster-dialog-title">{title}</h2>
          <button type="button" className="roster-icon-button" aria-label="Close dialog" disabled={saving} onClick={onClose}><X size={17} /></button>
        </div>
        {children}
        {failed && <p role="alert">The change could not be saved. Try again.</p>}
        <div className="roster-dialog-footer">
          <button type="button" className="roster-icon-button" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="submit" className="roster-action" data-variant="primary" disabled={saving}>{saving ? 'Saving…' : title === 'Edit assignments' ? 'Save assignments' : 'Save unavailability'}</button>
        </div>
      </form>
    </dialog>
  );
}

function AssignmentEditor({ date, rule, model, roster, conflict, onClose, onSave }: { date: string; rule: CoverageRule; model: Model; roster: MonthRoster; conflict: RosterConflict | undefined; onClose: () => void; onSave: (employeeIds: string[]) => Promise<boolean> }) {
  const [checked, setChecked] = useState(() => new Set(roster.assignments.filter((assignment) => assignment.date === date && assignment.ruleId === rule.id).map((assignment) => assignment.employeeId)));
  const allocations = model.allocations.filter((allocation) => allocation.ruleId === rule.id);
  const names = new Map(model.employees.map((employee) => [employee.id, employee.name]));
  return (
    <Dialog title="Edit assignments" onClose={onClose} onSubmit={() => onSave([...checked])}>
      <p>{model.brands.find((item) => item.id === rule.brandId)?.name} / {model.processes.find((item) => item.id === rule.processId)?.name} / {dateText(date)}</p>
      <p>Saving revalidates coverage and preserves this manual choice during repair.</p>
      <fieldset>
        <legend>People assigned</legend>
        {allocations.length === 0 && <p>No eligible employees. Add an allocation in Settings.</p>}
        {allocations.map((allocation) => {
          const option = conflict?.options.find((candidate) => candidate.employeeId === allocation.employeeId);
          return <label className="roster-option" key={allocation.id}>
            <input type="checkbox" checked={checked.has(allocation.employeeId)} onChange={(event) => {
              const next = new Set(checked);
              if (event.target.checked) next.add(allocation.employeeId);
              else next.delete(allocation.employeeId);
              setChecked(next);
            }} />
            <span>{names.get(allocation.employeeId) ?? allocation.employeeId}<small>{allocation.kind === 'primary' ? 'Primary' : 'Backup'}{option && !option.available ? ` · ${option.reason}` : ''}</small></span>
          </label>;
        })}
        {[...checked].filter((id) => !allocations.some((allocation) => allocation.employeeId === id)).map((id) => (
          <label className="roster-option" key={id}><input type="checkbox" checked onChange={() => setChecked(new Set([...checked].filter((selected) => selected !== id)))} /><span>{names.get(id) ?? id}<small>Allocation removed. Uncheck to clear the assignment.</small></span></label>
        ))}
      </fieldset>
    </Dialog>
  );
}

function EventEditor({ date, employee, existing, onClose, onSave }: { date: string; employee: Employee; existing: EmployeeEvent | undefined; onClose: () => void; onSave: (event: EmployeeEvent) => Promise<boolean> }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    const values = new FormData(event.currentTarget);
    const kind = eventOptions.find((option) => option.value === values.get('kind'))?.value;
    if (!kind) return false;
    return onSave({ id: existing?.id ?? crypto.randomUUID(), employeeId: employee.id, date, kind, note: String(values.get('note') ?? '').trim() });
  }

  return (
    <Dialog title={existing ? 'Edit unavailability' : 'Record unavailability'} onClose={onClose} onSubmit={submit}>
      <p>{employee.name} / {dateText(date)}</p>
      <label className="roster-form-field">Reason<select name="kind" defaultValue={existing?.kind ?? 'leave'}>{eventOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
      <label className="roster-form-field">Note <input name="note" defaultValue={existing?.note} maxLength={160} placeholder="Optional detail" /></label>
      <p>The roster immediately checks every assignment this employee holds on that date.</p>
    </Dialog>
  );
}

export default function Roster({ model, roster, validation, onManualChange, onClearManual, onAddEvent, onRepair, onSettings, onGenerate }: RosterProps) {
  const [view, setView] = useState<View>('company');
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<Selection>();
  const [focusedCell, setFocusedCell] = useState<{ date: string; id: string }>();
  const [panel, setPanel] = useState<'conflicts' | 'day'>('conflicts');
  const [issueScope, setIssueScope] = useState<'all' | 'date'>('all');
  const [editor, setEditor] = useState<Editor>();
  const inspector = useRef<HTMLElement>(null);
  const boardScroller = useRef<HTMLDivElement>(null);
  const month = roster?.month;
  const dates = useMemo(() => month ? monthDates(month) : [], [month]);
  const groups = useMemo(() => rosterGroups(model, view, filter), [model, view, filter]);
  const rows = useMemo(() => groups.flatMap((group) => group.rows), [groups]);
  const coverage = useMemo(() => new Map(validation?.coverage.map((entry) => [keyFor(entry.date, entry.ruleId), entry])), [validation]);
  const holidays = useMemo(() => new Map(model.holidays.map((holiday) => [holiday.date, holiday.name])), [model.holidays]);
  const employees = useMemo(() => new Map(model.employees.map((employee) => [employee.id, employee])), [model.employees]);
  const rules = useMemo(() => new Map(model.rules.map((rule) => [rule.id, rule])), [model.rules]);
  const ruleNames = useMemo(() => new Map(model.rules.map((rule) => [rule.id, `${model.brands.find((brand) => brand.id === rule.brandId)?.name ?? 'Unknown brand'} / ${model.processes.find((process) => process.id === rule.processId)?.name ?? 'Unknown process'}`])), [model]);
  const activeRoster = useMemo(() => roster ? { ...roster, assignments: validation?.validAssignments ?? [] } : undefined, [roster, validation]);
  const manualKeys = useMemo(() => new Set([...(roster?.manualEdits ?? []).map((entry) => keyFor(entry.date, entry.ruleId)), ...(roster?.assignments ?? []).filter((entry) => entry.manual).map((entry) => keyFor(entry.date, entry.ruleId))]), [roster]);
  const conflicts = validation?.conflicts ?? [];
  const current = selected && dates.includes(selected.date) ? selected : undefined;
  const selectedEmployee = current?.kind === 'employee' ? employees.get(current.id) : undefined;
  const selectedRule = current?.kind === 'rule' ? rules.get(current.id) : undefined;
  const selectedCoverage = current && selectedRule ? coverage.get(keyFor(current.date, selectedRule.id)) : undefined;
  const currentConflicts = current ? conflicts.filter((issue) => issue.date === current.date && (selectedRule ? issue.ruleId === selectedRule.id : issue.employeeIds.includes(current.id))) : [];
  const visibleConflicts = issueScope === 'date' && current ? conflicts.filter((issue) => issue.date === current.date) : conflicts;
  const selectedEmployeeStatus = current && selectedEmployee && activeRoster ? employeeDayStatus(model, activeRoster, selectedEmployee, current.date) : undefined;
  const selectedEmployeeEntries = activeRoster && current && selectedEmployee ? activeRoster.assignments.filter((assignment) => assignment.date === current.date && assignment.employeeId === selectedEmployee.id) : [];
  const selectedEmployeeEvent = current && selectedEmployee ? model.events.find((event) => event.employeeId === selectedEmployee.id && event.date === current.date) : undefined;
  const filterValues = view === 'brands' ? model.brands : view === 'processes' ? model.processes : view === 'employees' ? model.employees : model.pods;
  const filterName = view === 'brands' ? 'brand' : view === 'processes' ? 'process' : view === 'employees' ? 'employee' : 'pod';
  const showsCoverage = view === 'brands' || view === 'processes';
  const focusIsInView = focusedCell && dates.includes(focusedCell.date) && rows.some((row) => row.id === focusedCell.id);
  const tabStop = focusIsInView ? focusedCell : { date: dates[0], id: rows[0]?.id };

  function chooseView(value: View) {
    setView(value);
    setFilter('');
  }

  function inspect(selection: Selection) {
    setSelected(selection);
    setPanel('day');
    if (window.matchMedia('(max-width: 1020px)').matches) requestAnimationFrame(() => inspector.current?.scrollIntoView({ block: 'nearest' }));
  }

  function inspectIssue(issue: RosterConflict) {
    const rule = rules.get(issue.ruleId);
    if (rule) {
      setView('brands');
      setFilter(rule.brandId);
      inspect({ date: issue.date, id: issue.ruleId, kind: 'rule' });
      requestAnimationFrame(() => {
        const scroller = boardScroller.current;
        const cell = scroller?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
        if (scroller && cell) {
          const offset = cell.getBoundingClientRect().left - scroller.getBoundingClientRect().left;
          scroller.scrollLeft += offset - scroller.clientWidth / 2;
        }
      });
    } else {
      const employeeId = issue.employeeIds.find((id) => employees.has(id));
      if (!employeeId) return;
      setView('employees');
      setFilter(employeeId);
      inspect({ date: issue.date, id: employeeId, kind: 'employee' });
    }
  }

  function renderCell(row: GridRow, date: string) {
    const entry = coverage.get(keyFor(date, row.id));
    const employee = employees.get(row.id);
    let kind: Status = 'closed';
    let cellText: string | undefined;
    let cellLabel = '';
    if (row.kind === 'rule') {
      kind = !entry?.required ? 'closed' : entry.actual >= entry.required ? 'covered' : 'gap';
      if (entry?.required) {
        cellText = `${entry.actual}/${entry.required}`;
        cellLabel = `, ${entry.actual} of ${entry.required} staffed`;
      }
    } else if (employee && activeRoster) kind = employeeDayStatus(model, activeRoster, employee, date);
    const isManual = row.kind === 'rule' && manualKeys.has(keyFor(date, row.id));
    const label = `${row.title}, ${dateText(date)}, ${statuses[kind].label}${cellLabel}${isManual ? ', manual edit' : ''} (${cellText ?? statuses[kind].text})`;
    return (
      <td key={date} data-weekend={weekday(date) === 0 || weekday(date) === 6}>
        <button type="button" className="roster-cell" aria-label={label} title={label} aria-controls="roster-review-content"
          aria-current={current?.id === row.id && current.date === date ? true : undefined}
          tabIndex={tabStop?.id === row.id && tabStop.date === date ? 0 : -1}
          onFocus={() => setFocusedCell((previous) => previous?.id === row.id && previous.date === date ? previous : { date, id: row.id })}
          onKeyDown={(event) => navigateGrid(event, row.id, date)}
          onClick={() => inspect({ date, id: row.id, kind: row.kind })}>
          <Chip kind={kind}>{cellText}</Chip>{isManual && <span className="roster-manual" aria-hidden="true" />}
        </button>
      </td>
    );
  }

  function navigateGrid(event: KeyboardEvent<HTMLButtonElement>, id: string, date: string) {
    let row = rows.findIndex((item) => item.id === id);
    let column = dates.indexOf(date);
    switch (event.key) {
      case 'ArrowLeft': column -= 1; break;
      case 'ArrowRight': column += 1; break;
      case 'ArrowUp': row -= 1; break;
      case 'ArrowDown': row += 1; break;
      case 'Home': column = 0; if (event.ctrlKey) row = 0; break;
      case 'End': column = dates.length - 1; if (event.ctrlKey) row = rows.length - 1; break;
      default: return;
    }
    event.preventDefault();
    if (row < 0 || row >= rows.length || column < 0 || column >= dates.length) return;
    const scroller = boardScroller.current;
    const button = scroller?.querySelectorAll<HTMLButtonElement>('.roster-cell')[row * dates.length + column];
    if (scroller && button) {
      button.focus();
      const leftEdge = button.closest('tr')?.firstElementChild?.getBoundingClientRect().right ?? 0;
      const overflow = leftEdge - button.getBoundingClientRect().left;
      if (overflow > 0) scroller.scrollLeft -= overflow;
    }
  }

  function showDateIssues() {
    setIssueScope('date');
    setPanel('conflicts');
  }

  async function saveEvent(event: EmployeeEvent) {
    const saved = await onAddEvent(event);
    if (saved) {
      setEditor(undefined);
      showDateIssues();
    }
    return saved;
  }

  async function saveAssignments(date: string, rule: CoverageRule, employeeIds: string[]) {
    const saved = await onManualChange(date, rule.id, employeeIds);
    if (saved) setEditor(undefined);
    return saved;
  }

  function backupOptions(entry: CoverageEntry) {
    return conflicts.find((issue) => issue.kind === 'shortage' && issue.date === entry.date && issue.ruleId === entry.ruleId)?.options ?? [];
  }

  return (
    <div className="roster-board">
      <div className="roster-workspace">
        <section className="roster-sheet" aria-labelledby="schedule-title">
          <div className="roster-sheet-head">
            <div className="roster-sheet-title"><h2 id="schedule-title">Monthly schedule</h2>{roster && <p>{rows.length} {showsCoverage ? 'coverage rules' : 'employees'} shown</p>}</div>
            <div className="roster-toolbar">
              <div role="group" aria-label="Roster view" className="roster-tabs">
                {views.map(({ id, name, icon: Icon }) => <button key={id} type="button" className="roster-view-button" aria-pressed={view === id} onClick={() => chooseView(id)}><Icon size={14} aria-hidden="true" />{name}</button>)}
              </div>
              <div className="roster-filters"><label><Filter size={14} aria-hidden="true" /><span className="roster-visually-hidden">Filter by {filterName}</span><select value={filterValues.some((item) => item.id === filter) ? filter : ''} onChange={(event) => setFilter(event.target.value)}><option value="">All {filterName === 'process' ? 'processes' : `${filterName}s`}</option>{filterValues.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
            </div>
            {roster && <p className="roster-subheading" id="roster-grid-hint">Select a date cell for details and edits. Scroll or use arrow keys to move through the schedule.</p>}
          </div>
          {!roster || !rows.length ? <div className="roster-sheet-empty">
            <CalendarDays size={27} aria-hidden="true" />
            <strong>{roster ? 'No matching schedules' : 'No roster for this month'}</strong>
            <p>{roster ? 'Change the filter or manage records in Settings.' : 'Generate the schedule to inspect team availability and daily coverage.'}</p>
            {!roster && onGenerate && <button type="button" className="roster-action" onClick={onGenerate}>Generate this month</button>}
          </div> : (
            <div className="roster-scroll" ref={boardScroller} tabIndex={0} role="region" aria-label="Scrollable monthly schedule" aria-describedby="roster-grid-hint">
              <table className="roster-grid">
                <caption className="roster-visually-hidden">{views.find((item) => item.id === view)?.name} schedule for {roster.month}</caption>
                <thead><tr><th scope="col" className="roster-axis-heading">{view === 'brands' ? 'Process' : view === 'processes' ? 'Brand' : 'Team member'}</th>{dates.map((date) => (
                  <th key={date} scope="col" data-weekend={weekday(date) === 0 || weekday(date) === 6} data-holiday={holidays.has(date)} aria-label={`${dateText(date)}${holidays.has(date) ? `, ${holidays.get(date)}` : ''}`} title={holidays.get(date)}>
                    <span className="roster-grid-day"><span>{weekdays[weekday(date)]}</span>{Number(date.slice(-2))}</span>
                  </th>
                ))}</tr></thead>
                {groups.map((group) => <tbody key={group.id}>
                  {group.title && <tr className="roster-group"><th scope="rowgroup">{group.title}</th><td className="roster-group-spacer" colSpan={dates.length} /></tr>}
                  {group.rows.map((row) => <tr key={row.id}>
                    <th scope="row"><span className="roster-row-label">{row.kind === 'employee' && <span className="roster-avatar" aria-hidden="true">{initials(row.title)}</span>}<span>{row.title}<small>{row.subtitle}</small></span></span></th>
                    {dates.map((date) => renderCell(row, date))}
                  </tr>)}
                </tbody>)}
              </table>
            </div>
          )}
          <ul className="roster-legend" aria-label="Schedule legend">{(showsCoverage ? coverageLegend : employeeLegend).map((kind) => <li key={kind}><Chip kind={kind} />{statuses[kind].label}</li>)}</ul>
        </section>

        <aside className="roster-inspector" ref={inspector} aria-labelledby="roster-inspector-title">
          <div className="roster-inspector-head">
            <div className="roster-inspector-title"><AlertCircle size={16} aria-hidden="true" /><h2 id="roster-inspector-title">Roster review</h2><span className="roster-issue-count" aria-live="polite" data-empty={conflicts.length === 0}>{validation ? `${conflicts.length} ${conflicts.length === 1 ? 'issue' : 'issues'}` : 'Awaiting roster'}</span></div>
            <div role="group" aria-label="Roster review view" className="roster-tabs"><button type="button" className="roster-view-button" aria-pressed={panel === 'conflicts'} onClick={() => { setPanel('conflicts'); setIssueScope('all'); }}>Conflicts</button><button type="button" className="roster-view-button" aria-pressed={panel === 'day'} onClick={() => setPanel('day')}>Day details</button></div>
          </div>
          <div className="roster-inspector-body" id="roster-review-content">
            {panel === 'conflicts' && <>
              {current && <div className="roster-inspector-copy roster-issue-filter"><label className="roster-form-field">Conflict date<select value={issueScope} onChange={(event) => setIssueScope(event.target.value === 'date' ? 'date' : 'all')}><option value="all">Entire month</option><option value="date">{dateText(current.date)}</option></select></label></div>}
              {visibleConflicts.length === 0 ? <div className="roster-inspector-copy"><p>{!roster ? 'Coverage and mandatory violations appear after roster generation.' : issueScope === 'date' ? 'No mandatory issues on this date.' : 'All mandatory checks pass for this month.'}</p></div> : (
                <ul className="roster-issue-list">{visibleConflicts.map((issue, index) => <li className="roster-issue" key={`${issue.date}-${issue.ruleId}-${issue.kind}-${index}`}>
                  <time dateTime={issue.date}>{dateText(issue.date)}</time>
                  <h3>{ruleNames.get(issue.ruleId) ?? 'Assignment issue'}</h3>
                  <span className="roster-issue-state">{issue.kind === 'shortage' ? `${issue.actual} of ${issue.required} staffed · ${issue.level === 'proven' ? 'Proven shortage' : 'Unresolved'}` : 'Mandatory violation'}</span>
                  <p>{issue.message}</p>
                  <details><summary>People and next steps</summary>
                    {issue.employeeIds.length > 0 && <p>{issue.employeeIds.map((id) => employees.get(id)?.name ?? id).join(', ')}</p>}
                    <p>{issue.action}</p>
                    {issue.options.length > 0 && <ul>{issue.options.map((option) => <li key={option.employeeId}>{employees.get(option.employeeId)?.name ?? option.employeeId} ({option.kind}) · {option.reason}</li>)}</ul>}
                  </details>
                  <ConflictAssistant issue={issue} employees={model.employees} />
                  {(rules.has(issue.ruleId) || issue.employeeIds.some((id) => employees.has(id))) && <button type="button" className="roster-icon-button" onClick={() => inspectIssue(issue)}>View day <ArrowRight size={14} aria-hidden="true" /></button>}
                </li>)}</ul>
              )}
              {!!validation?.preferences.length && <div className="roster-inspector-copy">
                <details><summary>{validation.preferences.length} preferred days worked</summary><ul>{validation.preferences.filter((warning) => issueScope === 'all' || warning.date === current?.date).map((warning) => <li key={`${warning.date}-${warning.employeeId}`}>{dateText(warning.date)} · {employees.get(warning.employeeId)?.name ?? warning.employeeId}: {warning.message}</li>)}</ul></details>
              </div>}
            </>}
            {panel === 'day' && (!current || (!selectedEmployee && !selectedRule) ? <div className="roster-inspector-copy"><p>Select a date cell to inspect the people and coverage for that day.</p></div> : (
              <div className="roster-day">
                <p><CalendarDays size={13} aria-hidden="true" /> <time dateTime={current.date}>{dateText(current.date)}</time>{holidays.has(current.date) && ` · ${holidays.get(current.date)}`}</p>
                {selectedEmployee && <>
                  <h3>{selectedEmployee.name}</h3>
                  {selectedEmployeeStatus && <div><Chip kind={selectedEmployeeStatus} /> {statuses[selectedEmployeeStatus].label}</div>}
                  {selectedEmployeeStatus === 'weekly-off' && <p>{selectedEmployee.hardOff.includes(weekday(current.date)) ? 'Mandatory weekly off' : 'Preferred weekly off'}</p>}
                  {selectedEmployeeStatus === 'working' && selectedEmployee.preferredOff.includes(weekday(current.date)) && <p>Scheduled on a preferred day off.</p>}
                  <h4>Counted assignments</h4>
                  {selectedEmployeeEntries.length > 0 ? <ul>{selectedEmployeeEntries.map((assignment) => <li key={assignment.ruleId}>{ruleNames.get(assignment.ruleId) ?? assignment.ruleId}</li>)}</ul> : <p>No counted assignments for this day.</p>}
                  {selectedEmployeeEvent?.note && <p>{selectedEmployeeEvent.note}</p>}
                  <button type="button" className="roster-action" onClick={() => setEditor({ date: current.date, employee: selectedEmployee })}>{selectedEmployeeEvent ? 'Edit unavailability' : 'Record unavailability'}</button>
                </>}
                {selectedRule && <>
                  <h3>{ruleNames.get(selectedRule.id)}</h3>
                  <p>{calendarLabels[selectedRule.calendar]}</p>
                  <p>{selectedCoverage?.required ? `${selectedCoverage.actual} of ${selectedCoverage.required} required staff confirmed` : 'No coverage required'}</p>
                  <h4>Counted assignments</h4>
                  {selectedCoverage?.employeeIds.length ? <ul>{selectedCoverage.employeeIds.map((id) => <li key={id}><button type="button" className="roster-icon-button roster-person-link" onClick={() => inspect({ date: current.date, id, kind: 'employee' })}>{employees.get(id)?.name ?? id}<ArrowRight size={13} aria-hidden="true" /></button></li>)}</ul> : <p>No counted assignments for this day.</p>}
                  <details><summary>Eligible employees</summary><ul>{model.allocations.filter((entry) => entry.ruleId === selectedRule.id).map((entry) => <li key={entry.id}>{employees.get(entry.employeeId)?.name ?? entry.employeeId} ({entry.kind})</li>)}</ul>{!model.allocations.some((entry) => entry.ruleId === selectedRule.id) && <p>No eligible employees. <button type="button" className="roster-icon-button" onClick={onSettings}>Open Settings</button></p>}</details>
                  {!!selectedCoverage && !!backupOptions(selectedCoverage).length && <details open><summary>Coverage options</summary><ul>{backupOptions(selectedCoverage).map((option) => <li key={option.employeeId}>{employees.get(option.employeeId)?.name ?? option.employeeId} ({option.kind}) · {option.reason}</li>)}</ul></details>}
                  <button type="button" className="roster-action" onClick={() => setEditor({ date: current.date, rule: selectedRule })}>Edit assignments</button>
                  {manualKeys.has(keyFor(current.date, selectedRule.id)) && <p className="roster-hint">Manual selection preserved during repair.</p>}
                  {manualKeys.has(keyFor(current.date, selectedRule.id)) && onClearManual && <button type="button" className="roster-action" onClick={() => { void onClearManual(current.date, selectedRule.id); }}>Use automatic scheduling</button>}
                </>}
                {currentConflicts.length > 0 && <button type="button" className="roster-action" onClick={showDateIssues}>Review conflicts for this date</button>}
                {conflicts.some((issue) => issue.date === current.date) && <button type="button" className="roster-action" onClick={() => onRepair([current.date])}>Repair this date</button>}
              </div>
            ))}
          </div>
        </aside>
      </div>

      {editor && roster && ('employee' in editor ? <EventEditor date={editor.date} employee={editor.employee} existing={model.events.find((event) => event.date === editor.date && event.employeeId === editor.employee.id)} onClose={() => setEditor(undefined)} onSave={saveEvent} /> : <AssignmentEditor date={editor.date} rule={editor.rule} model={model} roster={roster} conflict={conflicts.find((issue) => issue.kind === 'shortage' && issue.date === editor.date && issue.ruleId === editor.rule.id)} onClose={() => setEditor(undefined)} onSave={(employeeIds) => saveAssignments(editor.date, editor.rule, employeeIds)} />)}
    </div>
  );
}
