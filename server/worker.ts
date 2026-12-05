import { reviewSnapshot } from './pod-review.js';
import { applyWorkflow, WorkflowError, type WorkflowActor, type WorkflowAction } from '../src/workflow.js';
import { calendarLabels, isMonth } from '../src/domain/model.js';
import type { Model, Roster } from '../src/domain/model.js';
import { validateRoster } from '../src/domain/scheduler.js';
import { createDemoModel } from '../src/domain/seed.js';
import type { StoredWorkspace, Workspace } from '../src/workspace.js';

type Value = string | number | null;
interface Statement {
  bind(...values: Value[]): Statement;
  first<Row>(): Promise<Row | null>;
}

export interface WorkerEnv {
  DB: { prepare(sql: string): Statement };
  ASSETS: { fetch(request: Request): Promise<Response> };
}

interface WorkspaceRow {
  revision: number;
  current_data: string;
  reset_backup: string | null;
}

// The storage version used for the conditional write comes from the same read as the snapshot.
export interface WorkspaceStore<Version extends string | number> {
  read(id: string): Promise<{ version: Version; snapshot: StoredWorkspace } | null>;
  write(id: string, previous: Version | null, next: StoredWorkspace): Promise<boolean>;
}

const MAX_BODY_BYTES = 900_000;
const API_PATH = '/api/workspace';
const DATABASE_COLUMNS = 'revision, current_data, reset_backup';
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/;
const authPattern = /^Bearer ([a-f0-9]{64})$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
  }
}

function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ApiError(400, message);
}

function json(data: unknown, status = 200, headers?: Record<string, string>) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });
}

function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === 'object' && !Array.isArray(input);
}

function object(input: unknown, keys: string[], optional: string[] = []): input is Record<string, unknown> {
  return record(input) && keys.every((key) => Object.hasOwn(input, key))
    && Object.keys(input).every((key) => keys.includes(key) || optional.includes(key));
}

function integer(input: unknown, min: number, max: number): input is number {
  return typeof input === 'number' && Number.isSafeInteger(input) && input >= min && input <= max;
}

function id(input: unknown): input is string {
  return typeof input === 'string' && idPattern.test(input);
}

function text(input: unknown, limit = 120, empty = false): input is string {
  return typeof input === 'string' && input.length <= limit && (empty || !!input.trim());
}

function date(input: unknown): input is string {
  if (typeof input !== 'string' || !isoDate.test(input) || !isMonth(input.slice(0, 7))) return false;
  const value = new Date(`${input}T00:00:00Z`);
  return Number.isFinite(value.getTime()) && value.toISOString().slice(0, 10) === input;
}

function distinct<T>(items: T[], key: (item: T) => string): boolean {
  const keys = new Set<string>();
  for (const item of items) {
    const value = key(item);
    if (keys.has(value)) return false;
    keys.add(value);
  }
  return true;
}

function weekdays(input: unknown): input is number[] {
  return Array.isArray(input) && input.length <= 7 && input.every((day) => integer(day, 0, 6))
    && new Set(input).size === input.length;
}

function entityRows(input: unknown, maximum: number, fields: string[], name: string): Array<Record<string, unknown> & { id: string }> {
  requireValid(Array.isArray(input) && input.length <= maximum, `Invalid or oversized ${name} collection.`);
  const valid = input.every((row) => object(row, fields) && id(row.id));
  requireValid(valid && distinct(input, (row) => row.id), `Invalid or duplicate ${name} IDs.`);
  return input;
}

