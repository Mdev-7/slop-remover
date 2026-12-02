#!/usr/bin/env node
/**
 * Development launcher for the Electron app with hot reload:
 * starts the Vite dev server (server/dev.mjs), waits for it, then runs
 * Electron pointed at it. Ctrl+C stops both.
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 5173;
const URL = `http://localhost:${PORT}`;

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function waitForPort(port, timeoutMs = 60000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const sock = net.connect(port, '127.0.0.1');
      sock.once('connect', () => { sock.end(); resolve(); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() - start > timeoutMs) reject(new Error(`Dev server did not start on port ${port}`));
        else setTimeout(tryOnce, 300);
      });
    };
    tryOnce();
  });
}

const server = spawn(process.execPath, [path.join(ROOT, 'server', 'dev.mjs')], {
  cwd: ROOT,
  stdio: 'inherit',
  env: { ...process.env, PORT: String(PORT) },
});

let electron = null;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (electron && !electron.killed) electron.kill();
  if (!server.killed) server.kill();
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
server.on('exit', (code) => { if (!shuttingDown) shutdown(code || 0); });

try {
  await waitForPort(PORT);
  electron = spawn(npx, ['electron', '.'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_START_URL: URL },
  });
  electron.on('exit', (code) => shutdown(code || 0));
} catch (err) {
  console.error(err.message);
  shutdown(1);
}
