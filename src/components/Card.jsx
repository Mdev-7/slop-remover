import React, { useRef, useEffect } from 'react';
import { useThumb, requestThumb, setVisible } from '../three/thumbs.js';
import { formatBytes, formatRelative } from '../utils.js';
import Icon, { Spinner } from './Icons.jsx';

const TYPE_GLYPHS = {
  step: 'STEP', stp: 'STEP', iges: 'IGES', igs: 'IGES', bgcode: 'BGCODE',
  scad: 'SCAD', ustar: 'USTAR', curaproject: 'CURA', '3ds': '3DS', fbx: 'FBX',
  dae: 'DAE', wrl: 'VRML', wrz: 'VRML',
};

export default function Card({ item, index, selected, kept, marked, onClick, onDoubleClick, onToggleKeep, onToggleMark }) {
  const thumb = useThumb(item);
  const ref = useRef(null);
  const visibleRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      requestThumb(item, true);
      return undefined;
    }
    const io = new IntersectionObserver((entriesList) => {
      for (const en of entriesList) {
        visibleRef.current = en.isIntersecting;
        if (en.isIntersecting) requestThumb(item, true);
        else setVisible(item.path, false);
      }
    }, { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [item]);

  const glyph = TYPE_GLYPHS[item.ext] || item.typeLabel.toUpperCase();
  const status = thumb ? thumb.status : 'idle';

  let thumbContent;
  if (status === 'ok' && thumb.url) {
    thumbContent = <img className="thumb-img" src={thumb.url} alt="" loading="lazy" decoding="async" draggable={false} />;
  } else if (status === 'loading' || status === 'queued' || status === 'idle') {
    thumbContent = (
      <div className="thumb-placeholder">
        <Spinner size={22} />
      </div>
    );
  } else if (status === 'skip' && thumb.reason === 'unsupported') {
    thumbContent = (
      <div className="thumb-placeholder glyph" style={{ '--glyph-color': item.color }}>
        <span className="glyph-tile">{glyph}</span>
        <span className="glyph-note">No preview</span>
      </div>
    );
  } else if (status === 'skip' && thumb.reason === 'too-large') {
    thumbContent = (
      <div className="thumb-placeholder glyph" style={{ '--glyph-color': item.color }}>
        <span className="glyph-tile">{glyph}</span>
        <span className="glyph-note">Too large to preview</span>
      </div>
    );
  } else {
    thumbContent = (
      <div className="thumb-placeholder glyph error" style={{ '--glyph-color': item.color }}>
        <span className="glyph-tile">{glyph}</span>
        <span className="glyph-note" title={thumb && thumb.error}>Couldn't preview</span>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={`card${selected ? ' selected' : ''}${kept ? ' kept' : ''}${marked ? ' marked' : ''}`}
      data-index={index}
      data-path={item.path}
      onClick={(e) => onClick(item, e)}
      onDoubleClick={() => onDoubleClick(item)}
      title={item.path}
    >
      <div className="thumb" style={{ '--glyph-color': item.color }}>
        {thumbContent}
        <span className="badge type" style={{ background: item.color }}>{item.typeLabel}</span>
        <span className="badge size">{formatBytes(item.size)}</span>
        <div className="hover-actions" onClick={(e) => e.stopPropagation()}>
          <button
            className={`hover-btn keep${kept ? ' active' : ''}`}
            title={kept ? 'Remove from Keep (K)' : 'Keep (K)'}
            onClick={() => onToggleKeep(item)}
          >
            <Icon name={kept ? 'shieldCheck' : 'shield'} size={16} filled={kept} />
          </button>
          <button
            className={`hover-btn mark${marked ? ' active' : ''}`}
            title={marked ? 'Unmark for Trash (X)' : 'Mark for Trash (X)'}
            onClick={() => onToggleMark(item)}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
        {kept && <div className="ribbon keep-ribbon"><Icon name="shieldCheck" size={13} filled /> Keep</div>}
        {marked && <div className="ribbon trash-ribbon"><Icon name="trash" size={13} /> Trash</div>}
      </div>
      <div className="card-meta">
        <div className="card-name" title={item.name}>{item.name}</div>
        <div className="card-sub" title={item.dir}>{formatRelative(item.mtime)} · {item.typeLabel}</div>
      </div>
    </div>
  );
}
