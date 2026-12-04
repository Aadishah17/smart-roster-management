import { Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  calendarLabels, weekdayLabels, type Allocation, type CoverageRule, type Employee,
  type EmployeeEvent, type Holiday, type Model, type Named, type Pod,
} from './domain/model'
import './settings.css'

const sections = {
  employees: { title: 'Employees', record: 'employee', help: 'Manage pod membership, capacity, working days and weekly-off preferences.' },
  pods: { title: 'Pods', record: 'pod', help: 'Group employees into operational teams and assign a lead from each team.' },
  brands: { title: 'Brands', record: 'brand', help: 'Manage the client accounts that need coverage.' },
  processes: { title: 'Processes', record: 'process', help: 'Manage the types of work offered across brands.' },
  rules: { title: 'Coverage rules', record: 'coverage rule', help: 'Set the operating calendar, minimum staffing and workload for each brand and process.' },
  allocations: { title: 'Allocations', record: 'allocation', help: 'Choose who is eligible to cover each process as a primary or a backup.' },
  events: { title: 'Time off', record: 'time-off entry', help: 'Record approved leave, comp-offs and other unavailable dates. These are mandatory scheduling restrictions.' },
  holidays: { title: 'Holidays', record: 'holiday', help: 'Maintain the public holidays used by employee schedules and operating calendars.' },
} as const

const eventLabels: Record<EmployeeEvent['kind'], string> = {
  leave: 'Planned leave',
  'comp-off': 'Approved comp-off',
  unavailable: 'Unavailable',
}

type Section = keyof typeof sections
type Editor = { section: Section; kind: 'edit' | 'remove'; id?: string }
type Row = { id: string; title: string; detail: string; actionLabel?: string }
type SettingsProps = { model: Model; onChange: (model: Model) => Promise<boolean> }
type Option = { value: string; label: string }

const option = ({ id, name }: Named): Option => ({ value: id, label: name })
const weekdays = [1, 2, 3, 4, 5, 6, 0]
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
})
const displayDate = (date: string) => dateFormat.format(new Date(date + 'T00:00:00Z'))
const asName = (rows: Named[], id: string) => rows.find(row => row.id === id)?.name ?? 'Unassigned'
const ruleName = (model: Model, rule: CoverageRule) =>
  asName(model.brands, rule.brandId) + ' / ' + asName(model.processes, rule.processId)

function rowsFor(model: Model, section: Section): Row[] {
  switch (section) {
    case 'employees':
      return model.employees.map(employee => ({
        id: employee.id,
        title: employee.name,
        detail: [employee.role, asName(model.pods, employee.podId), `${employee.capacity} capacity units`].filter(Boolean).join(' • '),
      }))
    case 'pods':
      return model.pods.map(pod => ({
        id: pod.id,
        title: pod.name,
        detail: `Lead: ${asName(model.employees, pod.leadId)} • ${model.employees.filter(employee => employee.podId === pod.id).length} team members`,
      }))
    case 'brands':
      return model.brands.map(brand => ({
        id: brand.id,
        title: brand.name,
        detail: coverageRuleCount(model.rules.filter(rule => rule.brandId === brand.id).length),
      }))
    case 'processes':
      return model.processes.map(process => ({
        id: process.id,
        title: process.name,
        detail: coverageRuleCount(model.rules.filter(rule => rule.processId === process.id).length),
      }))
    case 'rules':
      return model.rules.map(rule => ({
        id: rule.id,
        title: ruleName(model, rule),
        detail: `${calendarLabels[rule.calendar]} • Default minimum ${rule.minimum} • ${rule.cost} capacity units${rule.exclusive ? ' • Exclusive' : ''}`,
      }))
    case 'allocations':
      return model.allocations.map(allocation => {
        const rule = model.rules.find(item => item.id === allocation.ruleId)
        const kind = allocation.kind === 'primary' ? 'Primary' : 'Backup'
        const employee = asName(model.employees, allocation.employeeId)
        const description = rule ? ruleName(model, rule) : 'Unknown coverage rule'
        return {
          id: allocation.id,
          title: employee,
          detail: `${description} • ${kind}`,
          actionLabel: `allocation for ${employee} on ${description}`,
        }
      })
    case 'events':
      return model.events.map(event => ({
        id: event.id,
        title: asName(model.employees, event.employeeId),
        detail: `${displayDate(event.date)} • ${eventLabels[event.kind]}${event.note ? ' • ' + event.note : ''}`,
        actionLabel: `time off for ${asName(model.employees, event.employeeId)} on ${displayDate(event.date)}`,
      }))
    case 'holidays':
      return model.holidays.map(holiday => ({
        id: holiday.id,
        title: holiday.name,
        detail: displayDate(holiday.date),
      }))
  }
}

