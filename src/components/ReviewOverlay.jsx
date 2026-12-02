import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ModelViewer } from '../three/viewer.js';
import { formatBytes, formatDate, formatDims } from '../utils.js';
import Icon, { Spinner } from './Icons.jsx';
import { isElectron } from '../api.js';

/**
 * Full-screen "decide" mode: one file at a time in an interactive 3D view.
 *  ←/→  previous / next      K  keep      X  mark for trash      Esc  close
 */
export default function ReviewOverlay({ items, startIndex, keep, marked, onToggleKeep, onToggleMark, onClose, onOpen, onReveal }) {
  const [indexRaw, setIndex] = useState(Math.min(Math.max(startIndex, 0), items.length - 1));
  // The list can shrink underneath us (filters, trashing), so never index past its end.
  const index = Math.min(Math.max(indexRaw, 0), Math.max(items.length - 1, 0));
  const canvasRef = useRef(null);
  const viewerRef = useRef(null);
  const [state, setState] = useState({ loading: true, error: null, info: null });

  const item = items[index];
  const kept = item ? keep.has(item.path) : false;
  const isMarked = item ? marked.has(item.path) : false;

  const go = useCallback((delta) => {
    setIndex((i) => {
      const n = i + delta;
      if (n < 0 || n >= items.length) return i;
      return n;
    });
  }, [items.length]);

  // Create / destroy the viewer with the overlay.
  useEffect(() => {
    const v = new ModelViewer(canvasRef.current, {
      onInfo: (p) => setState((s) => ({ ...s, ...(p.error ? { error: p.error, loading: false } : { info: p.info, loading: false, error: null }) })),
    });
    viewerRef.current = v;
    return () => { v.dispose(); viewerRef.current = null; };
  }, []);

  // Load the current file.
  useEffect(() => {
    const v = viewerRef.current;
    if (!v || !item) return undefined;
    setState({ loading: item.previewable, error: null, info: null });
    if (!item.previewable) return undefined;
    let cancelled = false;
    v.show(item).then((info) => {
      if (cancelled) return;
      setState({ loading: false, error: null, info: info || null });
    }).catch((err) => {
      if (!cancelled) setState({ loading: false, error: String(err && err.message || err), info: null });
    });
    return () => { cancelled = true; };
  }, [item]);

  const decide = useCallback((kind) => {
    if (!item) return;
    if (kind === 'keep') onToggleKeep(item);
    else onToggleMark(item);
    // auto-advance unless we are at the end
    if (index < items.length - 1) setIndex(index + 1);
  }, [item, index, items.length, onToggleKeep, onToggleMark]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); go(1); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); go(-1); return; }
      if (e.key === 'k' || e.key === 'K') { e.preventDefault(); decide('keep'); return; }
      if (e.key === 'x' || e.key === 'X' || e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); decide('trash'); return; }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, decide, onClose]);

  if (!item) return null;

  const decidedCount = items.filter((it) => keep.has(it.path) || marked.has(it.path)).length;
  const info = state.info;

  return (
    <div className="review" role="dialog" aria-modal="true" aria-label="Review files">
      <div className="review-stage">
        <canvas ref={canvasRef} className="review-canvas" />
        {state.loading && <div className="review-loading"><Spinner size={28} /><span>Loading preview…</span></div>}
        {!state.loading && state.error && (
          <div className="review-error">
            <Icon name="warning" size={34} />
            <div>{item.previewable ? `Couldn't preview this file: ${state.error}` : `No 3D preview for .${item.ext} files`}</div>
          </div>
        )}
        {!state.loading && !state.error && !item.previewable && (
          <div className="review-error">
            <Icon name="info" size={34} />
            <div>No 3D preview for .{item.ext} files</div>
          </div>
        )}

        <button className="review-nav prev" onClick={() => go(-1)} disabled={index === 0} title="Previous (←)"><Icon name="chevronLeft" size={26} /></button>
        <button className="review-nav next" onClick={() => go(1)} disabled={index >= items.length - 1} title="Next (→)"><Icon name="chevronRight" size={26} /></button>

        <div className="review-close" onClick={onClose} role="button" title="Close (Esc)"><Icon name="x" size={18} /></div>
        {kept && <div className="review-stamp keep"><Icon name="shieldCheck" size={18} filled /> Keep</div>}
        {isMarked && <div className="review-stamp trash"><Icon name="trash" size={18} /> Trash</div>}
      </div>

      <div className="review-bar">
        <div className="review-meta">
          <div className="review-name" title={item.path}>{item.name}</div>
          <div className="review-sub">
            {index + 1} of {items.length} · {decidedCount} decided · {item.typeLabel} · {formatBytes(item.size)} · {formatDate(item.mtime)}
            {info && info.dims ? ` · ${formatDims(info.dims)}` : ''}
            {info && info.triangles ? ` · ${info.triangles.toLocaleString()} △` : ''}
            {info && info.stats && info.stats.layers ? ` · ${info.stats.layers} layers` : ''}
          </div>
        </div>
        <div className="review-actions">
          <button className={`btn ${kept ? 'btn-keep active' : 'btn-keep'}`} onClick={() => decide('keep')}>
            <Icon name={kept ? 'shieldCheck' : 'shield'} size={16} filled={kept} /> {kept ? 'Keep ✓' : 'Keep'} <kbd>K</kbd>
          </button>
          <button className={`btn ${isMarked ? 'btn-danger active' : 'btn-danger'}`} onClick={() => decide('trash')}>
            <Icon name="trash" size={16} /> {isMarked ? 'Trash ✓' : 'Trash'} <kbd>X</kbd>
          </button>
          {isElectron && <button className="btn btn-ghost" onClick={() => onReveal(item)} title="Reveal in Finder"><Icon name="folderOpen" size={16} /></button>}
          <button className="btn btn-ghost" onClick={() => onOpen(item)} title="Open with default app"><Icon name="external" size={16} /></button>
        </div>
      </div>
    </div>
  );
}