function modelShape(input: unknown): Model {
  requireValid(object(input, ['employees', 'pods', 'brands', 'processes', 'rules', 'allocations', 'events', 'holidays']), 'Invalid configuration structure.');

  const employees = entityRows(input.employees, 200, ['id', 'name', 'podId', 'role', 'capacity', 'hardOff', 'preferredOff', 'worksHolidays', 'maxWeekDays'], 'employee');
  const pods = entityRows(input.pods, 100, ['id', 'name', 'leadId'], 'pod');
  const brands = entityRows(input.brands, 150, ['id', 'name'], 'brand');
  const processes = entityRows(input.processes, 100, ['id', 'name'], 'process');
  const rules = entityRows(input.rules, 250, ['id', 'brandId', 'processId', 'calendar', 'minimum', 'weekdayMinimum', 'dateMinimum', 'cost', 'exclusive'], 'coverage rule');
  const allocations = entityRows(input.allocations, 2_000, ['id', 'employeeId', 'ruleId', 'kind'], 'allocation');
  const events = entityRows(input.events, 2_000, ['id', 'employeeId', 'date', 'kind', 'note'], 'employee availability');
  const holidays = entityRows(input.holidays, 300, ['id', 'date', 'name'], 'holiday');

  const employeeById = new Map(employees.map((employee) => [employee.id, employee]));
  const podIds = new Set(pods.map((pod) => pod.id));
  const brandIds = new Set(brands.map((brand) => brand.id));
  const processIds = new Set(processes.map((process) => process.id));
  const ruleIds = new Set(rules.map((rule) => rule.id));

  requireValid(employees.every((row) => text(row.name) && text(row.role) && id(row.podId) && podIds.has(row.podId)
    && integer(row.capacity, 1, 100) && weekdays(row.hardOff) && weekdays(row.preferredOff)
    && row.preferredOff.every((day) => !(row.hardOff as number[]).includes(day))
    && typeof row.worksHolidays === 'boolean' && integer(row.maxWeekDays, 0, 7)), 'Invalid employee configuration.');

  requireValid(pods.every((row) => text(row.name) && (row.leadId === '' ||
    (id(row.leadId) && employeeById.get(row.leadId)?.podId === row.id))), 'Invalid pod or lead.');
  requireValid(brands.every((row) => text(row.name)) && processes.every((row) => text(row.name)), 'Invalid brand or process name.');

  requireValid(rules.every((row) => id(row.brandId) && brandIds.has(row.brandId) && id(row.processId) && processIds.has(row.processId)
    && typeof row.calendar === 'string' && Object.hasOwn(calendarLabels, row.calendar)
    && integer(row.minimum, 0, 100) && integer(row.cost, 1, 100) && typeof row.exclusive === 'boolean'
    && record(row.weekdayMinimum) && Object.entries(row.weekdayMinimum).every(([day, minimum]) => /^[0-6]$/.test(day) && integer(minimum, 0, 100))
    && record(row.dateMinimum) && Object.keys(row.dateMinimum).length <= 366
    && Object.entries(row.dateMinimum).every(([day, minimum]) => date(day) && integer(minimum, 0, 100)))
    && distinct(rules, (row) => `${row.brandId}/${row.processId}`), 'Invalid or duplicate brand-process coverage rule.');

  requireValid(allocations.every((row) => id(row.employeeId) && employeeById.has(row.employeeId) && id(row.ruleId) && ruleIds.has(row.ruleId)
    && (row.kind === 'primary' || row.kind === 'backup')) && distinct(allocations, (row) => `${row.employeeId}/${row.ruleId}`), 'Invalid or duplicate allocation.');

  requireValid(events.every((row) => id(row.employeeId) && employeeById.has(row.employeeId)
    && date(row.date) && text(row.note, 160, true) && (row.kind === 'leave' || row.kind === 'comp-off' || row.kind === 'unavailable'))
    && distinct(events, (row) => `${row.employeeId}/${row.date}`), 'Invalid or duplicate employee availability entry.');

  requireValid(holidays.every((row) => date(row.date) && text(row.name)) && distinct(holidays, (row) => String(row.date)), 'Invalid or duplicate public holiday.');
  return input as unknown as Model;
}

function rosterShape(month: string, input: unknown): Roster {
  requireValid(isMonth(month) && object(input, ['month', 'status', 'assignments'], ['manualEdits'])
    && input.month === month && (input.status === 'draft' || input.status === 'published'), 'Invalid roster month or status.');
  const dateInMonth = (day: unknown) => date(day) && day.startsWith(`${month}-`);
  const { assignments, manualEdits } = input;
  requireValid(Array.isArray(assignments) && assignments.length <= 10_000 && assignments.every((row) =>
    object(row, ['date', 'employeeId', 'ruleId'], ['manual']) && dateInMonth(row.date) && id(row.employeeId) && id(row.ruleId)
    && (!Object.hasOwn(row, 'manual') || typeof row.manual === 'boolean'))
    && distinct(assignments, (row) => `${row.date}/${row.ruleId}/${row.employeeId}`), 'Invalid or duplicate roster assignment.');

  if (Object.hasOwn(input, 'manualEdits')) {
    requireValid(Array.isArray(manualEdits) && manualEdits.length <= 7_750 && manualEdits.every((row) =>
      object(row, ['date', 'ruleId']) && dateInMonth(row.date) && id(row.ruleId))
      && distinct(manualEdits, (row) => `${row.date}/${row.ruleId}`), 'Invalid or duplicate manual edit.');
  }

  // Draft assignments can retain deleted references so their conflicts remain visible until repair.
  return input as unknown as Roster;
}

