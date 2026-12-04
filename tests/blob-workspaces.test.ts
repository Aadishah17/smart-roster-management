import { createHash } from 'node:crypto';
import { BlobError, BlobPreconditionFailedError, get, put } from '@vercel/blob';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/workspace';
import { blobWorkspaces } from '../server/blob-workspaces';
import { createDemoModel } from '../src/domain/seed';
import type { StoredWorkspace, Workspace } from '../src/workspace';

vi.mock('@vercel/blob', async (load) => ({
  ...await load<typeof import('@vercel/blob')>(),
  get: vi.fn(),
  put: vi.fn(),
}));

const origin = 'https://shiftline.example';
const url = `${origin}/api/workspace`;
const key = 'ab'.repeat(32);
const documents = new Map<string, { data: string; etag: string }>();
let writes = 0;

function workspace(label: string): Workspace {
  const model = createDemoModel();
  model.brands[0]!.name = label;
  return { version: 1, model, rosters: {} };
}

function change(expectedRevision: number, mode: 'edit' | 'reset' | 'undo', value: Workspace) {
  return api.fetch(new Request(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ expectedRevision, mode, workspace: value }),
  }));
}

function read(bearer = key) {
  return api.fetch(new Request(url, { headers: { Authorization: `Bearer ${bearer}` } }));
}

function metadata(pathname: string, etag: string) {
  return {
    pathname, etag, url: `https://blob.example/${pathname}`, downloadUrl: `https://blob.example/${pathname}?download=1`,
    contentType: 'application/json', contentDisposition: 'attachment', cacheControl: 'private', uploadedAt: new Date(0),
  };
}

beforeEach(() => {
  documents.clear();
  writes = 0;
  vi.resetAllMocks();

  vi.mocked(get).mockImplementation(async (path) => {
    const doc = documents.get(path);
    if (!doc) return null;
    return {
      statusCode: 200, headers: new Headers(), stream: new Response(doc.data).body!,
      blob: { ...metadata(path, doc.etag), size: Buffer.byteLength(doc.data) },
    };
  });
  vi.mocked(put).mockImplementation(async (path, data, options) => {
    const current = documents.get(path);
    if (current && !options.allowOverwrite) throw new BlobError('Pathname already exists');
    if (options.ifMatch !== undefined && options.ifMatch !== current?.etag) throw new BlobPreconditionFailedError();
    if (typeof data !== 'string') throw new Error('Expected a serialized snapshot');
    const etag = `etag-${++writes}`;
    documents.set(path, { data, etag });
    return metadata(path, etag);
  });
});

describe('Vercel private workspace storage', () => {
  it('serves isolated fresh workspaces and keeps reset and single-use undo on the server', async () => {
    const empty = await read();
    expect(empty.headers.get('cache-control')).toBe('no-store');
    expect(await empty.json()).toEqual({ revision: 0 });

    const before = workspace('Before reset');
    const input = workspace('Ignored reset or undo input');
    expect((await change(0, 'edit', before)).status).toBe(200);
    expect(await (await read('cd'.repeat(32))).json()).toEqual({ revision: 0 });
    const reset: StoredWorkspace = await (await change(1, 'reset', input)).json();
    expect(reset.workspace.model.brands[0]!.name).toBe('Fable & Fern');
    expect(reset.backup).toEqual(before);
    expect((await change(2, 'edit', workspace('After reset'))).status).toBe(200);
    expect(await (await change(3, 'undo', input)).json()).toEqual({ revision: 4, workspace: before });
    expect(await (await change(4, 'undo', input)).json()).toMatchObject({ code: 'no-backup' });

    const path = `workspaces/${createHash('sha256').update(key).digest('hex')}.json`;
    expect([...documents.keys()]).toEqual([path]);
    for (const [, options] of vi.mocked(get).mock.calls) {
      expect(options).toMatchObject({ access: 'private', useCache: false, headers: { 'accept-encoding': 'identity' } });
    }
    expect(put).toHaveBeenNthCalledWith(1, path, expect.any(String),
      expect.objectContaining({ access: 'private', allowOverwrite: false, addRandomSuffix: false }));
    expect(put).toHaveBeenNthCalledWith(2, path, expect.any(String),
      expect.objectContaining({ access: 'private', allowOverwrite: true, ifMatch: 'etag-1' }));
  });

  it('rejects a second creator and a writer that lost its ETag after reading', async () => {
    const id = '0'.repeat(64);
    const first = { revision: 1, workspace: workspace('First writer') };
    const next = { revision: 2, workspace: workspace('Winning edit') };
    expect(await blobWorkspaces.write(id, null, first)).toBe(true);
    expect(await blobWorkspaces.write(id, null, first)).toBe(false);
    const previous = (await blobWorkspaces.read(id))!.version;
    expect(await blobWorkspaces.write(id, previous, next)).toBe(true);
    expect(await blobWorkspaces.write(id, previous, { revision: 2, workspace: workspace('Losing edit') })).toBe(false);
    expect((await blobWorkspaces.read(id))?.snapshot).toEqual(next);
  });

  it('reports infrastructure failures separately from conflicts and rejects invalid keys before storage', async () => {
    expect((await api.fetch(new Request(url))).status).toBe(401);
    expect(get).not.toHaveBeenCalled();
    vi.mocked(put).mockRejectedValueOnce(new BlobError('Write unavailable'));
    const failed = await change(0, 'edit', workspace('Unsaved'));
    expect(failed.status).toBe(503);
    expect(await (await read()).json()).toEqual({ revision: 0 });
    vi.mocked(get).mockRejectedValueOnce(new BlobError('Read unavailable'));
    expect((await read()).status).toBe(503);
  });
});
