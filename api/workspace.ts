import { blobWorkspaces } from '../server/blob-workspaces.js';
import { handleWorkspace } from '../server/worker.js';

const hostingOrigins = new Set([
  'https://shiftline-roster-aadi.web.app',
  'https://shiftline-roster-aadi.firebaseapp.com',
]);
const allowedHeaders = new Set(['authorization', 'content-type']);

export default {
  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/workspace') return handleWorkspace(request, blobWorkspaces);
    const origin = request.headers.get('origin');
    const hostingOrigin = origin && hostingOrigins.has(origin) ? origin : null;
    const headers = new Headers({ Vary: 'Origin', 'Cache-Control': 'no-store' });
    if (origin && origin !== url.origin && !hostingOrigin) return new Response(null, { status: 403, headers });

    if (request.method === 'OPTIONS') {
      headers.append('Vary', 'Access-Control-Request-Method, Access-Control-Request-Headers');
      const method = request.headers.get('access-control-request-method');
      const requestedHeaders = request.headers.get('access-control-request-headers')?.toLowerCase().split(',') ?? [];
      if (!hostingOrigin || (method !== 'GET' && method !== 'PUT') ||
          requestedHeaders.some((name) => !allowedHeaders.has(name.trim()))) {
        return new Response(null, { status: 403, headers });
      }
      headers.set('Access-Control-Allow-Origin', hostingOrigin);
      headers.set('Access-Control-Allow-Methods', 'GET, PUT');
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      headers.set('Access-Control-Max-Age', '600');
      return new Response(null, { status: 204, headers });
    }

    const response = await handleWorkspace(request, blobWorkspaces, hostingOrigin);
    response.headers.append('Vary', 'Origin');
    if (hostingOrigin) response.headers.set('Access-Control-Allow-Origin', hostingOrigin);
    return response;
  },
};
