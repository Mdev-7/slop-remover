/**
 * Development / preview server.
 *
 * Runs Vite in middleware mode and exposes the SAME API contract the Electron
 * preload bridge exposes, so the renderer runs unchanged in a browser.
 * For safety, the browser API only touches files inside this repository
 * (demo files live in ./demo-files, "trashed" files go to ./.demo-trash).
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer as createViteServer } from 'vite';

const require = createRequire(import.meta.url);
const backend = require('../shared/backend.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEMO_DIR = path.join(REPO_ROOT, 'demo-files');
const TRASH_DIR = path.join(REPO_ROOT, '.demo-trash');
const PORT = Number(process.env.PORT) || 5173;

let lastBatch = null; // for undo: { dir, entries: [{from, to}] }

function withinRepo(p) {
  const abs = path.resolve(p);
  return abs === REPO_ROOT || abs.startsWith(REPO_ROOT + path.sep);
}

function assertAllowed(p) {
  if (!withinRepo(p)) {
    const err = new Error('Browser preview can only access files inside the repository folder.');
    err.status = 403;
    throw err;
  }
  return path.resolve(p);
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString('utf8');
  return body ? JSON.parse(body) : {};
}

function send(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

async function handleApi(req, res, url) {
  const { pathname } = url;
  try {
    if (pathname === '/api/platform') {
      return send(res, 200, { platform: 'web', version: 'dev', canUndo: true, isDev: true });
    }

    if (pathname === '/api/default-folders') {
      let exists = true;
      try { await fs.access(DEMO_DIR); } catch { exists = false; }
      return send(res, 200, exists ? [{ label: 'Demo files', path: DEMO_DIR }] : []);
    }

    if (pathname === '/api/validate-folder') {
      const p = assertAllowed(url.searchParams.get('path') || '');
      const st = await fs.stat(p).catch(() => null);
      if (!st || !st.isDirectory()) return send(res, 400, { error: 'Not a folder' });
      return send(res, 200, { path: p });
    }

    if (pathname === '/api/scan' && req.method === 'POST') {
      const { roots, recursive } = await readJson(req);
      const safeRoots = (roots || []).map(assertAllowed);
      const result = await backend.scan(safeRoots, { recursive: recursive !== false });
      return send(res, 200, result);
    }

    if (pathname === '/api/file') {
      const p = assertAllowed(url.searchParams.get('path') || '');
      const max = Number(url.searchParams.get('max')) || backend.MAX_PREVIEW_BYTES;
      const { buffer, truncated } = await backend.readBuffer(p, max);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buffer.length,
        'X-Truncated': truncated ? '1' : '0',
        'Cache-Control': 'no-store',
      });
      return res.end(buffer);
    }

    if (pathname === '/api/trash' && req.method === 'POST') {
      const { paths } = await readJson(req);
      const batchDir = path.join(TRASH_DIR, `${Date.now()}`);
      await fs.mkdir(batchDir, { recursive: true });
      const ok = [];
      const failed = [];
      const entries = [];
      // De-dupe names inside the batch folder.
      const used = new Set();
      for (const raw of paths) {
        try {
          const p = assertAllowed(raw);
          let name = path.basename(p);
          let candidate = name;
          let i = 1;
          while (used.has(candidate)) { i += 1; candidate = `${i}-${name}`; }
          used.add(candidate);
          const dest = path.join(batchDir, candidate);
          await fs.rename(p, dest);
          entries.push({ from: p, to: dest });
          ok.push(p);
        } catch (err) {
          failed.push({ path: raw, error: String(err && err.message || err) });
        }
      }
      lastBatch = { dir: batchDir, entries };
      return send(res, 200, { ok, failed, trashDir: TRASH_DIR });
    }

    if (pathname === '/api/undo' && req.method === 'POST') {
      if (!lastBatch) return send(res, 400, { error: 'Nothing to undo' });
      let restored = 0;
      const failed = [];
      for (const { from, to } of lastBatch.entries) {
        try {
          await fs.mkdir(path.dirname(from), { recursive: true });
          await fs.rename(to, from);
          restored += 1;
        } catch (err) {
          failed.push({ path: from, error: String(err && err.message || err) });
        }
      }
      lastBatch = null;
      return send(res, 200, { ok: restored, failed });
    }

    if (pathname === '/api/reveal' || pathname === '/api/open') {
      return send(res, 200, { ok: false, reason: 'Not available in browser preview' });
    }

    return send(res, 404, { error: 'Unknown API route' });
  } catch (err) {
    return send(res, err.status || 500, { error: String(err && err.message || err) });
  }
}

// The HTTP server is created first so Vite can attach its HMR websocket to it;
// the request handler forwards everything that is not /api/* to Vite.
let vite = null;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    await handleApi(req, res, url);
    return;
  }
  vite.middlewares(req, res);
});

vite = await createViteServer({
  configFile: path.join(REPO_ROOT, 'vite.config.js'),
  root: REPO_ROOT,
  server: { middlewareMode: true, ws: { server } }, // HMR websocket rides on our HTTP server
  appType: 'spa',
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Slop Remover preview → http://localhost:${PORT}  (demo files: ${DEMO_DIR})`);
});
