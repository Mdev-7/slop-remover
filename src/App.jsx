import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { api, isElectron } from './api.js';
import Card from './components/Card.jsx';
import Inspector from './components/Inspector.jsx';
import ReviewOverlay from './components/ReviewOverlay.jsx';
import { ConfirmDialog, FolderDialog, Toast, ShortcutsDialog } from './components/Dialogs.jsx';
import Icon, { Spinner } from './components/Icons.jsx';
import { resetThumbs, dropThumb } from './three/thumbs.js';
import { formatBytes } from './utils.js';

const THUMB_SIZES = { small: 150, medium: 212, large: 300 };
const SORTS = [
  ['mtime', 'Newest first'],
  ['name', 'Name'],
  ['size', 'Largest first'],
  ['path', 'Folder'],
];

export default function App() {
  const [defaultFolders, setDefaultFolders] = useState([]);
  const [extraFolders, setExtraFolders] = useState([]);
  const [roots, setRoots] = useState(() => new Set());

  const [items, setItems] = useState([]);
  const [scan, setScan] = useState({ active: false, dirs: 0, found: 0, current: '' });
  const [scanErrors, setScanErrors] = useState([]);
  const [hasScanned, setHasScanned] = useState(false);

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [sort, setSort] = useState('mtime');
  const [hideKept, setHideKept] = useState(false);
  const [thumbSize, setThumbSize] = useState('medium');

  const [selection, setSelection] = useState(() => new Set());
  const [keep, setKeep] = useState(() => new Set());
  const [marked, setMarked] = useState(() => new Set());
  const [focusPath, setFocusPath] = useState(null);
  const [reviewStart, setReviewStart] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [folderDialog, setFolderDialog] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [toast, setToast] = useState(null);

  const lastRootsRef = useRef([]);
  const bootstrappedRef = useRef(false);

  /* ------------------------------- bootstrap ------------------------------ */

  useEffect(() => {
    if (bootstrappedRef.current) return undefined;
    bootstrappedRef.current = true;
    (async () => {
      try {
        const folders = await api.getDefaultFolders();
        setDefaultFolders(folders);
        const preselect = folders.filter((f) => f.label !== 'Home');
        const pick = (preselect.length ? preselect : folders).map((f) => f.path);
        if (pick.length) {
          setRoots(new Set(pick));
          runScan(pick);
        }
      } catch (err) {
        setToast({ kind: 'error', message: `Could not list default folders: ${err.message}` });
      }
    })();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* --------------------------------- scan --------------------------------- */

  const runScan = useCallback(async (rootList) => {
    if (!rootList || !rootList.length) return;
    lastRootsRef.current = rootList;
    setScan({ active: true, dirs: 0, found: 0, current: '' });
    setScanErrors([]);
    let unsub = null;
    try { unsub = api.onScanProgress((p) => setScan((s) => ({ ...s, active: true, dirs: p.dirsScanned ?? s.dirs, found: p.filesFound ?? s.found, current: p.current || '' }))); } catch { /* no progress support */ }
    try {
      const result = await api.scan(rootList, true);
      const byPath = new Map();
      for (const it of result.items || []) byPath.set(it.path, it);
      resetThumbs();
      setItems([...byPath.values()]);
      setKeep((prev) => new Set([...prev].filter((p) => byPath.has(p))));
      setMarked((prev) => new Set([...prev].filter((p) => byPath.has(p))));
      setSelection(new Set());
      setFocusPath(null);
      setScanErrors(result.errors || []);
      setScan({ active: false, dirs: result.dirsScanned || 0, found: byPath.size, current: '' });
      setHasScanned(true);
    } catch (err) {
      setScan({ active: false, dirs: 0, found: 0, current: '' });
      setToast({ kind: 'error', message: `Scan failed: ${err.message}` });
    } finally {
      if (unsub) unsub();
    }
  }, []);

  const cancelScan = () => api.cancelScan();

  /* ------------------------------- filtering ------------------------------ */

  const typeCounts = useMemo(() => {
    const m = new Map();
    for (const it of items) m.set(it.typeLabel, (m.get(it.typeLabel) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let arr = items;
    if (typeFilter !== 'all') arr = arr.filter((i) => i.typeLabel === typeFilter);
    if (hideKept) arr = arr.filter((i) => !keep.has(i.path));
    if (q) arr = arr.filter((i) => i.name.toLowerCase().includes(q) || i.dir.toLowerCase().includes(q));
    const sorted = [...arr];
    switch (sort) {
      case 'name': sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); break;
      case 'size': sorted.sort((a, b) => b.size - a.size); break;
      case 'path': sorted.sort((a, b) => `${a.dir}/${a.name}`.localeCompare(`${b.dir}/${b.name}`, undefined, { numeric: true })); break;
      default: sorted.sort((a, b) => b.mtime - a.mtime);
    }
    return sorted;
  }, [items, query, typeFilter, hideKept, keep, sort]);

  /* ------------------------------- selection ------------------------------ */

  const onCardClick = useCallback((item, e) => {
    if (e.shiftKey && focusPath) {
      const a = visible.findIndex((v) => v.path === focusPath);
      const b = visible.findIndex((v) => v.path === item.path);
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        setSelection(new Set(visible.slice(lo, hi + 1).map((v) => v.path)));
        return;
      }
    }
    setFocusPath(item.path);
    if (e.metaKey || e.ctrlKey) {
      setSelection((prev) => { const n = new Set(prev); if (n.has(item.path)) n.delete(item.path); else n.add(item.path); return n; });
      return;
    }
    setSelection(new Set([item.path]));
  }, [focusPath, visible]);

  const selectAll = () => setSelection(new Set(visible.map((v) => v.path)));
  const selectNone = () => setSelection(new Set());
  const invertSelection = () => setSelection((prev) => new Set(visible.filter((v) => !prev.has(v.path)).map((v) => v.path)));

  const moveSelection = (delta) => {
    if (!visible.length) return;
    const cur = focusPath ? visible.findIndex((v) => v.path === focusPath) : -1;
    const next = cur === -1 ? (delta > 0 ? 0 : visible.length - 1) : Math.min(visible.length - 1, Math.max(0, cur + delta));
    setSelection(new Set([visible[next].path]));
    setFocusPath(visible[next].path);
    const el = document.querySelector(`.card[data-path="${CSS.escape(visible[next].path)}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  };

  /* ---------------------------- keep / trash marks -------------------------- */

  const toggleKeep = useCallback((item) => {
    setKeep((prev) => {
      const n = new Set(prev);
      if (n.has(item.path)) n.delete(item.path); else n.add(item.path);
      return n;
    });
    setMarked((prev) => { if (!prev.has(item.path)) return prev; const n = new Set(prev); n.delete(item.path); return n; });
  }, []);

  const toggleMark = useCallback((item) => {
    setMarked((prev) => {
      const n = new Set(prev);
      if (n.has(item.path)) n.delete(item.path); else n.add(item.path);
      return n;
    });
    setKeep((prev) => { if (!prev.has(item.path)) return prev; const n = new Set(prev); n.delete(item.path); return n; });
  }, []);

  const applyToSelection = (mode) => {
    const sel = [...selection];
    if (!sel.length) return;
    setKeep((prev) => { const n = new Set(prev); for (const p of sel) { if (mode === 'keep') n.add(p); else n.delete(p); } return n; });
    setMarked((prev) => { const n = new Set(prev); for (const p of sel) { if (mode === 'trash') n.add(p); else n.delete(p); } return n; });
  };

  const toggleKeepSelection = () => {
    const sel = [...selection];
    if (!sel.length) return;
    const allKept = sel.every((p) => keep.has(p));
    applyToSelection(allKept ? 'none' : 'keep');
  };
  const toggleMarkSelection = () => {
    const sel = [...selection];
    if (!sel.length) return;
    const allMarked = sel.every((p) => marked.has(p));
    applyToSelection(allMarked ? 'none' : 'trash');
  };

  /* --------------------------------- trash -------------------------------- */

  const doTrash = async (list, permanent) => {
    setConfirm(null);
    const paths = list.map((i) => i.path);
    try {
      const res = permanent ? await api.deleteFiles(paths) : await api.trashFiles(paths);
      const okSet = new Set(res.ok || []);
      setItems((prev) => prev.filter((i) => !okSet.has(i.path)));
      setKeep((prev) => new Set([...prev].filter((p) => !okSet.has(p))));
      setMarked((prev) => new Set([...prev].filter((p) => !okSet.has(p))));
      setSelection((prev) => new Set([...prev].filter((p) => !okSet.has(p))));
      setFocusPath((f) => (f && okSet.has(f) ? null : f));
      for (const p of okSet) dropThumb(p);
      const failed = res.failed || [];
      const n = okSet.size;
      if (n > 0) {
        setToast({
          kind: failed.length ? 'error' : 'ok',
          message: failed.length
            ? `${n} moved to Trash, ${failed.length} failed (${failed[0].error})`
            : permanent ? `${n} file${n === 1 ? '' : 's'} deleted permanently` : `${n} file${n === 1 ? '' : 's'} moved to Trash`,
          undo: api.canUndo && !permanent ? 'undo' : null,
        });
      } else if (failed.length) {
        setToast({ kind: 'error', message: `Could not trash files: ${failed[0].error}` });
      }
    } catch (err) {
      setToast({ kind: 'error', message: `Could not trash files: ${err.message}` });
    }
  };

  const requestTrash = (pathsSet, title, message) => {
    const list = items.filter((i) => pathsSet.has(i.path));
    if (!list.length) return;
    const totalSize = list.reduce((s, i) => s + i.size, 0);
    setConfirm({
      title,
      message: `${message} ${list.length} file${list.length === 1 ? '' : 's'} (${formatBytes(totalSize)}).`,
      items: list,
      totalSize,
      allowPermanent: isElectron,
      onConfirm: (permanent) => doTrash(list, permanent),
      onCancel: () => setConfirm(null),
    });
  };

  const notKept = useMemo(() => new Set(items.filter((i) => !keep.has(i.path)).map((i) => i.path)), [items, keep]);

  const undoTrash = async () => {
    setToast(null);
    try {
      await api.undoTrash();
      await runScan(lastRootsRef.current);
    } catch (err) {
      setToast({ kind: 'error', message: `Undo failed: ${err.message}` });
    }
  };

  /* -------------------------------- folders ------------------------------- */

  const addRoot = (path, label) => {
    setRoots((prev) => new Set([...prev, path]));
    if (!defaultFolders.some((f) => f.path === path) && !extraFolders.some((f) => f.path === path)) {
      setExtraFolders((prev) => [...prev, { label: label || path.split('/').filter(Boolean).pop() || path, path }]);
    }
  };

  const chooseFolder = async () => {
    if (isElectron) {
      const p = await api.pickFolder();
      if (p) addRoot(p);
    } else {
      setFolderDialog(true);
    }
  };

  const submitFolderDialog = async (p) => {
    const res = await api.validateFolder(p);
    addRoot(res.path);
    setFolderDialog(false);
    return res;
  };

  const chips = useMemo(() => {
    const seen = new Set();
    const out = [];
    for (const f of [...extraFolders, ...defaultFolders]) {
      if (seen.has(f.path)) continue;
      seen.add(f.path);
      out.push(f);
    }
    return out;
  }, [extraFolders, defaultFolders]);

  /* -------------------------------- review -------------------------------- */

  const openReview = (item) => {
    if (!visible.length) return;
    const idx = item ? visible.findIndex((v) => v.path === item.path) : -1;
    setReviewStart(idx === -1 ? 0 : idx);
  };

  // If the list being reviewed empties out, leave review mode instead of leaving keys dead.
  useEffect(() => {
    if (reviewStart !== null && visible.length === 0) setReviewStart(null);
  }, [reviewStart, visible.length]);

  /* -------------------------------- keyboard ------------------------------ */

  useEffect(() => {
    const onKey = (e) => {
      if (reviewStart !== null || confirm || folderDialog || showShortcuts) return;
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); selectAll(); return; }
      if (mod) return;
      switch (e.key) {
        case 'k': case 'K': e.preventDefault(); if (selection.size) toggleKeepSelection(); else if (focusPath) { const it = items.find((i) => i.path === focusPath); if (it) toggleKeep(it); } break;
        case 'x': case 'X': case 'Delete': case 'Backspace': e.preventDefault(); if (selection.size) toggleMarkSelection(); else if (focusPath) { const it = items.find((i) => i.path === focusPath); if (it) toggleMark(it); } break;
        case 'Escape': e.preventDefault(); setSelection(new Set()); break;
        case ' ': case 'Enter': e.preventDefault(); if (selection.size) { const first = visible.find((v) => selection.has(v.path)); openReview(first || visible[0]); } else if (focusPath) openReview(items.find((i) => i.path === focusPath)); else openReview(visible[0]); break;
        case 'ArrowLeft': case 'ArrowUp': e.preventDefault(); moveSelection(-1); break;
        case 'ArrowRight': case 'ArrowDown': e.preventDefault(); moveSelection(1); break;
        case '/': e.preventDefault(); document.getElementById('search')?.focus(); break;
        case '?': e.preventDefault(); setShowShortcuts(true); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* --------------------------------- stats -------------------------------- */

  const stats = useMemo(() => {
    let total = 0;
    for (const it of items) total += it.size;
    const selItems = items.filter((i) => selection.has(i.path));
    return {
      count: items.length,
      total,
      kept: items.filter((i) => keep.has(i.path)).length,
      markedCount: items.filter((i) => marked.has(i.path)).length,
      notKeptCount: items.filter((i) => !keep.has(i.path)).length,
      notKeptSize: items.filter((i) => !keep.has(i.path)).reduce((s, i) => s + i.size, 0),
      markedSize: items.filter((i) => marked.has(i.path)).reduce((s, i) => s + i.size, 0),
      selCount: selItems.length,
      selSize: selItems.reduce((s, i) => s + i.size, 0),
      visible: visible.length,
    };
  }, [items, keep, marked, selection, visible]);

  const focusItem = focusPath ? items.find((i) => i.path === focusPath) || null : null;

  /* --------------------------------- render ------------------------------- */

  const rootList = [...roots];
  const rootLabels = chips.filter((c) => roots.has(c.path)).map((c) => c.label).join(', ');

  return (
    <div className={`app${isElectron ? ' electron' : ''}`} style={{ '--thumb-size': `${THUMB_SIZES[thumbSize]}px` }}>
      <header className="titlebar">
        <div className="app-id">
          <span className="app-logo"><Icon name="cube" size={18} /></span>
          <span className="app-name">Slop Remover</span>
        </div>
        <div className="folder-chips">
          {chips.map((c) => {
            const on = roots.has(c.path);
            return (
              <button key={c.path} className={`chip${on ? ' on' : ''}`} title={c.path} onClick={() => setRoots((prev) => { const n = new Set(prev); if (n.has(c.path)) n.delete(c.path); else n.add(c.path); return n; })}>
                <Icon name={on ? 'check' : 'folder'} size={13} /> {c.label}
              </button>
            );
          })}
          <button className="chip add" onClick={chooseFolder} title="Choose a folder to scan"><Icon name="folderPlus" size={13} /> Folder…</button>
        </div>
        <div className="spacer" />
        {scan.active ? (
          <div className="scan-progress" title={scan.current}>
            <Spinner size={15} />
            <span>Scanning… <b>{scan.found.toLocaleString()}</b> files · {scan.dirs.toLocaleString()} folders</span>
            <button className="btn btn-small" onClick={cancelScan}>Cancel</button>
          </div>
        ) : (
          <button className="btn btn-primary" onClick={() => runScan(rootList)} disabled={!rootList.length} title={rootLabels || 'Pick a folder first'}>
            <Icon name="scan" size={15} /> {hasScanned ? 'Rescan' : 'Scan'}
          </button>
        )}
      </header>

      <div className="filterbar">
        <label className="search">
          <Icon name="search" size={15} />
          <input id="search" type="search" placeholder="Search file names or folders  ( / )" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
          {query && <button className="icon-btn small" onClick={() => setQuery('')}><Icon name="x" size={13} /></button>}
        </label>
        <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} title="File type">
          <option value="all">All types ({items.length})</option>
          {typeCounts.map(([label, n]) => <option key={label} value={label}>{label} ({n})</option>)}
        </select>
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} title="Sort">
          {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label className="check" title="Hide files marked Keep">
          <input type="checkbox" checked={hideKept} onChange={(e) => setHideKept(e.target.checked)} /> Hide kept
        </label>
        <div className="segmented" role="group" aria-label="Thumbnail size">
          {(['small', 'medium', 'large']).map((s) => <button key={s} className={thumbSize === s ? 'on' : ''} onClick={() => setThumbSize(s)} title={`${s[0].toUpperCase()}${s.slice(1)} thumbnails`}>{s === 'small' ? 'S' : s === 'medium' ? 'M' : 'L'}</button>)}
        </div>
        <div className="spacer" />
        {hasScanned && !scan.active && (
          <span className="scan-summary" title={`Scanned ${rootLabels}`}>{stats.visible === stats.count ? `${stats.count.toLocaleString()} files · ${formatBytes(stats.total)}` : `${stats.visible.toLocaleString()} of ${stats.count.toLocaleString()} files · ${formatBytes(stats.total)}`}</span>
        )}
        <button className="icon-btn" onClick={() => setShowShortcuts(true)} title="Keyboard shortcuts (?)"><Icon name="keyboard" size={17} /></button>
      </div>

      <main className="content">
        <section className="grid-area" id="grid-area">
          {!hasScanned && !scan.active && (
            <Welcome onScan={() => runScan(rootList)} labels={rootLabels} canScan={rootList.length > 0} />
          )}
          {scan.active && items.length === 0 && (
            <div className="state">
              <Spinner size={36} />
              <h2>Scanning {rootLabels || 'folders'}…</h2>
              <p className="muted">{scan.found.toLocaleString()} files found in {scan.dirs.toLocaleString()} folders so far</p>
              {scan.current && <p className="muted mono small">{scan.current}</p>}
            </div>
          )}
          {hasScanned && !scan.active && items.length === 0 && (
            <div className="state">
              <Icon name="folderOpen" size={44} />
              <h2>No 3D-printer files found</h2>
              <p className="muted">Nothing to preview in {rootLabels || 'the selected folders'}.</p>
              <button className="btn" onClick={chooseFolder}><Icon name="folderPlus" size={15} /> Choose another folder</button>
            </div>
          )}
          {items.length > 0 && visible.length === 0 && (
            <div className="state">
              <Icon name="search" size={40} />
              <h2>No files match</h2>
              <p className="muted">Try a different search or clear the filters.</p>
              <button className="btn" onClick={() => { setQuery(''); setTypeFilter('all'); setHideKept(false); }}>Clear filters</button>
            </div>
          )}
          {visible.length > 0 && (
            <div className="grid" role="list">
              {visible.map((item, i) => (
                <Card
                  key={item.path}
                  item={item}
                  index={i}
                  selected={selection.has(item.path)}
                  kept={keep.has(item.path)}
                  marked={marked.has(item.path)}
                  onClick={onCardClick}
                  onDoubleClick={openReview}
                  onToggleKeep={toggleKeep}
                  onToggleMark={toggleMark}
                />
              ))}
            </div>
          )}
        </section>

        {focusItem && (
          <Inspector
            item={focusItem}
            kept={keep.has(focusItem.path)}
            marked={marked.has(focusItem.path)}
            onToggleKeep={toggleKeep}
            onToggleMark={toggleMark}
            onReview={openReview}
            onOpen={(it) => api.open(it.path)}
            onReveal={(it) => api.reveal(it.path)}
            onClose={() => setFocusPath(null)}
          />
        )}
      </main>

      <footer className="statusbar">
        <div className="status-left">
          {hasScanned && !scan.active && (
            <>
              <span><b>{stats.count.toLocaleString()}</b> files · {formatBytes(stats.total)}</span>
              <span className={`pill keep${stats.kept ? ' on' : ''}`}><Icon name="shieldCheck" size={12} filled /> {stats.kept} kept</span>
              <span className={`pill trash${stats.markedCount ? ' on' : ''}`}><Icon name="trash" size={12} /> {stats.markedCount} marked</span>
              {stats.selCount > 0 && <span className="pill sel">{stats.selCount} selected · {formatBytes(stats.selSize)}</span>}
              {scanErrors.length > 0 && <span className="pill warn" title={scanErrors.map((e) => `${e.path}: ${e.error}`).join('\n')}><Icon name="warning" size={12} /> {scanErrors.length} folders skipped</span>}
            </>
          )}
        </div>
        <div className="status-right">
          {stats.selCount > 0 && (
            <>
              <button className="btn btn-small btn-keep" onClick={toggleKeepSelection} title="K"><Icon name="shield" size={13} /> Keep</button>
              <button className="btn btn-small btn-danger" onClick={toggleMarkSelection} title="X"><Icon name="trash" size={13} /> Mark</button>
            </>
          )}
          <button className="btn btn-small btn-ghost" onClick={selectAll} disabled={!visible.length} title="⌘A">Select all</button>
          <button className="btn btn-small btn-ghost" onClick={invertSelection} disabled={!visible.length}>Invert</button>
          <button className="btn btn-small btn-ghost" onClick={selectNone} disabled={!selection.size}>None</button>
          <span className="sep" />
          <button className="btn btn-small" onClick={() => requestTrash(marked, 'Trash marked files?', 'Marked for Trash:')} disabled={!stats.markedCount}>
            <Icon name="trash" size={13} /> Trash marked ({stats.markedCount})
          </button>
          <button className="btn btn-primary btn-danger-strong" onClick={() => requestTrash(notKept, 'Trash everything except kept files?', 'These files are not marked Keep:')} disabled={!stats.notKeptCount} title="Trash all files that are not marked Keep">
            <Icon name="trash" size={13} /> Trash all except kept ({stats.notKeptCount})
          </button>
        </div>
      </footer>

      {reviewStart !== null && visible.length > 0 && (
        <ReviewOverlay
          items={visible}
          startIndex={reviewStart}
          keep={keep}
          marked={marked}
          onToggleKeep={toggleKeep}
          onToggleMark={toggleMark}
          onClose={() => setReviewStart(null)}
          onOpen={(it) => api.open(it.path)}
          onReveal={(it) => api.reveal(it.path)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          items={confirm.items}
          totalSize={confirm.totalSize}
          allowPermanent={confirm.allowPermanent}
          onConfirm={confirm.onConfirm}
          onCancel={confirm.onCancel}
        />
      )}

      {folderDialog && <FolderDialog onSubmit={submitFolderDialog} onCancel={() => setFolderDialog(false)} initial={chips[0] ? chips[0].path : ''} />}

      <Toast toast={toast} onUndo={toast && toast.undo ? undoTrash : null} onClose={() => setToast(null)} />

      {showShortcuts && <ShortcutsDialog onClose={() => setShowShortcuts(false)} />}
    </div>
  );
}

function Welcome({ onScan, labels, canScan }) {
  const types = ['STL', '3MF', 'OBJ', 'PLY', 'AMF', 'G-code', 'STEP', 'BGCODE'];
  return (
    <div className="welcome">
      <div className="welcome-logo"><Icon name="cube" size={40} /></div>
      <h1>Clear out the 3D-print slop</h1>
      <p className="lead">Scans your folders for 3D-printer files, shows a preview of every one, and lets you keep the good ones and send the rest to the Trash.</p>
      <ol className="steps">
        <li><span className="step-num">1</span><div><b>Scan</b><span>{labels ? `Ready to scan ${labels}.` : 'Pick one or more folders above.'}</span></div></li>
        <li><span className="step-num">2</span><div><b>Preview</b><span>Every model gets a thumbnail. Double-click for an interactive 3D view.</span></div></li>
        <li><span className="step-num">3</span><div><b>Keep &amp; trash</b><span>Mark keepers with <kbd>K</kbd>, then trash everything else in one go.</span></div></li>
      </ol>
      <button className="btn btn-primary btn-lg" onClick={onScan} disabled={!canScan}><Icon name="scan" size={16} /> {labels ? `Scan ${labels}` : 'Choose a folder above'}</button>
      <div className="welcome-types">
        {types.map((t) => <span key={t} className="type-pill">{t}</span>)}
      </div>
    </div>
  );
}
