'use strict';
const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const backend = require('../shared/backend.cjs');

let mainWindow = null;
let activeScan = null; // { id, signal }

const isDev = !!process.env.ELECTRON_START_URL;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 940,
    minHeight: 600,
    title: 'Slop Remover',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c1e' : '#f2f3f5',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());

  if (isDev) {
    mainWindow.loadURL(process.env.ELECTRON_START_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Open any external links in the browser, never inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

function buildMenu() {
  const template = [
    {
      label: 'Slop Remover',
      submenu: [
        { role: 'about', label: 'About Slop Remover' },
        { type: 'separator' },
        { role: 'hide', label: 'Hide Slop Remover' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: 'Quit Slop Remover' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/* ------------------------------ IPC handlers ----------------------------- */

ipcMain.handle('platform', () => ({
  platform: 'electron',
  version: app.getVersion(),
  canUndo: false,
  isDev,
}));

ipcMain.handle('pick-folder', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a folder to scan',
    buttonLabel: 'Scan this folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (canceled || !filePaths.length) return null;
  return filePaths[0];
});

ipcMain.handle('pick-multiple-folders', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose folders to scan',
    buttonLabel: 'Scan these folders',
    properties: ['openDirectory', 'createDirectory', 'multiSelections'],
  });
  return canceled ? [] : filePaths;
});

ipcMain.handle('default-folders', () => {
  const out = [];
  const add = (label, key) => {
    try {
      const p = app.getPath(key);
      if (p) out.push({ label, path: p });
    } catch { /* not available on this platform */ }
  };
  add('Downloads', 'downloads');
  add('Desktop', 'desktop');
  add('Documents', 'documents');
  add('Home', 'home');
  return out;
});

ipcMain.handle('scan', async (event, roots, recursive) => {
  if (activeScan) activeScan.signal.cancelled = true;
  const signal = { cancelled: false };
  activeScan = { id: Date.now(), signal };
  const send = (p) => {
    if (!event.sender.isDestroyed()) event.sender.send('scan-progress', p);
  };
  try {
    const result = await backend.scan(roots || [], { recursive: recursive !== false, onProgress: send, signal });
    return result;
  } finally {
    if (activeScan && activeScan.signal === signal) activeScan = null;
  }
});

ipcMain.handle('cancel-scan', () => {
  if (activeScan) activeScan.signal.cancelled = true;
  return true;
});

ipcMain.handle('read-file', async (_e, filePath, maxBytes) => {
  const { buffer, truncated } = await backend.readBuffer(filePath, maxBytes || backend.MAX_PREVIEW_BYTES);
  // Return a plain ArrayBuffer (structured-cloneable across IPC).
  const copy = new ArrayBuffer(buffer.length);
  new Uint8Array(copy).set(buffer);
  return { data: copy, truncated };
});

ipcMain.handle('trash-files', async (_e, paths) => {
  const ok = [];
  const failed = [];
  for (const p of paths) {
    try {
      await shell.trashItem(p);
      ok.push(p);
    } catch (err) {
      failed.push({ path: p, error: String(err && err.message || err) });
    }
  }
  return { ok, failed };
});

ipcMain.handle('delete-files', async (_e, paths) => {
  const ok = [];
  const failed = [];
  for (const p of paths) {
    try {
      await fs.rm(p, { force: false });
      ok.push(p);
    } catch (err) {
      failed.push({ path: p, error: String(err && err.message || err) });
    }
  }
  return { ok, failed };
});

ipcMain.handle('reveal', (_e, p) => { shell.showItemInFolder(p); return true; });
ipcMain.handle('open', async (_e, p) => { const r = await shell.openPath(p); return r || null; });

/* --------------------------------- lifecycle ------------------------------ */

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else mainWindow && mainWindow.focus();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
