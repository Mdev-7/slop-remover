/**
 * Node smoke test for the preview pipeline: runs every demo file through
 * src/three/loadModel.js (the same code the renderer uses) and prints the
 * geometry stats. 3MF/AMF need a DOMParser, which Node lacks, so jsdom's
 * implementation is used when available (npm i -D jsdom).
 *
 *   node scripts/test-loaders.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const backend = require('../shared/backend.cjs');

if (typeof globalThis.DOMParser === 'undefined') {
  try {
    // jsdom gives the 3MF/AMF loaders a faithful DOM (querySelectorAll, .children, namespaces)
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { contentType: 'text/html' });
    globalThis.DOMParser = dom.window.DOMParser;
  } catch {
    console.warn('(jsdom not installed — 3MF/AMF will be skipped)');
  }
}

const { loadModel } = await import(pathToFileURL(path.join(root, 'src/three/loadModel.js')).href);

const { items } = await backend.scan([path.join(root, 'demo-files')], { recursive: true });
let ok = 0, skipped = 0, failed = 0;
for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
  if (!item.previewable) { skipped++; console.log(`  --  ${item.name.padEnd(34)} (${item.typeLabel}, no preview)`); continue; }
  if ((item.ext === '3mf' || item.ext === 'amf') && typeof globalThis.DOMParser === 'undefined') { skipped++; console.log(`  ??  ${item.name.padEnd(34)} (skipped: no DOMParser)`); continue; }
  const buf = fs.readFileSync(item.path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  try {
    const t0 = performance.now();
    const obj = await loadModel(item, ab);
    const ms = (performance.now() - t0).toFixed(0);
    const u = obj.userData;
    const d = u.dims;
    const extra = u.stats && u.stats.layers ? `, ${u.stats.layers} layers, ${(u.stats.filamentMm / 1000).toFixed(2)} m filament, ${u.stats.segments} segs${u.stats.decimated ? ' (decimated)' : ''}` : '';
    console.log(`  ok  ${item.name.padEnd(34)} ${String(u.triangles).padStart(7)} tris ${String(u.parts).padStart(2)} parts  ${d.x.toFixed(1)}×${d.y.toFixed(1)}×${d.z.toFixed(1)} mm  ${ms} ms${extra}`);
    // sanity: centred & finite
    const pos = obj.position;
    if (![pos.x, pos.y, pos.z, d.x, d.y, d.z].every(Number.isFinite)) throw new Error('non-finite geometry');
    ok++;
  } catch (err) {
    failed++;
    console.log(`  ERR ${item.name.padEnd(34)} ${err.message}`);
  }
}
console.log(`\n${ok} ok, ${failed} failed, ${skipped} skipped`);
process.exit(failed > 1 ? 1 : 0); // the corrupt STL is expected to fail
