import { blobWorkspaces } from '../server/blob-workspaces.js';
import { handleWorkspace } from '../server/worker.js';

export default {
  fetch(request: Request) {
    return handleWorkspace(request, blobWorkspaces);
  },
};
