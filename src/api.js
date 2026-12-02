/**
 * Transport abstraction: in Electron the preload bridge exposes `window.api`;
 * in the browser preview we talk to the dev server over HTTP. Both expose the
 * exact same method shapes so the rest of the app never branches on platform.
 */

const hasElectron = typeof window !== 'undefined' && window.api && window.api.platform === 'electron';

async function jsonFetch(url, init) {
  const res = await fetch(url, init);
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text }; }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const webApi = {
  platform: 'web',
  canUndo: true,

  pickFolder: async () => null, // UI shows a path dialog in the browser preview
  pickMultipleFolders: async () => [],
  getDefaultFolders: () => jsonFetch('/api/default-folders'),
  validateFolder: (p) => jsonFetch(`/api/validate-folder?path=${encodeURIComponent(p)}`),

  scan: (roots, recursive = true) => jsonFetch('/api/scan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roots, recursive }),
  }),
  cancelScan: async () => true,
  onScanProgress: () => () => {},

  readFile: async (filePath, maxBytes) => {
    const res = await fetch(`/api/file?path=${encodeURIComponent(filePath)}${maxBytes ? `&max=${maxBytes}` : ''}`, { cache: 'no-store' });
    if (!res.ok) {
      let msg = `Could not read file (${res.status})`;
      try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
      throw new Error(msg);
    }
    return { data: await res.arrayBuffer(), truncated: res.headers.get('X-Truncated') === '1' };
  },

  // The browser preview never destroys anything: "delete" also goes to the demo trash.
  trashFiles: (paths) => jsonFetch('/api/trash', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paths }),
  }),
  deleteFiles: (paths) => webApi.trashFiles(paths),
  undoTrash: () => jsonFetch('/api/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),

  reveal: () => Promise.resolve({ ok: false }),
  open: () => Promise.resolve({ ok: false }),
};

export const api = hasElectron ? window.api : webApi;
export const isElectron = hasElectron;
