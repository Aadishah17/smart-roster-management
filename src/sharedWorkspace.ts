import { isMonth } from './domain/model';
import { freshWorkspace } from './workspace';
import type { StoredWorkspace, Workspace } from './workspace';

const keyPattern = /^[a-f0-9]{64}$/;
const podToken = /^pod\.([a-f0-9]{64})\.([a-zA-Z0-9][a-zA-Z0-9_-]{0,119})\.([a-f0-9]{64})$/;
const podStorage = 'shiftline-pod-review';
const storageName = 'shiftline-private-workspace';
const workspaceEndpoint = import.meta.env.MODE === 'firebase'
  ? 'https://shiftline-roster-aadi.vercel.app/api/workspace'
  : '/api/workspace';
const timeoutMs = 12_000;
let inMemoryKey: string | undefined;

function readKey(storage: 'localStorage' | 'sessionStorage') {
  try {
    const value = window[storage].getItem(storageName);
    return value && keyPattern.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function persistKey(key: string) {
  inMemoryKey = key;
  for (const storage of ['localStorage', 'sessionStorage'] as const) {
    try {
      window[storage].setItem(storageName, key);
    } catch {
      // A browser may block one storage mechanism while allowing the other.
    }
  }
}

export interface SharedAccess {key: string; link: string; podId?: string; month?: string}
export function createSharedAccess(): SharedAccess {
  const { hash, href, pathname, search } = window.location;
  const review = hash.startsWith('#review=') ? hash.slice(8) : undefined;
  let remembered: string | null = null;
  try { remembered = window.sessionStorage.getItem(podStorage); } catch { /* Memory-only browser. */ }
  const reviewKey = review ?? (!hash && remembered) ?? undefined;
  if (reviewKey && podToken.test(reviewKey)) {
    const podId = podToken.exec(reviewKey)![2];
    const link = new URL(href);
    link.hash = 'review=' + reviewKey;
    try {
      window.sessionStorage.setItem(podStorage, reviewKey);
      window.history.replaceState(window.history.state, '', pathname + search);
    } catch { /* Keep the scoped link when session storage is unavailable. */ }
    const month = link.searchParams.get('month');
    return {key: reviewKey, link: link.href, podId, ...(month && isMonth(month) ? {month} : {})};
  }
  if (review !== undefined) throw new Error('The pod review link is incomplete. Request a fresh link from operations.');
  try {window.sessionStorage.removeItem(podStorage);} catch { /* Storage is optional. */ }
  const incomingKey = /^#workspace=([a-f0-9]{64})$/.exec(hash)?.[1];
  if (hash.startsWith('#workspace=')) {
    window.history.replaceState(window.history.state, '', pathname + search);
  }

  const key = incomingKey ?? readKey('localStorage') ?? readKey('sessionStorage') ?? inMemoryKey
    ?? Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  persistKey(key);

  const link = new URL(href);
  link.search = '';
  link.hash = 'workspace=' + key;
  return { key, link: link.href };
}

async function hexDigest(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function makeReviewLink(access: SharedAccess, podId: string, month: string) {
  if (access.podId || !keyPattern.test(access.key)) throw new Error('Only operations can create review links.');
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,'0')).join('');
  const link = new URL(access.link);
  link.searchParams.set('month', month);
  link.hash = ['review=pod', await hexDigest(access.key), podId, secret].join('.');
  return {link: link.href, digest: await hexDigest(secret)};
}

function isWorkspace(value: unknown): value is Workspace {
  if (!value || typeof value !== 'object') return false;
  const workspace = value as Partial<Workspace>;
  const { model, rosters } = workspace;
  if (workspace.version !== 1 || !model || !rosters || Array.isArray(rosters) || typeof rosters !== 'object') return false;
  return [model.employees, model.pods, model.brands, model.processes,
    model.rules, model.allocations, model.events, model.holidays].every((items) => Array.isArray(items));
}

async function request(key: string, data?: {
  expectedRevision: number;
  workspace: Workspace;
  mode: 'edit' | 'reset' | 'undo';
}): Promise<StoredWorkspace> {
  if (!keyPattern.test(key) && !podToken.test(key)) throw new Error('Open a valid private workspace link and try again.');

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  let result: unknown;
  try {
    response = await fetch(workspaceEndpoint, {
      method: data ? 'PUT' : 'GET',
      headers: {
        Authorization: 'Bearer ' + key,
        ...(data && { 'Content-Type': 'application/json' }),
      },
      body: data ? JSON.stringify(podToken.test(key)
        ? {expectedRevision: data.expectedRevision, approveMonth: data.workspace.workflowAction?.kind === 'approve' ? data.workspace.workflowAction.month : undefined}
        : data) : null,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    result = await response.json().catch(() => undefined);
  } catch {
    throw new Error(controller.signal.aborted
      ? 'The shared workspace took too long to respond. Try again.'
      : 'The shared workspace could not be reached. Check your connection and try again.');
  } finally {
    window.clearTimeout(timer);
  }
  if (controller.signal.aborted) throw new Error('The shared workspace took too long to respond. Try again.');

  if (!response.ok) {
    const error = result && typeof result === 'object' ? result as { error?: unknown; code?: unknown } : undefined;
    if (response.status === 409) {
      if (error?.code === 'no-backup') throw new Error('There is no reset to undo.');
      throw new Error('This workspace changed in another browser or tab. Reload to get the latest version.');
    }
    if ([400, 403, 413, 415, 422].includes(response.status)
      && typeof error?.error === 'string' && error.error.length <= 240) {
      throw new Error(error.error);
    }
    throw new Error('The shared workspace is unavailable. Try again shortly.');
  }

  if (!result || typeof result !== 'object') throw new Error('The shared workspace returned an unreadable response.');
  const { revision, workspace, backup } = result as Partial<StoredWorkspace>;
  if (!data && revision === 0 && workspace === undefined && backup === undefined) {
    return { revision: 0, workspace: freshWorkspace() };
  }
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 || !isWorkspace(workspace)
    || (backup !== undefined && !isWorkspace(backup)) || (data && revision !== data.expectedRevision + 1)) {
    throw new Error('The shared workspace returned an unreadable response.');
  }
  return backup === undefined ? { revision, workspace } : { revision, workspace, backup };
}

export function readSharedWorkspace(key: string) {
  return request(key);
}

export function writeSharedWorkspace(
  key: string,
  current: StoredWorkspace,
  workspace: Workspace,
  mode: 'edit' | 'reset' | 'undo',
) {
  return request(key, { expectedRevision: current.revision, workspace, mode });
}