function workspaceShape(input: unknown): Workspace {
  requireValid(object(input, ['version', 'model', 'rosters'], ['workflow', 'workflowAction']) && input.version === 1 && record(input.rosters)
    && Object.keys(input.rosters).length <= 24, 'Invalid or oversized workspace.');
  const model = modelShape(input.model);
  const rosters = Object.fromEntries(Object.entries(input.rosters).map(([month, roster]) => [month, rosterShape(month, roster)]));
  const action = input.workflowAction;
  if (action !== undefined) {
    requireValid(record(action) && id(action.podId) && (
      (object(action, ['kind','podId','month']) && action.kind === 'approve' && typeof action.month === 'string' && isMonth(action.month))
      || (object(action, ['kind','podId','digest']) && action.kind === 'invite' && typeof action.digest === 'string' && /^[a-f0-9]{64}$/.test(action.digest))
    ), 'Invalid review action.');
  }
  return { version: 1, model, rosters, ...(action ? { workflowAction: action as WorkflowAction } : {}) };
}

function checkPublications({model,rosters}: Workspace) {
  const records = Object.values(rosters);
  for (const roster of records) {
    if (roster.status !== 'published') continue;
    const before = new Date(`${roster.month}-01T00:00:00Z`);
    before.setUTCMonth(before.getUTCMonth() - 1);
    const after = new Date(`${roster.month}-01T00:00:00Z`);
    after.setUTCMonth(after.getUTCMonth() + 1);
    const related = [...(rosters[before.toISOString().slice(0, 7)]?.assignments ?? []), ...(rosters[after.toISOString().slice(0, 7)]?.assignments ?? [])];
    if (!validateRoster(model, roster, related).canPublish) {
      throw new ApiError(422, `Resolve mandatory issues before publishing the ${roster.month} roster.`, 'publication-conflict');
    }
  }
}

async function cappedJson(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Send JSON with the application/json content type.');
  }
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) throw new ApiError(413, 'The workspace has reached its storage limit.');
  requireValid(request.body, 'The workspace body is missing.');
  const reader = request.body.getReader();
  const textDecoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => {});
        throw new ApiError(413, 'The workspace has reached its storage limit.');
      }
      body += textDecoder.decode(value, { stream: true });
    }
    return JSON.parse(body + textDecoder.decode());
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(400, 'The workspace body is not valid JSON.');
  } finally {
    reader.releaseLock();
  }
}

async function digest(value: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
}
async function credential(request: Request): Promise<{id: string; podId?: string; digest?: string}> {
  const pod = /^Bearer pod\.([a-f0-9]{64})\.([a-zA-Z0-9][a-zA-Z0-9_-]{0,119})\.([a-f0-9]{64})$/.exec(request.headers.get('authorization') ?? '');
  if (pod) return {id: pod[1]!, podId: pod[2]!, digest: await digest(pod[3]!)};

  const key = request.headers.get('authorization')?.match(authPattern)?.[1];
  if (!key) throw new ApiError(401, 'A valid private workspace key is required.');
  return { id: await digest(key) };
}

function d1Workspaces(db: WorkerEnv['DB']): WorkspaceStore<number> {
  return {
    async read(id) {
      const row = await db.prepare(`SELECT ${DATABASE_COLUMNS} FROM roster_workspaces WHERE id = ?`).bind(id).first<WorkspaceRow>();
      if (!row) return null;
      return {
        version: row.revision,
        snapshot: {
          revision: row.revision,
          workspace: JSON.parse(row.current_data),
          ...(row.reset_backup ? { backup: JSON.parse(row.reset_backup) } : {}),
        },
      };
    },
    async write(id, previous, next) {
      const data = JSON.stringify(next.workspace);
      const backup = next.backup ? JSON.stringify(next.backup) : null;
      const change = previous === null
        ? db.prepare(`INSERT INTO roster_workspaces (id, revision, current_data, reset_backup) VALUES (?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING RETURNING revision`).bind(id, next.revision, data, backup)
        : db.prepare(`UPDATE roster_workspaces SET revision = ?, current_data = ?, reset_backup = ?
          WHERE id = ? AND revision = ? RETURNING revision`).bind(next.revision, data, backup, id, previous);
      return (await change.first()) !== null;
    },
  };
}

function revisionConflict(): ApiError {
  return new ApiError(409, 'This workspace changed in another browser or tab. Reload to get the latest version.', 'revision-conflict');
}

