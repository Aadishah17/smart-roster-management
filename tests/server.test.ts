import { createHash } from 'node:crypto';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import worker, { type WorkerEnv } from '../server/worker';
import { generateRoster } from '../src/domain/scheduler';
import { createDemoModel, demoMonth } from '../src/domain/seed';
import type { Workspace } from '../src/workspace';

const origin = 'https://roster.example';
const route = `${origin}/api/workspace`;
const keyA = 'ab'.repeat(32);
const keyB = 'cd'.repeat(32);
type Mode = 'edit' | 'reset' | 'undo';

interface Snapshot {
  revision: number;
  workspace: Workspace;
  backup?: Workspace;
}

function sqliteAdapter(db: DatabaseSync): WorkerEnv['DB'] {
  return {
    prepare(sql) {
      function statement(values: SQLInputValue[]) {
        return {
          bind: (...next: SQLInputValue[]) => statement(next),
          async first<T>() { return (db.prepare(sql).get(...values) as T | undefined) ?? null; },
        };
      }
      return statement([]);
    },
  };
}

function workspace(label?: string): Workspace {
  const model = createDemoModel();
  if (label) model.brands[0]!.name = label;
  return { version: 1, model, rosters: {} };
}

describe('central workspaces', () => {
  let db: DatabaseSync;
  let env: WorkerEnv;

  beforeEach(() => {
    db = new DatabaseSync(':memory:');
    db.exec(readFileSync(new URL('../drizzle/0000_workspaces.sql', import.meta.url), 'utf8'));
    env = { DB: sqliteAdapter(db), ASSETS: { async fetch() { return new Response('asset'); } } };
  });

  afterEach(() => db.close());

  function read(key = keyA) {
    return worker.fetch(new Request(route, { headers: { Authorization: `Bearer ${key}` } }), env);
  }

  function put(expectedRevision: number, value: Workspace, key = keyA, mode: Mode = 'edit') {
    return worker.fetch(new Request(route, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ expectedRevision, workspace: value, mode }),
    }), env);
  }

  it('returns independent private data and lets different clients use the same key', async () => {
    expect(await (await read()).json()).toEqual({ revision: 0 });
    const result = await put(0, workspace('First browser'));
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(result.headers.get('access-control-allow-origin')).toBeNull();
    expect((await (await read()).json() as Snapshot).workspace.model.brands[0]!.name).toBe('First browser');
    expect(await (await read(keyB)).json()).toEqual({ revision: 0 });
    expect((await put(0, workspace('Separate visitor'), keyB)).status).toBe(200);
    expect((await (await read()).json() as Snapshot).workspace.model.brands[0]!.name).toBe('First browser');
    expect((await (await read(keyB)).json() as Snapshot).workspace.model.brands[0]!.name).toBe('Separate visitor');
    const rows = db.prepare('SELECT id, current_data FROM roster_workspaces').all();
    expect(rows.map((row) => row.id).sort()).toEqual([keyA, keyB].map((key) => createHash('sha256').update(key).digest('hex')).sort());
    expect(rows.every((row) => ![keyA, keyB].some((key) => String(row.current_data).includes(key)))).toBe(true);
  });

  it('accepts only one racing create and one racing edit with the same revision', async () => {
    const create = await Promise.all([put(0, workspace('One')), put(0, workspace('Two'))]);
    expect(create.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await create.find(({ status }) => status === 409)!.json()).toMatchObject({ code: 'revision-conflict' });
    const updates = await Promise.all([put(1, workspace('Three')), put(1, workspace('Four'))]);
    expect(updates.map(({ status }) => status).sort()).toEqual([200, 409]);
    const saved = await (await read()).json() as Snapshot;
    expect(saved.revision).toBe(2);
    expect(['Three', 'Four']).toContain(saved.workspace.model.brands[0]!.name);
  });

  it('resets to the server seed and undoes from the persisted server snapshot once', async () => {
    expect((await put(0, workspace('Before reset'))).status).toBe(200);
    const reset = await put(1, workspace('Client must not choose reset content'), keyA, 'reset');
    const resetSnapshot = await reset.json() as Snapshot;
    expect(resetSnapshot.revision).toBe(2);
    expect(resetSnapshot.workspace.model.brands[0]!.name).toBe('Fable & Fern');
    expect(resetSnapshot.backup?.model.brands[0]!.name).toBe('Before reset');
    expect((await put(2, workspace('After reset edits'))).status).toBe(200);
    expect((await put(2, workspace(), keyA, 'undo')).status).toBe(409);
    const undo = await put(3, workspace('Unauthorized replacement backup'), keyA, 'undo');
    const undoSnapshot = await undo.json() as Snapshot;
    expect(undoSnapshot.revision).toBe(4);
    expect(undoSnapshot.workspace.model.brands[0]!.name).toBe('Before reset');
    expect(undoSnapshot.backup).toBeUndefined();
    const again = await put(4, workspace(), keyA, 'undo');
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'no-backup' });
  });

  it('rejects missing, malformed, and cross-origin credentials before writing', async () => {
    const unauthorized = await worker.fetch(new Request(route), env);
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('www-authenticate')).toBe('Bearer');
    expect((await read(keyA.toUpperCase())).status).toBe(401);
    const blocked = await worker.fetch(new Request(route, {
      method: 'PUT', headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': 'application/json', Origin: 'https://foreign.example' },
      body: JSON.stringify({ expectedRevision: 0, workspace: workspace(), mode: 'edit' }),
    }), env);
    expect(blocked.status).toBe(403);
    expect(blocked.headers.get('access-control-allow-origin')).toBeNull();
    expect(await (await read()).json()).toEqual({ revision: 0 });
    expect((await worker.fetch(new Request(`${origin}/api/unknown`), env)).status).toBe(404);
    expect((await worker.fetch(new Request(route, { method: 'OPTIONS' }), env)).status).toBe(405);
    expect(await (await worker.fetch(new Request(`${origin}/assets/index.js`), env)).text()).toBe('asset');
  });

  it('rejects malformed/oversized JSON, nested records, references and duplicate rows', async () => {
    const body = (raw: string, contentType = 'application/json') => worker.fetch(new Request(route, {
      method: 'PUT', headers: { Authorization: `Bearer ${keyA}`, 'Content-Type': contentType }, body: raw,
    }), env);
    expect((await body('[invalid JSON')).status).toBe(400);
    expect((await body('{}', 'text/plain')).status).toBe(415);
    expect((await body(JSON.stringify('a'.repeat(900_000)))).status).toBe(413);

    const invalidDate = workspace();
    invalidDate.model.events[0]!.date = '2026-02-29';
    expect((await put(0, invalidDate)).status).toBe(400);
    const unknownPod = workspace();
    unknownPod.model.employees[0]!.podId = 'missing';
    expect((await put(0, unknownPod)).status).toBe(400);
    const invalidRule = workspace();
    invalidRule.model.rules[0]!.cost = Infinity;
    expect((await put(0, invalidRule)).status).toBe(400);
    const duplicate = workspace();
    duplicate.model.allocations.push({ ...duplicate.model.allocations[0]!, id: 'duplicate' });
    expect((await put(0, duplicate)).status).toBe(400);
    const invalidShape = workspace();
    Object.assign(invalidShape.model.employees[0]!, { extra: { invalid: true } });
    expect((await put(0, invalidShape)).status).toBe(400);
    expect(await (await read()).json()).toEqual({ revision: 0 });
  });

  it('enforces scoped pod approvals, final operations publication and change notifications', async () => {
    const value = workspace();
    value.rosters[demoMonth] = { month: demoMonth, status: 'published', assignments: [] };
    const invalid = await put(0, value);
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toMatchObject({ code: 'publication-conflict' });

    value.rosters[demoMonth] = { ...generateRoster(value.model, demoMonth), status: 'published' };
    const blocked = await put(0, value);
    expect(blocked.status).toBe(422);
    expect(await blocked.json()).toMatchObject({error:expect.stringContaining('approvals')});
    value.rosters[demoMonth].status = 'draft';
    let snapshot = await (await put(0, value)).json() as Snapshot;
    const hash = (s:string) => createHash('sha256').update(s).digest('hex');
    const approve = (key:string, revision:number) => worker.fetch(new Request(route, {
      method:'PUT', headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
      body:JSON.stringify({approveMonth:demoMonth,expectedRevision:revision}),
    }),env);
    for (const [i,pod] of value.model.pods.entries()) {
      const secret = (i + 1).toString().padStart(64,'0');
      const token = ['pod',hash(keyA),pod.id,secret].join('.');
      const action = {kind:'invite' as const,podId:pod.id,digest:hash(secret)};
      const grant = await put(snapshot.revision,{...snapshot.workspace,workflowAction:action});
      expect(grant.status).toBe(200);
      snapshot = await grant.json() as Snapshot;
      const scoped = await (await read(token)).json() as Snapshot;
      expect(scoped.workspace.model.pods.map(p => p.id)).toEqual([pod.id]);
      expect(scoped.workspace.model.employees.every(e => e.podId === pod.id)).toBe(true);
      expect(scoped.workspace.model.events.every(e => e.note === '')).toBe(true);
      expect(scoped.workspace.workflow?.grants).toEqual([]);
      expect(scoped.backup).toBeUndefined();
      expect((await put(snapshot.revision, snapshot.workspace, token)).status).toBe(403);
      expect((await approve(token, snapshot.revision - 1)).status).toBe(409);
      const approval = await approve(token,snapshot.revision);
      expect(approval.status).toBe(200);
      const approved = await approval.json() as Snapshot;
      expect(approved.workspace.workflow?.approvals).toHaveLength(1);
      expect(approved.workspace.workflow?.approvals[0]?.podId).toBe(pod.id);
      snapshot = await (await read()).json() as Snapshot;
    }
    snapshot.workspace.rosters[demoMonth]!.status = 'published';
    const published = await put(snapshot.revision,snapshot.workspace);
    expect(published.status).toBe(200);
    snapshot = await published.json() as Snapshot;
    expect(snapshot.workspace.workflow?.notices[0]?.message).toMatch(/published/);
    snapshot.workspace.model.brands[0]!.name = 'Renamed brand';
    const edited = await put(snapshot.revision,snapshot.workspace);
    expect(edited.status).toBe(200);
    snapshot = await edited.json() as Snapshot;
    expect(snapshot.workspace.rosters[demoMonth]?.status).toBe('draft');
    expect(snapshot.workspace.workflow?.approvals).toHaveLength(0);
    expect(snapshot.workspace.workflow?.notices[0]?.message).toMatch(/reopened/);
    const first = snapshot.workspace.model.pods[0]!;
    const firstToken = ['pod',hash(keyA),first.id,'1'.padStart(64,'0')].join('.');
    const rotated = await put(snapshot.revision,{...snapshot.workspace,workflowAction:{kind:'invite',podId:first.id,digest:hash('rotated')}});
    expect(rotated.status).toBe(200);
    expect((await read(firstToken)).status).toBe(403);
    expect((await approve(firstToken,snapshot.revision + 1)).status).toBe(403);
  });
});
