import React, { useEffect } from 'react';
import { useThumbPath, requestThumb } from '../three/thumbs.js';
import { formatBytes, formatDate, formatDims } from '../utils.js';
import Icon from './Icons.jsx';
import { isElectron } from '../api.js';

export default function Inspector({ item, kept, marked, onToggleKeep, onToggleMark, onReview, onOpen, onReveal, onClose }) {
  const thumb = useThumbPath(item ? item.path : '');
  useEffect(() => { if (item) requestThumb(item, true); }, [item]);

  if (!item) {
    return (
      <aside className="inspector empty">
        <div className="inspector-empty">
          <Icon name="info" size={28} />
          <p>Select a file to see its details.</p>
        </div>
      </aside>
    );
  }

  const info = thumb && thumb.info;
  const dims = info && info.dims;
  const stats = info && info.stats;

  return (
    <aside className="inspector">
      <div className="inspector-head">
        <span className="inspector-title">Details</span>
        <button className="icon-btn" onClick={onClose} title="Close"><Icon name="x" size={16} /></button>
      </div>

      <div className="inspector-thumb" style={{ '--glyph-color': item.color }}>
        {thumb && thumb.url
          ? <img src={thumb.url} alt="" draggable={false} />
          : <div className="thumb-placeholder glyph"><span className="glyph-tile">{item.typeLabel.toUpperCase()}</span></div>}
      </div>

      <div className="inspector-name" title={item.name}>{item.name}</div>
      <div className="inspector-path" title={item.dir}>{item.dir}</div>

      <div className="inspector-actions">
        <button className={`btn ${kept ? 'btn-keep active' : ''}`} onClick={() => onToggleKeep(item)}>
          <Icon name={kept ? 'shieldCheck' : 'shield'} size={16} filled={kept} /> {kept ? 'Kept' : 'Keep'}
        </button>
        <button className={`btn ${marked ? 'btn-danger active' : ''}`} onClick={() => onToggleMark(item)}>
          <Icon name="trash" size={16} /> {marked ? 'Marked' : 'Trash'}
        </button>
      </div>

      <dl className="details">
        <dt>Type</dt><dd>{item.typeLabel} (.{item.ext})</dd>
        <dt>Size</dt><dd>{formatBytes(item.size)}</dd>
        <dt>Modified</dt><dd title={new Date(item.mtime).toLocaleString()}>{formatDate(item.mtime)}</dd>
        {dims && <dt>Dimensions</dt>}
        {dims && <dd>{formatDims(dims)}</dd>}
        {info && info.triangles > 0 && <dt>Triangles</dt>}
        {info && info.triangles > 0 && <dd>{info.triangles.toLocaleString()}{info.parts > 1 ? ` · ${info.parts} parts` : ''}</dd>}
        {stats && stats.layers > 0 && <dt>Layers</dt>}
        {stats && stats.layers > 0 && <dd>{stats.layers}{stats.decimated ? ' (preview simplified)' : ''}</dd>}
        {stats && stats.filamentMm > 0 && <dt>Filament</dt>}
        {stats && stats.filamentMm > 0 && <dd>{(stats.filamentMm / 1000).toFixed(2)} m</dd>}
      </dl>

      <div className="inspector-secondary">
        <button className="btn btn-ghost" onClick={() => onReview(item)}><Icon name="cube" size={16} /> 3D view</button>
        <button className="btn btn-ghost" onClick={() => onOpen(item)}><Icon name="external" size={16} /> Open</button>
        {isElectron && <button className="btn btn-ghost" onClick={() => onReveal(item)}><Icon name="folderOpen" size={16} /> Reveal</button>}
      </div>
    </aside>
  );
}
