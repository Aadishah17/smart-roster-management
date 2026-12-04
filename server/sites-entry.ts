import worker from './worker';
import type { WorkerEnv } from './worker';
import assets from 'virtual:shiftline-assets';

function deliverAsset(request: Request) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const pathname = new URL(request.url).pathname;
  if (pathname === '/demo' || pathname === '/demo/') return Response.redirect('https://aadishah17.github.io/smart-roster-management/demo/', 302);
  const asset = assets[pathname === '/' ? '/index.html' : pathname];
  if (!asset) return new Response('Page not found.', { status: 404 });
  const [type, encoded] = asset;
  const bytes = request.method === 'HEAD' ? null : Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  return new Response(bytes, { headers: {
    'Content-Type': type,
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
  } });
}

export default {
  fetch(request: Request, env: Pick<WorkerEnv, 'DB'>) {
    return worker.fetch(request, { DB: env.DB, ASSETS: { fetch: async (assetRequest) => deliverAsset(assetRequest) } });
  },
};
