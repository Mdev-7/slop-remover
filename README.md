# Slop Remover

A native-feeling Mac app for cleaning up the pile of 3D-printer files that accumulates in your Downloads folder.

It scans your folders for **STL, 3MF, OBJ, PLY, AMF, G-code, STEP** and other 3D-printer files, renders a **3D preview of every one**, and then lets you **mark the keepers and send everything else to the Trash** in a single step.

| Grid with previews, keep / trash marks | Interactive 3D review |
| --- | --- |
| ![Grid](docs/screenshot-grid.png) | ![Review](docs/screenshot-review.png) |

## How it works

1. **Scan** — pick folders (Downloads, Desktop, Documents, Home are one click away; any other folder via the picker). The scan is recursive, skips hidden/system folders and reports progress; cancel any time.
2. **Preview** — every file gets a thumbnail rendered with three.js: meshes for STL/3MF/OBJ/PLY/AMF (file colours preserved), height-coloured toolpaths for G-code. Thumbnails are generated lazily for the visible cards, so even thousands of files stay responsive. Double-click (or press `Space`) for a full-size interactive 3D view with a millimetre grid.
3. **Keep & trash** — mark keepers with `K` (or the shield button), optionally mark junk with `X`, then hit **Trash all except kept**. A confirmation sheet lists exactly what will go. Files are moved to the macOS Trash — nothing is destroyed unless you explicitly tick *Delete permanently*.

## Supported files

| Type | Extensions | Preview |
| --- | --- | --- |
| STL | `.stl` (binary & ASCII) | 3D mesh |
| 3MF | `.3mf` (incl. Bambu / PrusaSlicer / Cura projects) | 3D mesh, colours from file |
| OBJ | `.obj` | 3D mesh |
| PLY | `.ply` | 3D mesh, vertex colours |
| AMF | `.amf` | 3D mesh |
| G-code | `.gcode`, `.gco`, `.g` | Toolpath, coloured by height, layer count & filament use |
| Other | `.step`, `.stp`, `.iges`, `.igs`, `.bgcode`, `.scad`, `.ustar`, `.curaproject`, `.3ds`, `.fbx`, `.dae`, `.wrl` | Listed with type badge, no 3D preview |

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| `⌘A` | Select all visible |
| Click / `⇧`Click / `⌘`Click | Select / range-select / toggle |
| `←` `→` | Move selection |
| `Space` | Open the 3D review of the selection |
| `K` | Toggle **Keep** on the selection |
| `X` / `Delete` | Toggle **Trash** mark on the selection |
| `/` | Focus search |
| `?` | Show shortcuts |
| In review: `←` `→` `K` `X` `Esc` | Navigate, keep, trash, close |

## Run it on your Mac

Requires [Node.js](https://nodejs.org) 20 or newer (22 recommended).

```bash
npm install
npm start          # builds the renderer and launches the Electron app
```

For development with hot reload:

```bash
npm run app:dev    # Vite dev server + Electron pointed at it
```

### Build a distributable `.app` / `.dmg`

```bash
npm run dist:mac   # → release/Slop Remover-1.0.0-arm64.dmg (+ x64, zip variants)
```

The app is **not code-signed** (no Apple developer certificate involved), so macOS Gatekeeper will warn the first time. Right-click the app → **Open**, or strip the quarantine flag:

```bash
xattr -dr com.apple.quarantine "/Applications/Slop Remover.app"
```

## Browser preview mode

The same UI runs in a browser against a small Node server. This is useful for trying the app or working on the UI without Electron. For safety the browser mode can only touch files **inside this repository**:

```bash
npm run demo:files   # generate ./demo-files with sample STL/3MF/OBJ/PLY/AMF/G-code/STEP files
npm run dev          # → http://localhost:5173
```

"Trashing" in this mode moves files to `./.demo-trash` and the toast offers an **Undo**.

## Safety & privacy

* Everything runs locally. The app makes no network requests.
* Deletion means **moving to the Trash** (`shell.trashItem`, so Finder's *Put Back* works). Permanent deletion is an explicit opt-in in the confirmation sheet and is never offered in browser mode.
* The Electron renderer is sandboxed with context isolation; all file access goes through a small, explicit IPC bridge (see `electron/preload.cjs`).
* Files larger than 256 MB are listed but not previewed (parsing would freeze the UI).

## Project layout

```
electron/main.cjs      Electron main process: window, native dialogs, IPC, Trash
electron/preload.cjs   contextBridge API exposed to the renderer
shared/backend.cjs     Node-only: file classification, recursive scanner, file reader
server/dev.mjs         Vite dev server + the same API over HTTP for browser mode
src/App.jsx            Main UI (grid, selection, keep/trash marks, bulk actions)
src/components/        Card, Inspector, ReviewOverlay, dialogs, icons
src/three/             loadModel (STL/3MF/OBJ/PLY/AMF/G-code → three.js), thumbnail
                       renderer + lazy queue, interactive viewer
scripts/               demo-file generator, dev launcher, loader smoke test
```

## Tests

```bash
npm test   # runs every demo file through the preview pipeline (Node + jsdom)
```

## License

MIT
