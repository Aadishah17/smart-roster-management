import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import site from '../dist/server/index.js';

mkdirSync('output', { recursive: true });
const path = 'output/preview-workspaces.sqlite';
const initialize = !existsSync(path);
const db = new DatabaseSync(path);
if (initialize) db.exec(readFileSync('drizzle/0000_workspaces.sql', 'utf8'));
const DB = {
  prepare(sql) {
    const statement = (...values) => ({ bind: statement, first: async () => db.prepare(sql).get(...values) ?? null });
    return statement();
  },
};
const server = http.createServer(async (request, response) => {
  try {
    const options = { method: request.method, headers: request.headers };
    if (request.method !== 'GET' && request.method !== 'HEAD') Object.assign(options, { body: Readable.toWeb(request), duplex: 'half' });
    const result = await site.fetch(new Request(new URL(request.url, `http://127.0.0.1:${port}`), options), { DB });
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    response.writeHead(500);
    response.end('Could not complete the request.');
  }
});
const port = Number(process.env.PORT || 4193);
server.listen(port, '127.0.0.1', () => console.log(`Shared workspace preview at http://127.0.0.1:${port}`));
