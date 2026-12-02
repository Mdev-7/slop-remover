'use strict';
/**
 * Shared backend for Slop Remover — pure Node, no Electron dependencies.
 * Used by electron/main.cjs (via IPC) and server/dev.mjs (via HTTP) so the
 * browser preview and the real Mac app behave identically.
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

/**
 * Every file extension we consider a "3D printer file".
 *  - preview:  the renderer can draw a 3D preview of it
 *  - kind:     coarse grouping used for filters
 */
const FILE_TYPES = {
  // Mesh / model files — full 3D preview
  stl: { label: 'STL', kind: 'mesh', preview: true, zUp: true, color: '#6ea8dc' },
  '3mf': { label: '3MF', kind: 'mesh', preview: true, zUp: true, color: '#8e7cc3' },
  obj: { label: 'OBJ', kind: 'mesh', preview: true, zUp: false, color: '#6fbf73' },
  ply: { label: 'PLY', kind: 'mesh', preview: true, zUp: true, color: '#e0a458' },
  amf: { label: 'AMF', kind: 'mesh', preview: true, zUp: true, color: '#d98cb3' },
  // Toolpaths — drawn as line preview
  gcode: { label: 'G-code', kind: 'toolpath', preview: true, color: '#4f8ef7' },
  gco: { label: 'G-code', kind: 'toolpath', preview: true, color: '#4f8ef7' },
  g: { label: 'G-code', kind: 'toolpath', preview: true, color: '#4f8ef7' },
  bgcode: { label: 'Binary G-code', kind: 'toolpath', preview: false, color: '#4f8ef7' },
  // CAD / other — listed but no 3D preview
  step: { label: 'STEP', kind: 'cad', preview: false, color: '#9aa5b1' },
  stp: { label: 'STEP', kind: 'cad', preview: false, color: '#9aa5b1' },
  iges: { label: 'IGES', kind: 'cad', preview: false, color: '#9aa5b1' },
  igs: { label: 'IGES', kind: 'cad', preview: false, color: '#9aa5b1' },
  '3ds': { label: '3DS', kind: 'cad', preview: false, color: '#9aa5b1' },
  fbx: { label: 'FBX', kind: 'cad', preview: false, color: '#9aa5b1' },
  dae: { label: 'DAE', kind: 'cad', preview: false, color: '#9aa5b1' },
  wrl: { label: 'VRML', kind: 'cad', preview: false, color: '#9aa5b1' },
  wrz: { label: 'VRML', kind: 'cad', preview: false, color: '#9aa5b1' },
  scad: { label: 'OpenSCAD', kind: 'source', preview: false, color: '#b5915a' },
  ustar: { label: 'Bambu project', kind: 'project', preview: false, color: '#9aa5b1' },
  curaproject: { label: 'Cura project', kind: 'project', preview: false, color: '#9aa5b1' },
};

const PREVIEWABLE = new Set(Object.entries(FILE_TYPES).filter(([, t]) => t.preview).map(([k]) => k));

/** Directory names never descended into while scanning. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.Trash', '$RECYCLE.BIN', 'System Volume Information',
  'Library', '.npm', '.cache', '.local', '.venv', 'venv', '__pycache__',
  'Applications', 'Music', 'Movies',
]);

/** Directory names (suffix match) never descended into either. */
const SKIP_SUFFIXES = ['.photoslibrary', '.microsoft', '.bundle', '.kext'];

function extOf(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith('.gcode')) return 'gcode';
  const i = lower.lastIndexOf('.');
  return i === -1 ? '' : lower.slice(i + 1);
}

/** @returns {{type: string, info: object} | null} for a file name, or null if it is not a 3D-printer file. */
function classify(name) {
  const ext = extOf(name);
  const info = FILE_TYPES[ext];
  if (!info) return null;
  return { type: ext, info };
}

function formatBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/**
 * Recursively scan directories for 3D-printer files.
 * @param {string[]} roots
 * @param {{recursive?: boolean, onProgress?: (p: object) => void, signal?: {cancelled: boolean}}} opts
 * @returns {Promise<{items: object[], errors: object[], dirsScanned: number}>}
 */
async function scan(roots, opts = {}) {
  const { recursive = true, onProgress, signal } = opts;
  const items = [];
  const errors = [];
  const seen = new Set();
  let dirsScanned = 0;
  let lastProgress = 0;

  const stack = [];
  for (const r of roots) {
    let abs;
    try { abs = path.resolve(r); } catch { continue; }
    let st;
    try { st = await fsp.stat(abs); } catch (e) { errors.push({ path: abs, error: e.message }); continue; }
    if (st.isDirectory()) stack.push(abs);
    else if (st.isFile()) {
      const c = classify(path.basename(abs));
      if (c) items.push(makeItem(abs, st, c));
    }
  }

  while (stack.length) {
    if (signal && signal.cancelled) break;
    const dir = stack.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      errors.push({ path: dir, error: e.message });
      continue;
    }
    dirsScanned++;
    for (const ent of entries) {
      if (signal && signal.cancelled) break;
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (recursive && !SKIP_DIRS.has(ent.name) && !SKIP_SUFFIXES.some((sfx) => ent.name.toLowerCase().endsWith(sfx))) stack.push(full);
      } else if (ent.isFile()) {
        const c = classify(ent.name);
        if (!c) continue;
        try {
          const st = await fsp.stat(full);
          items.push(makeItem(full, st, c));
        } catch (e) {
          errors.push({ path: full, error: e.message });
        }
      }
      // symlinks are intentionally not followed (avoids cycles)
    }
    const now = Date.now();
    if (onProgress && now - lastProgress > 80) {
      lastProgress = now;
      onProgress({ dirsScanned, filesFound: items.length, current: dir });
    }
  }

  if (onProgress) onProgress({ dirsScanned, filesFound: items.length, current: null, done: true });
  return { items, errors, dirsScanned };
}

function makeItem(full, st, c) {
  return {
    path: full,
    name: path.basename(full),
    dir: path.dirname(full),
    ext: c.type,
    typeLabel: c.info.label,
    kind: c.info.kind,
    previewable: c.info.preview,
    zUp: !!c.info.zUp,
    color: c.info.color,
    size: st.size,
    mtime: st.mtimeMs,
  };
}

/**
 * Read up to `maxBytes` of a file.
 * @returns {Promise<{buffer: Buffer, truncated: boolean}>}
 */
async function readBuffer(filePath, maxBytes = Infinity) {
  const handle = await fsp.open(filePath, 'r');
  try {
    const st = await handle.stat();
    const limit = Math.min(st.size, maxBytes);
    const buffer = Buffer.alloc(limit);
    let offset = 0;
    while (offset < limit) {
      const { bytesRead } = await handle.read(buffer, offset, limit - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return { buffer: offset === buffer.length ? buffer : buffer.subarray(0, offset), truncated: st.size > limit };
  } finally {
    await handle.close();
  }
}

/** Files bigger than this are not previewed (parsing would freeze the UI). */
const MAX_PREVIEW_BYTES = 256 * 1024 * 1024;

module.exports = {
  FILE_TYPES, PREVIEWABLE, SKIP_DIRS, SKIP_SUFFIXES, classify, extOf, scan, readBuffer, formatBytes, MAX_PREVIEW_BYTES,
};
