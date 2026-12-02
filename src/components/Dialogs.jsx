import React, { useEffect, useRef, useState } from 'react';
import Icon from './Icons.jsx';
import { formatBytes } from '../utils.js';
import { isElectron } from '../api.js';

/** macOS-style alert sheet used for destructive confirmations. */
export function ConfirmDialog({ title, message, items, totalSize, confirmLabel = 'Move to Trash', cancelLabel = 'Cancel', allowPermanent = false, onConfirm, onCancel }) {
  const [permanent, setPermanent] = useState(false);
  const cancelRef = useRef(null);
  useEffect(() => {
    cancelRef.current && cancelRef.current.focus();
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  const shown = items.slice(0, 6);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title">
        <div className="dialog-icon danger"><Icon name={permanent ? 'warning' : 'trash'} size={30} /></div>
        <h2 id="dlg-title">{title}</h2>
        <p className="dialog-message">{message}</p>
        {items.length > 0 && (
          <ul className="dialog-list">
            {shown.map((it) => <li key={it.path} title={it.path}><span>{it.name}</span><span className="muted">{formatBytes(it.size)}</span></li>)}
            {items.length > shown.length && <li className="muted">…and {items.length - shown.length} more</li>}
          </ul>
        )}
        {totalSize != null && <p className="dialog-size">Total: {formatBytes(totalSize)}</p>}
        {allowPermanent && (
          <label className="dialog-check">
            <input type="checkbox" checked={permanent} onChange={(e) => setPermanent(e.target.checked)} />
            <span>Delete permanently instead of moving to Trash</span>
          </label>
        )}
        {allowPermanent && permanent && (
          <p className="dialog-warning"><Icon name="warning" size={14} /> This cannot be undone. Only enable if you are sure.</p>
        )}
        <div className="dialog-actions">
          <button ref={cancelRef} className="btn" onClick={onCancel}>{cancelLabel}</button>
          <button className={`btn ${permanent ? 'btn-danger' : 'btn-primary'}`} onClick={() => onConfirm(permanent)}>{permanent ? 'Delete Permanently' : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/** Browser-preview only: ask for a folder path inside the repository. */
export function FolderDialog({ onSubmit, onCancel, initial = '' }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current && inputRef.current.focus(); inputRef.current && inputRef.current.select(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  const submit = async (e) => {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await onSubmit(value.trim());
      if (res && res.error) setError(res.error);
    } catch (err) {
      setError(String(err && err.message || err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form className="dialog" onSubmit={submit}>
        <div className="dialog-icon"><Icon name="folder" size={30} /></div>
        <h2>Choose a folder</h2>
        <p className="dialog-message">The browser preview can only scan folders inside this workspace.</p>
        <input ref={inputRef} className="text-input dialog-input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="/path/to/folder" spellCheck={false} />
        {error && <p className="dialog-warning"><Icon name="warning" size={14} /> {error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !value.trim()}>{busy ? 'Checking…' : 'Choose'}</button>
        </div>
      </form>
    </div>
  );
}

export function Toast({ toast, onUndo, onClose }) {
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(onClose, toast.undo ? 8000 : 3500);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.kind || ''}`} role="status">
      {toast.kind === 'error' ? <Icon name="warning" size={16} /> : <Icon name="check" size={16} />}
      <span>{toast.message}</span>
      {toast.undo && <button className="toast-btn" onClick={onUndo}><Icon name="undo" size={14} /> Undo</button>}
      <button className="toast-close" onClick={onClose}><Icon name="x" size={14} /></button>
    </div>
  );
}

/** Keyboard shortcuts cheat-sheet. */
export function ShortcutsDialog({ onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const mod = isElectron ? '⌘' : 'Ctrl';
  const rows = [
    [`${mod} A`, 'Select all visible'],
    ['Click / ⇧ Click / ⌘ Click', 'Select, range-select, toggle'],
    ['← →', 'Move selection'],
    ['Space', 'Open 3D review of selection'],
    ['K', 'Toggle Keep on selection'],
    ['X / Delete', 'Toggle Trash mark on selection'],
    ['Esc', 'Clear selection / close'],
    ['In review: ← → K X Esc', 'Navigate, keep, trash, close'],
  ];
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog" role="dialog" aria-modal="true">
        <div className="dialog-icon"><Icon name="keyboard" size={30} /></div>
        <h2>Keyboard shortcuts</h2>
        <table className="shortcuts">
          <tbody>
            {rows.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}
          </tbody>
        </table>
        <div className="dialog-actions">
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
