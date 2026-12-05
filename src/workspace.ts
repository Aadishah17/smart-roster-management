import { applyWorkflow, type Workflow, type WorkflowAction } from './workflow';
import { isMonth } from './domain/model';
import type { Model, Roster } from './domain/model';
import { createDemoModel } from './domain/seed';

export interface Workspace {
  version: 1;
  workflow?: Workflow;
  workflowAction?: WorkflowAction;
  model: Model;
  rosters: Record<string, Roster>;
}

export interface StoredWorkspace {
  revision: number;
  workspace: Workspace;
  backup?: Workspace;
}

const workspaceKey = 'demo';
const dataStore = 'workspace';

export function freshWorkspace(): Workspace {
  return { version: 1, model: createDemoModel(), rosters: {} };
}

function checkWorkspace(data: unknown): data is Workspace {
  if (!data || typeof data !== 'object') return false;
  const { version, model, rosters } = data as Partial<Workspace>;
  if (version !== 1 || !model || !rosters || typeof rosters !== 'object') return false;
  const collections: (keyof Model)[] = ['employees', 'pods', 'brands', 'processes', 'rules', 'allocations', 'events', 'holidays'];
  return collections.every((key) => Array.isArray(model[key]) && model[key].every((row) => row && typeof row.id === 'string'))
    && Object.entries(rosters).every(([month, roster]) => isMonth(month) && roster?.month === month
      && Array.isArray(roster.assignments) && ['draft', 'published'].includes(roster.status));
}

export function openWorkspace(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('shiftline-roster', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(dataStore);
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close any older Shiftline tabs to reopen browser storage.'));
  });
}

export function readWorkspace(database: IDBDatabase): Promise<StoredWorkspace> {
  return new Promise((resolve, reject) => {
    const request = database.transaction(dataStore).objectStore(dataStore).get(workspaceKey);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const record: StoredWorkspace | undefined = request.result;
      if (!record) return resolve({ workspace: freshWorkspace(), revision: 0 });
      if (!Number.isSafeInteger(record.revision) || !checkWorkspace(record.workspace) || (record.backup && !checkWorkspace(record.backup))) {
        return reject(new Error('Saved workspace format could not be read.'));
      }
      resolve(record);
    };
  });
}

export function writeWorkspace(
  database: IDBDatabase,
  current: StoredWorkspace,
  workspace: Workspace,
  mode: 'edit' | 'reset' | 'undo',
): Promise<StoredWorkspace> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(dataStore, 'readwrite');
    const store = transaction.objectStore(dataStore);
    const check = store.get(workspaceKey);
    const backup = mode === 'reset' ? current.workspace : mode === 'edit' ? current.backup : undefined;
    const result = { workspace: applyWorkflow(current.workspace, workspace, 'local', mode), revision: current.revision + 1, backup };
    let stale = false;
    check.onsuccess = () => {
      if ((check.result?.revision ?? 0) !== current.revision) {
        stale = true;
        transaction.abort();
        return;
      }
      store.put(result, workspaceKey);
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(new Error(stale
      ? 'This workspace changed in another tab. Reload to get the latest version.'
      : 'Browser storage could not save this change. Try again before closing the tab.'));
  });
}