async function editWorkspace<V extends string | number>(request: Request, store: WorkspaceStore<V>, id: string, actor: WorkflowActor,
  current: Awaited<ReturnType<WorkspaceStore<V>['read']>>): Promise<Response> {
  const body = await cappedJson(request);
  if (typeof actor === 'object') {
    if (!current || !object(body, ['expectedRevision','approveMonth']) || !integer(body.expectedRevision,0,Number.MAX_SAFE_INTEGER - 1)
      || typeof body.approveMonth !== 'string' || !isMonth(body.approveMonth)) {
      throw new ApiError(403, 'This review link only accepts a month and revision for approval.');
    }
    if (current.snapshot.revision !== body.expectedRevision) throw revisionConflict();
    const workspace = applyWorkflow(current.snapshot.workspace, {...current.snapshot.workspace, workflowAction: {
      kind:'approve', month:body.approveMonth, podId:actor.podId,
    }}, actor);
    const next = {...current.snapshot, workspace, revision: current.snapshot.revision + 1};
    if (!await store.write(id, current.version, next)) throw revisionConflict();
    return json(reviewSnapshot(next,actor.podId));
  }
  requireValid(object(body, ['expectedRevision', 'workspace', 'mode']) && integer(body.expectedRevision, 0, Number.MAX_SAFE_INTEGER - 1)
    && record(body.workspace) && (body.mode === 'edit' || body.mode === 'reset' || body.mode === 'undo'), 'Invalid save request.');
  const { expectedRevision, mode } = body;
  if ((current?.snapshot.revision ?? 0) !== expectedRevision) throw revisionConflict();
  let backup = current?.snapshot.backup;
  let workspace: Workspace;
  if (mode === 'undo') {
    if (!backup) throw new ApiError(409, 'There is no reset to undo.', 'no-backup');
    workspace = backup;
    backup = undefined;
  } else if (mode === 'reset') {
    workspace = { version: 1, model: createDemoModel(), rosters: {} };
    backup = current?.snapshot.workspace ?? workspace;
  } else {
    workspace = workspaceShape(body.workspace);
  }

  const original = current?.snapshot.workspace ?? { version: 1, model: createDemoModel(), rosters: {} };
  // Report safety findings before approval blockers for a new publication.
  if (mode === 'edit') {
    const newlyPublished = Object.values(workspace.rosters).some(r => r.status === 'published' && original.rosters[r.month]?.status !== 'published');
    if (newlyPublished) checkPublications(workspace);
  }
  workspace = applyWorkflow(original, workspace, actor, mode);
  checkPublications(workspace);
  const next = { revision: expectedRevision + 1, workspace, ...(backup && { backup }) };
  if (!await store.write(id, current?.version ?? null, next)) throw revisionConflict();
  return json(next);
}

export async function handleWorkspace<V extends string | number>(
  request: Request, store: WorkspaceStore<V>, trustedOrigin: string | null = null,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname !== API_PATH) return json({ error: 'API route not found.' }, 404);
  if (request.method !== 'GET' && request.method !== 'PUT') {
    return json({ error: 'Method not allowed.' }, 405, { Allow: 'GET, PUT' });
  }
  try {
    const origin = request.headers.get('origin');
    const crossSite = (origin && origin !== url.origin) || request.headers.get('sec-fetch-site') === 'cross-site';
    if (request.method === 'PUT' && crossSite && !(origin && origin === trustedOrigin)) {
      throw new ApiError(403, 'Open Shiftline directly to save changes.');
    }
    const token = await credential(request);
    const current = await store.read(token.id);
    let actor: WorkflowActor = 'operations';
    if (token.podId) {
      const ws = current?.snapshot.workspace;
      const lead = ws?.model.pods.find(p => p.id === token.podId)?.leadId;
      if (!lead || !ws?.workflow?.grants.some(g => g.podId === token.podId && g.leadId === lead && g.digest === token.digest)) {
        throw new ApiError(403, 'This review link has expired. Request a new link from operations.');
      }
      actor = {podId: token.podId};
    }
    if (request.method === 'PUT') return await editWorkspace(request, store, token.id, actor, current);
    if (typeof actor === 'object' && current) return json(reviewSnapshot(current.snapshot, actor.podId));
    return json(current?.snapshot ?? { revision: 0 });
  } catch (error) {
    if (error instanceof WorkflowError) return json({error: error.message}, error.status);
    if (error instanceof ApiError) {
      const headers = error.status === 401 ? { 'www-authenticate': 'Bearer' } : undefined;
      return json({ error: error.message, ...(error.code && { code: error.code }) }, error.status, headers);
    }
    return json({ error: 'The central workspace is unavailable. Try again shortly.' }, 503);
  }
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    return handleWorkspace(request, d1Workspaces(env.DB));
  },
};
