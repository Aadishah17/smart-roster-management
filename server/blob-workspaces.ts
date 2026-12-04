import { BlobError, BlobPreconditionFailedError, get, put } from '@vercel/blob';
import type { StoredWorkspace } from '../src/workspace.js';
import type { WorkspaceStore } from './worker.js';

// Conditional writes need the tag of the stored bytes, including for large, compressible rosters.
const readOptions = { access: 'private', useCache: false, headers: { 'accept-encoding': 'identity' } } as const;

export const blobWorkspaces: WorkspaceStore<string> = {
  async read(id) {
    const result = await get(`workspaces/${id}.json`, readOptions);
    if (!result) return null;
    if (result.statusCode !== 200 || !result.blob.etag) throw new Error('Could not read a versioned workspace.');
    const snapshot: StoredWorkspace = await new Response(result.stream).json();
    return { snapshot, version: result.blob.etag };
  },

  async write(id, previous, next) {
    const path = `workspaces/${id}.json`;
    try {
      await put(path, JSON.stringify(next), {
        access: 'private',
        contentType: 'application/json',
        addRandomSuffix: false,
        ...(previous === null ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: previous }),
      });
      return true;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) return false;
      // The SDK has no dedicated "already exists" error for a racing create.
      if (previous === null && error instanceof BlobError) {
        const existing = await get(path, readOptions);
        if (existing) {
          await existing.stream?.cancel();
          return false;
        }
      }
      throw error;
    }
  },
};