function coverageRuleCount(count: number) {
  return `${count} coverage ${count === 1 ? 'rule' : 'rules'}`
}

function replace<T extends { id: string }>(rows: T[], item: T) {
  return rows.some(row => row.id === item.id)
    ? rows.map(row => row.id === item.id ? item : row)
    : [...rows, item]
}

function remove<T extends { id: string }>(rows: T[], id: string) {
  return rows.filter(row => row.id !== id)
}

function removal(model: Model, section: Section, id: string): { detail: string; next?: Model } {
  const base = 'Saved schedules will be revalidated against the updated workspace.'
  if (section === 'employees') {
    const lead = model.pods.find(pod => pod.leadId === id)
    if (lead) return { detail: `Choose a different lead for ${lead.name} before removing this employee.` }
    return {
      detail: `Their allocations and time-off records will also be removed. ${base}`,
      next: {
        ...model,
        employees: remove(model.employees, id),
        allocations: model.allocations.filter(item => item.employeeId !== id),
        events: model.events.filter(item => item.employeeId !== id),
      },
    }
  }
  if (section === 'pods') {
    if (model.employees.some(employee => employee.podId === id)) {
      return { detail: 'Move the employees in this pod to another pod before removing it.' }
    }
    return { detail: base, next: { ...model, pods: remove(model.pods, id) } }
  }
  if (section === 'brands' || section === 'processes' || section === 'rules') {
    const rules = model.rules.filter(rule => {
      if (section === 'brands') return rule.brandId !== id
      if (section === 'processes') return rule.processId !== id
      return rule.id !== id
    })
    const retainedRules = new Set(rules.map(rule => rule.id))
    const next: Model = {
      ...model, rules,
      allocations: model.allocations.filter(item => retainedRules.has(item.ruleId)),
    }
    if (section !== 'rules') next[section] = remove(model[section], id)
    const dependent = section === 'rules'
      ? 'Allocations for this rule will also be removed.'
      : 'Related coverage rules and allocations will also be removed.'
    return { detail: `${dependent} ${base}`, next }
  }
  if (section === 'allocations') return { detail: base, next: { ...model, allocations: remove(model.allocations, id) } }
  if (section === 'events') return { detail: base, next: { ...model, events: remove(model.events, id) } }
  return { detail: base, next: { ...model, holidays: remove(model.holidays, id) } }
}

