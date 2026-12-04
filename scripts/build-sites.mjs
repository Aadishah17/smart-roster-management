import { build } from 'vite';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Sites accepts a single Worker module. Embed the compiled client so its routes and
// the D1 API share one origin without depending on a separate asset host.
const client = path.resolve('output/sites-client');
await build({ mode: 'central', build: { outDir: client, emptyOutDir: true } });
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const assets = Object.create(null);
for (const filename of await readdir(client, { recursive: true })) {
  if (filename.split(path.sep)[0] === 'demo') continue;
  const type = types[path.extname(filename)];
  if (type) assets[`/${filename.split(path.sep).join('/')}`] = [type, (await readFile(path.join(client, filename))).toString('base64')];
}
await build({
  configFile: false,
  publicDir: false,
  mode: 'central',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: path.resolve('server/sites-entry.ts'), formats: ['es'], fileName: () => 'server/index.js' },
  },
  plugins: [{
    name: 'embedded-roster-assets',
    resolveId(id) { return id === 'virtual:shiftline-assets' ? '\0shiftline-assets' : undefined; },
    load(id) { return id === '\0shiftline-assets' ? `export default ${JSON.stringify(assets)}` : undefined; },
  }],
});
