import { useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { api } from '../api.js';
import { loadModel, disposeObject } from './loadModel.js';
import { setupStudio, frameBox } from './studio.js';

const SIZE = 384; // px, rendered offscreen then flattened to a JPEG data URL

/* ------------------------------ external store ----------------------------- */

/** path -> { status: 'queued'|'loading'|'ok'|'error'|'skip', url?, info?, error?, visible? } */
const entries = new Map();
const listeners = new Set();

function set(path, patch) {
  entries.set(path, { ...(entries.get(path) || {}), ...patch });
  for (const l of listeners) l();
}

export function getThumb(path) { return entries.get(path); }

export function subscribe(cb) { listeners.add(cb); return () => listeners.delete(cb); }

export function useThumb(item) {
  return useSyncExternalStore(subscribe, () => entries.get(item.path));
}

/** Same store, keyed by path (used by the inspector). */
export function useThumbPath(path) {
  return useSyncExternalStore(subscribe, () => (path ? entries.get(path) : undefined));
}

/** Forget everything (called when a new scan replaces the list). */
export function resetThumbs() {
  for (const e of entries.values()) if (e.url) e.url = null;
  entries.clear();
  queue.length = 0;
  for (const l of listeners) l();
}

export function dropThumb(path) {
  const e = entries.get(path);
  if (e && (e.status === 'queued')) {
    const i = queue.findIndex((j) => j.path === path);
    if (i !== -1) queue.splice(i, 1);
  }
  entries.delete(path);
  for (const l of listeners) l();
}

/* ---------------------------------- queue --------------------------------- */

const queue = []; // { path, item, visible, seq }
let seq = 0;
let pumping = false;

export const MAX_PREVIEW_BYTES = 256 * 1024 * 1024;
/** G-code is parsed line-by-line on the main thread, so cap it lower. */
const MAX_GCODE_BYTES = 64 * 1024 * 1024;

export function requestThumb(item, visible = false) {
  const existing = entries.get(item.path);
  if (existing && existing.status !== 'queued') {
    if (existing.status === 'queued') existing.visible = existing.visible || visible;
    return;
  }
  if (existing && existing.status === 'queued') { existing.visible = existing.visible || visible; return; }
  if (!item.previewable) { set(item.path, { status: 'skip', reason: 'unsupported' }); return; }
  const limit = item.kind === 'toolpath' ? MAX_GCODE_BYTES : MAX_PREVIEW_BYTES;
  if (item.size > limit) { set(item.path, { status: 'skip', reason: 'too-large' }); return; }
  set(item.path, { status: 'queued', visible });
  queue.push({ path: item.path, item, visible, seq: seq++ });
  pump();
}

export function setVisible(path, visible) {
  const e = entries.get(path);
  if (!e || e.status !== 'queued') return;
  e.visible = visible;
  const job = queue.find((j) => j.path === path);
  if (job) job.visible = visible;
}

function nextJob() {
  if (!queue.length) return null;
  // visible items first, then FIFO
  let best = 0;
  for (let i = 1; i < queue.length; i++) {
    if (queue[i].visible && !queue[best].visible) best = i;
  }
  return queue.splice(best, 1)[0];
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const job = nextJob();
      if (!job) break;
      if (!entries.get(job.path) || entries.get(job.path).status !== 'queued') continue;
      set(job.path, { status: 'loading' });
      try {
        const { data } = await api.readFile(job.path);
        const { url, info } = await renderThumbnail(job.item, data);
        set(job.path, { status: 'ok', url, info });
      } catch (err) {
        set(job.path, { status: 'error', error: String(err && err.message || err) });
      }
      // let the UI breathe between renders
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    pumping = false;
  }
}

/* -------------------------------- renderer -------------------------------- */

let renderer = null;
let scene = null;
let camera = null;
let flatten = null;

function ensureRenderer() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(1);
  renderer.setSize(SIZE, SIZE, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  setupStudio(renderer, scene);
  flatten = document.createElement('canvas');
  flatten.width = SIZE; flatten.height = SIZE;
}

function themeBackground() {
  const dark = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  return dark ? '#24262b' : '#e7ebf1';
}

let current = null;

export async function renderThumbnail(item, arrayBuffer) {
  ensureRenderer();
  if (current) { scene.remove(current); disposeObject(current); current = null; }
  const obj = await loadModel(item, arrayBuffer);
  current = obj;
  scene.add(obj);
  const box = new THREE.Box3().setFromObject(obj);
  const isLines = item.kind === 'toolpath';
  frameBox(camera, box, {
    dir: isLines ? [0.9, 1.15, 1.0] : [1, 0.78, 1.2],
    fill: isLines ? 1.12 : 1.18,
    aspect: 1,
  });
  renderer.render(scene, camera);
  scene.remove(obj);
  disposeObject(obj);
  current = null;

  const ctx = flatten.getContext('2d');
  ctx.fillStyle = themeBackground();
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(renderer.domElement, 0, 0, SIZE, SIZE);
  const url = flatten.toDataURL('image/jpeg', 0.86);
  return { url, info: obj.userData };
}