function update(model: Model, editor: Editor, form: FormData): Model {
  const id = editor.id ?? crypto.randomUUID()
  const value = (field: string) => String(form.get(field) ?? '').trim()
  const num = (field: string) => Number(value(field))
  const checked = (field: string) => form.has(field)
  const weekdayValues = (field: string) => form.getAll(field).map(Number)
  const name = value('name')

  if (editor.section === 'employees') {
    const podId = value('podId')
    const hardOff = weekdayValues('hardOff')
    const preferredOff = weekdayValues('preferredOff')
    const leads = model.pods.find(pod => pod.leadId === id && pod.id !== podId)
    if (!name || !value('role')) throw new Error('Enter a name and role.')
    if (!model.pods.some(pod => pod.id === podId)) throw new Error('Choose a pod.')
    if (leads) throw new Error(`Choose a different lead for ${leads.name} before moving this employee.`)
    if (preferredOff.some(day => hardOff.includes(day))) {
      throw new Error('Choose each weekly-off day once, as mandatory or preferred.')
    }
    const employee: Employee = {
      id, name, podId, role: value('role'), capacity: num('capacity'), hardOff, preferredOff,
      worksHolidays: checked('worksHolidays'), maxWeekDays: num('maxWeekDays'),
    }
    return { ...model, employees: replace(model.employees, employee) }
  }

  if (editor.section === 'pods' || editor.section === 'brands' || editor.section === 'processes') {
    const section = editor.section
    if (!name) throw new Error('Enter a name.')
    if (model[section].some(item => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('A record with this name already exists.')
    }
    if (section === 'pods') {
      const leadId = value('leadId')
      if (leadId && !model.employees.some(employee => employee.id === leadId && employee.podId === id)) {
        throw new Error('Choose a lead from the pod’s current team.')
      }
      const pod: Pod = { id, name, leadId }
      return { ...model, pods: replace(model.pods, pod) }
    }
    return { ...model, [section]: replace(model[section], { id, name }) }
  }

  if (editor.section === 'rules') {
    const existing = model.rules.find(rule => rule.id === id)
    const brandId = existing?.brandId ?? value('brandId')
    const processId = existing?.processId ?? value('processId')
    const calendar = value('calendar') as CoverageRule['calendar']
    if (!model.brands.some(brand => brand.id === brandId) || !model.processes.some(process => process.id === processId)) {
      throw new Error('Choose a brand and process.')
    }
    if (model.rules.some(rule => rule.id !== id && rule.brandId === brandId && rule.processId === processId)) {
      throw new Error('This brand and process already have a coverage rule. Edit the existing rule.')
    }
    const weekdayMinimum: CoverageRule['weekdayMinimum'] = {}
    for (const day of weekdays) {
      if (value('weekday-' + day) !== '') weekdayMinimum[day] = num('weekday-' + day)
    }
    const dates = form.getAll('overrideDate').map(String)
    const minimums = form.getAll('overrideMinimum').map(Number)
    if (dates.length !== new Set(dates).size) throw new Error('Use one override per date.')
    const dateMinimum = Object.fromEntries(dates.map((date, index) => [date, minimums[index]!]))
    const rule: CoverageRule = {
      id, brandId, processId, calendar, minimum: num('minimum'), weekdayMinimum, dateMinimum,
      cost: num('cost'), exclusive: checked('exclusive'),
    }
    return { ...model, rules: replace(model.rules, rule) }
  }

  if (editor.section === 'allocations') {
    const employeeId = value('employeeId')
    const ruleId = value('ruleId')
    if (!model.employees.some(employee => employee.id === employeeId) || !model.rules.some(rule => rule.id === ruleId)) {
      throw new Error('Choose an employee and coverage rule.')
    }
    if (model.allocations.some(item => item.id !== id && item.employeeId === employeeId && item.ruleId === ruleId)) {
      throw new Error('This employee already has an allocation for this rule. Edit the existing allocation.')
    }
    const allocation: Allocation = { id, employeeId, ruleId, kind: value('kind') as Allocation['kind'] }
    return { ...model, allocations: replace(model.allocations, allocation) }
  }

  if (editor.section === 'events') {
    const employeeId = value('employeeId')
    const date = value('date')
    if (!model.employees.some(employee => employee.id === employeeId)) throw new Error('Choose an employee.')
    if (model.events.some(item => item.id !== id && item.employeeId === employeeId && item.date === date)) {
      throw new Error('This employee already has a time-off entry on that date. Edit the existing entry.')
    }
    const event: EmployeeEvent = {
      id, employeeId, date, kind: value('kind') as EmployeeEvent['kind'], note: value('note'),
    }
    return { ...model, events: replace(model.events, event) }
  }

  const date = value('date')
  if (!name) throw new Error('Enter a holiday name.')
  if (model.holidays.some(holiday => holiday.id !== id && holiday.date === date)) {
    throw new Error('This date is already a holiday. Edit the existing holiday.')
  }
  const holiday: Holiday = { id, date, name }
  return { ...model, holidays: replace(model.holidays, holiday) }
}

function TextField({ label, name, initial, optional = false }: {
  label: string; name: string; initial?: string | undefined; optional?: boolean
}) {
  return (
    <label className="settings-field">
      {label}
      <input name={name} defaultValue={initial} maxLength={120} required={!optional} />
    </label>
  )
}

function NumberField({ label, name, initial, min = 0, max = 100, optional = false, help }: {
  label: string; name: string; initial?: number | undefined; min?: number; max?: number; optional?: boolean; help?: string
}) {
  const helpId = useId()
  const fieldId = useId()
  return (
    <div className="settings-field">
      <label htmlFor={fieldId}>{label}</label>
      <input id={fieldId} name={name} type="number" step={1} min={min} max={max} defaultValue={initial}
        required={!optional} aria-describedby={help ? helpId : undefined} />
      {help && <small id={helpId}>{help}</small>}
    </div>
  )
}

function DateField({ name = 'date', label = 'Date', initial }: {
  name?: string; label?: string; initial?: string | undefined
}) {
  return (
    <label className="settings-field">
      {label}
      <input type="date" name={name} defaultValue={initial} min="1900-01-01" max="2199-12-31" required />
    </label>
  )
}

function SelectField({ label, name, initial, options, emptyLabel, optional = false }: {
  label: string; name: string; initial?: string | undefined; options: Option[]; emptyLabel?: string; optional?: boolean
}) {
  return (
    <label className="settings-field">
      {label}
      <select name={name} defaultValue={initial ?? ''} required={!optional}>
        {emptyLabel && <option value="">{emptyLabel}</option>}
        {options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
    </label>
  )
}

function CheckField({ label, name, initial }: { label: string; name: string; initial?: boolean | undefined }) {
  return <label className="settings-check"><input type="checkbox" name={name} defaultChecked={initial} />{label}</label>
}

function WeekdayChoices({ label, name, selected, help }: { label: string; name: string; selected: number[]; help: string }) {
  const helpId = useId()
  return (
    <fieldset className="settings-fieldset" aria-describedby={helpId}>
      <legend>{label}</legend>
      <div className="settings-weekdays">
        {weekdays.map(day => (
          <label key={day} className="settings-check">
            <input type="checkbox" name={name} value={day} defaultChecked={selected.includes(day)} />
            {weekdayLabels[day]}
          </label>
        ))}
      </div>
      <small id={helpId}>{help}</small>
    </fieldset>
  )
}

function RuleFields({ model, rule }: { model: Model; rule: CoverageRule | undefined }) {
  const [dates, setDates] = useState(() => Object.entries(rule?.dateMinimum ?? {})
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, minimum]) => ({ key: date, date, minimum })))
  const weekdayHelp = useId()
  const dateHelp = useId()
  return (
    <>
      {(!model.brands.length || !model.processes.length) && <p role="status">Add a brand and process to create a coverage rule.</p>}
      <div className="settings-fields">
        {rule ? (
          <div className="settings-rule-identity">
            <strong>{ruleName(model, rule)}</strong>
          </div>
        ) : (
          <>
            <SelectField name="brandId" label="Brand" options={model.brands.map(option)} emptyLabel="Choose a brand" />
            <SelectField name="processId" label="Process" options={model.processes.map(option)} emptyLabel="Choose a process" />
          </>
        )}
        <SelectField name="calendar" label="Operating calendar" initial={rule?.calendar ?? 'daily'}
          options={Object.entries(calendarLabels).map(([value, label]) => ({ value, label }))} />
        <NumberField name="minimum" label="Default staffing minimum" initial={rule?.minimum ?? 1} />
        <NumberField name="cost" label="Capacity units per employee" initial={rule?.cost ?? 1} min={1} />
      </div>
      <CheckField name="exclusive" label="Exclusive process. Staff cannot work another process on the same day." initial={rule?.exclusive} />
      <fieldset className="settings-fieldset" aria-describedby={weekdayHelp}>
        <legend>Weekday minimums</legend>
        <div className="settings-fields settings-overrides">
          {weekdays.map(day => (
            <NumberField key={day} name={'weekday-' + day} label={String(weekdayLabels[day])}
              initial={rule?.weekdayMinimum[day]} optional />
          ))}
        </div>
        <small id={weekdayHelp}>Blank uses the default minimum. Zero requires no staffing on that weekday.</small>
      </fieldset>
      <fieldset className="settings-fieldset" aria-describedby={dateHelp}>
        <legend>Date-specific minimums</legend>
        <small id={dateHelp}>On an operating day, a date-specific minimum takes precedence over a weekday minimum.</small>
        {dates.map((item, index) => (
          <div className="settings-date-row" key={item.key}>
            <DateField label={`Date ${index + 1}`} name="overrideDate" initial={item.date} />
            <NumberField name="overrideMinimum" label="Minimum" initial={item.minimum} />
            <button type="button" className="settings-icon-action" aria-label={`Remove date override ${index + 1}`}
              onClick={() => setDates(current => current.filter(entry => entry.key !== item.key))}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
        <div>
          <button type="button" className="settings-action"
            onClick={() => setDates(current => [...current, { key: crypto.randomUUID(), date: '', minimum: 1 }])}>
            <Plus size={16} aria-hidden="true" /> Add date override
          </button>
        </div>
      </fieldset>
    </>
  )
}

function EditorFields({ model, editor }: { model: Model; editor: Editor }): ReactNode {
  const id = editor.id
  switch (editor.section) {
    case 'employees': {
      const employee = model.employees.find(item => item.id === id)
      return (
        <>
          {!model.pods.length && <p role="status">Add a pod to create an employee.</p>}
          <div className="settings-fields">
            <TextField name="name" label="Full name" initial={employee?.name} />
            <TextField name="role" label="Role" initial={employee?.role} />
            <SelectField name="podId" label="Pod" initial={employee?.podId} options={model.pods.map(option)} emptyLabel="Choose a pod" />
            <NumberField name="capacity" label="Daily capacity units" initial={employee?.capacity ?? 3} min={1}
              help="Each assigned process uses some of this capacity." />
            <NumberField name="maxWeekDays" label="Maximum working days per week" initial={employee?.maxWeekDays ?? 0}
              max={7} help="Applies Monday through Sunday. Set to zero to disable the cap." />
          </div>
          <CheckField name="worksHolidays" label="Available on public holidays" initial={employee?.worksHolidays ?? false} />
          <WeekdayChoices name="hardOff" label="Mandatory weekly offs" selected={employee?.hardOff ?? []}
            help="The employee cannot be assigned on these weekdays." />
          <WeekdayChoices name="preferredOff" label="Preferred weekly offs" selected={employee?.preferredOff ?? []}
            help="Coverage may require assigning this employee on a preferred day off." />
        </>
      )
    }
    case 'pods': {
      const pod = model.pods.find(item => item.id === id)
      const members = model.employees.filter(employee => employee.podId === id)
      return (
        <>
          <div className="settings-fields">
            <TextField name="name" label="Pod name" initial={pod?.name} />
            <SelectField name="leadId" label="Pod lead" initial={pod?.leadId} options={members.map(option)}
              emptyLabel="No lead assigned" optional />
          </div>
          {!members.length && <p>Assign an employee to this pod to make them available as a pod lead.</p>}
        </>
      )
    }
    case 'brands':
      return <TextField name="name" label="Brand name" initial={model.brands.find(item => item.id === id)?.name} />
    case 'processes':
      return <TextField name="name" label="Process name" initial={model.processes.find(item => item.id === id)?.name} />
    case 'rules':
      return <RuleFields model={model} rule={model.rules.find(item => item.id === id)} />
    case 'allocations': {
      const item = model.allocations.find(allocation => allocation.id === id)
      return (
        <>
          {(!model.employees.length || !model.rules.length) && <p role="status">Add an employee and coverage rule to create an allocation.</p>}
          <div className="settings-fields">
            <SelectField name="employeeId" label="Employee" initial={item?.employeeId} options={model.employees.map(option)} emptyLabel="Choose an employee" />
            <SelectField name="ruleId" label="Brand and process" initial={item?.ruleId} emptyLabel="Choose a brand and process"
              options={model.rules.map(rule => ({ value: rule.id, label: ruleName(model, rule) }))} />
            <SelectField name="kind" label="Allocation type" initial={item?.kind ?? 'primary'}
              options={[{ value: 'primary', label: 'Primary' }, { value: 'backup', label: 'Backup' }]} />
          </div>
          <p>Primary and backup employees are eligible for coverage. The generator prefers primary allocations when possible.</p>
        </>
      )
    }
    case 'events': {
      const item = model.events.find(event => event.id === id)
      return (
        <>
          {!model.employees.length && <p role="status">Add an employee to record time off.</p>}
          <div className="settings-fields">
            <SelectField name="employeeId" label="Employee" initial={item?.employeeId} options={model.employees.map(option)} emptyLabel="Choose an employee" />
            <DateField initial={item?.date} />
            <SelectField name="kind" label="Time-off type" initial={item?.kind ?? 'leave'}
              options={Object.entries(eventLabels).map(([value, label]) => ({ value, label }))} />
            <TextField name="note" label="Note (optional)" initial={item?.note} optional />
          </div>
        </>
      )
    }
    case 'holidays': {
      const holiday = model.holidays.find(item => item.id === id)
      return (
        <div className="settings-fields">
          <TextField name="name" label="Holiday name" initial={holiday?.name} />
          <DateField initial={holiday?.date} />
        </div>
      )
    }
  }
}

function SettingsDialog({ editor, model, title, onClose, onSave }: {
  editor: Editor; model: Model; title: string; onClose: () => void; onSave: (next: Model) => Promise<boolean>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const record = sections[editor.section].record
  const removing = editor.kind === 'remove'
  const pendingRemoval = removing && editor.id ? removal(model, editor.section, editor.id) : undefined
  const heading = removing ? `Remove ${title}?` : `${editor.id ? 'Edit' : 'Add'} ${record}`

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    element?.querySelector<HTMLElement>('input:not([type=checkbox]), select, .settings-dialog-footer button')?.focus()
    return () => element?.close()
  }, [])

  function close() {
    dialog.current?.close()
    onClose()
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    try {
      const next = removing ? pendingRemoval?.next : update(model, editor, new FormData(event.currentTarget))
      if (!next) return
      setError('')
      setPending(true)
      if (await onSave(next)) {
        close()
      } else {
        setError('The workspace could not save this change. Try again, or close this dialog to see the storage message.')
      }
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Check the record and try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <dialog ref={dialog} className="settings-dialog" aria-labelledby={headingId} onCancel={event => {
      event.preventDefault()
      if (!pending) close()
    }}>
      <form onSubmit={save}>
        <header className="settings-dialog-header">
          <h2 id={headingId}>{heading}</h2>
          <button type="button" className="settings-icon-action" aria-label="Close settings dialog" onClick={close} disabled={pending}>
            <X size={19} aria-hidden="true" />
          </button>
        </header>
        <div className="settings-dialog-body">
          {error && <div className="settings-error" role="alert">{error}</div>}
          {pendingRemoval
            ? <p>{pendingRemoval.detail}</p>
            : <EditorFields model={model} editor={editor} />}
        </div>
        <footer className="settings-dialog-footer">
          <button type="button" className="settings-action" onClick={close} disabled={pending}>{removing && !pendingRemoval?.next ? 'Close' : 'Cancel'}</button>
          {(!removing || pendingRemoval?.next) && (
            <button type="submit" className={`settings-action settings-action--${removing ? 'danger' : 'primary'}`} disabled={pending}>
              {pending ? 'Saving…' : removing ? 'Remove record' : editor.id ? 'Save changes' : `Add ${record}`}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  )
}

export default function Settings({ model, onChange }: SettingsProps) {
  const [section, setSection] = useState<Section>('employees')
  const [query, setQuery] = useState('')
  const [editor, setEditor] = useState<Editor | null>(null)
  const currentSection = sections[section]
  const rows = rowsFor(model, section)
  const term = query.trim().toLowerCase()
  const matches = rows.filter(row => (row.title + ' ' + row.detail).toLowerCase().includes(term))
  const editingTitle = editor ? rows.find(row => row.id === editor.id)?.title ?? currentSection.record : ''

  return (
    <div className="settings-page">
      <nav className="settings-nav" aria-label="Workspace setup sections">
        {(Object.keys(sections) as Section[]).map(item => (
          <button key={item} type="button" aria-pressed={section === item} onClick={() => {
            setSection(item)
            setQuery('')
          }}>
            {sections[item].title}
          </button>
        ))}
      </nav>
      <section className="settings-panel" aria-labelledby="settings-list-heading">
        <header className="settings-panel-header">
          <div>
            <h2 id="settings-list-heading">{currentSection.title}</h2>
            <p>{currentSection.help}</p>
          </div>
          <button type="button" className="settings-action settings-action--primary"
            onClick={() => setEditor({ section, kind: 'edit' })}>
            <Plus size={17} aria-hidden="true" /> Add {currentSection.record}
          </button>
        </header>
        <div className="settings-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" value={query} onChange={event => setQuery(event.target.value)}
            placeholder={`Search ${currentSection.title.toLowerCase()}`}
            aria-label={`Search ${currentSection.title.toLowerCase()}`} />
          <span className="settings-count">{matches.length}{term ? ` of ${rows.length}` : ''} {rows.length === 1 ? 'record' : 'records'}</span>
        </div>
        {matches.length > 0 ? (
          <ul className="settings-list">
            {matches.map(row => (
              <li className="settings-row" key={row.id}>
                <div>
                  <strong>{row.title}</strong>
                  <span className="settings-muteline">{row.detail}</span>
                </div>
                <div className="settings-row-actions">
                  <button type="button" className="settings-icon-action" aria-label={`Edit ${row.actionLabel ?? row.title}`} title="Edit"
                    onClick={() => setEditor({ section, kind: 'edit', id: row.id })}>
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <button type="button" className="settings-icon-action" aria-label={`Remove ${row.actionLabel ?? row.title}`} title="Remove"
                    onClick={() => setEditor({ section, kind: 'remove', id: row.id })}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="settings-empty">{term ? 'No records match your search.' : `No ${currentSection.title.toLowerCase()} have been added.`}</p>}
      </section>
      {editor && <SettingsDialog editor={editor} model={model} title={editingTitle} onClose={() => setEditor(null)} onSave={onChange} />}
    </div>
  )
}
