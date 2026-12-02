'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// Minimal, typed surface exposed to the renderer. The browser-preview
// (server/dev.mjs) implements the exact same contract over HTTP in src/api.js.
contextBridge.exposeInMainWorld('api', {
  platform: 'electron',
  canUndo: false,

  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  pickMultipleFolders: () => ipcRenderer.invoke('pick-multiple-folders'),
  getDefaultFolders: () => ipcRenderer.invoke('default-folders'),

  scan: (roots, recursive) => ipcRenderer.invoke('scan', roots, recursive),
  cancelScan: () => ipcRenderer.invoke('cancel-scan'),
  onScanProgress: (cb) => {
    const handler = (_event, progress) => cb(progress);
    ipcRenderer.on('scan-progress', handler);
    return () => ipcRenderer.removeListener('scan-progress', handler);
  },

  readFile: (filePath, maxBytes) => ipcRenderer.invoke('read-file', filePath, maxBytes),
  trashFiles: (paths) => ipcRenderer.invoke('trash-files', paths),
  deleteFiles: (paths) => ipcRenderer.invoke('delete-files', paths),
  undoTrash: async () => ({ ok: false }),

  reveal: (p) => ipcRenderer.invoke('reveal', p),
  open: (p) => ipcRenderer.invoke('open', p),
});
