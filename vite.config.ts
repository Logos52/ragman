import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSync, guardDataRequest, handleSyncRequest, type Sync } from './scripts/sync.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * Tiny local data server, built into the dev server.
 * Serves the private ragman-data clone at /data/* so the app never bundles real data.
 *   GET  /data/inventory.json            the live file
 *   PUT  /data/inventory.json            atomic write (tmp + rename)
 *   GET  /data/images/<path>             item images
 *   PUT  /data/images/<path>             save a pasted screenshot (raw body)
 *   GET  /data/sync                      the sync state (scripts/sync.mjs)
 *   POST /data/sync                      sync now (the retry)
 * Point RAGMAN_DATA at the clone; default is ../ragman-data beside this repo.
 */
function dataServer(): Plugin {
  const root = resolve(here, process.env.RAGMAN_DATA ?? '../ragman-data');
  const mime: Record<string, string> = {
    '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  };
  return {
    name: 'ragman-data-server',
    async configureServer(server) {
      // A dev-server restart (r key, config edit) runs this again with a fresh config module. Stop the
      // previous instance and wait for its running sync, so two never run git in the same repo at once.
      const g = globalThis as { __ragmanSync?: Sync };
      if (g.__ragmanSync) { g.__ragmanSync.stop(); await g.__ragmanSync.idle(); }
      const sync = createSync({ dir: root });
      g.__ragmanSync = sync;
      await sync.start(); // commit, pull and push once before the first request
      server.middlewares.use('/data', (req, res, next) => {
        let url: string;
        try { url = decodeURIComponent((req.url ?? '/').split('?')[0]); }
        catch { res.statusCode = 400; res.end('bad request'); return; } // malformed percent-escape
        const rel = normalize(url).replace(/^[/\\]+/, '');
        const lc = rel.toLowerCase(); // Windows paths ignore case, so the guard must too
        if (lc.includes('..') || lc.includes('prices')) { res.statusCode = 403; res.end('forbidden'); return; }
        if (rel === 'sync') { handleSyncRequest(sync, req, res); return; }
        const file = join(root, rel);
        const ok = rel === 'inventory.json' || rel.startsWith('images/') || rel.startsWith('images\\');
        if (!ok) { res.statusCode = 404; res.end('not found'); return; }
        if (guardDataRequest(sync, rel, req, res)) return;
        if (req.method === 'GET' || req.method === 'HEAD') {
          if (!existsSync(file) || statSync(file).isDirectory()) { res.statusCode = 404; res.end('not found'); return; }
          res.setHeader('Content-Type', mime[extname(file).toLowerCase()] ?? 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-cache');
          if (req.method === 'HEAD') { res.end(); return; }
          createReadStream(file).pipe(res);
          return;
        }
        if (req.method === 'PUT') {
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', () => {
            try {
              mkdirSync(dirname(file), { recursive: true });
              const tmp = file + '.tmp';
              writeFileSync(tmp, Buffer.concat(chunks));
              renameSync(tmp, file);
              sync.notifySaved();
              if (rel === 'inventory.json') {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json; charset=utf-8');
                res.end(JSON.stringify(sync.state()));
              } else { res.statusCode = 204; res.end(); }
            } catch (e) { res.statusCode = 500; res.end(String(e)); }
          });
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  // Vitest starts a Vite server too: keep the data server (and its sync) out of test runs.
  plugins: [react(), ...(process.env.VITEST ? [] : [dataServer()])],
  resolve: { alias: { '@': resolve(here, 'src') } },
  server: { port: 5173, strictPort: false },
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'jsdom', globals: true, include: ['src/**/*.test.{ts,tsx}', 'scripts/*.test.mjs'] },
} as any);
