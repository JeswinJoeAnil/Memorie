import React, { useRef } from 'react';
import { ArrowLeftRight, ArrowUpDown, RotateCw, Sparkles, Trash2 } from 'lucide-react';

export function resizedScale(scale = 1, ratio) {
  return Math.sign(scale || 1) * Math.max(0.1, Math.min(10, Math.abs(scale) * ratio));
}

export function DecoHandles({ deco, setDecorations, elementRef, hideDelete = false, onScale }) {
  const active = useRef(null);

  const update = changes => {
    if (onScale) onScale(changes);
    else setDecorations(prev => prev.map(d => d.id === deco.id ? { ...d, ...changes } : d));
  };

  function begin(e, operation) {
    if (e.button !== 0 || active.current) return;
    e.stopPropagation();
    const rect = elementRef.current.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const angle = -(deco.rotation || 0) * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    function measure(clientX, clientY) {
      const dx = clientX - x;
      const dy = clientY - y;
      if (operation === 'width') return Math.abs(dx * cos - dy * sin);
      if (operation === 'height') return Math.abs(dx * sin + dy * cos);
      if (operation === 'rotate') return Math.atan2(dy, dx) * 180 / Math.PI;
      return Math.hypot(dx, dy);
    }
    active.current = {
      id: e.pointerId, operation, measure, start: measure(e.clientX, e.clientY),
      rotation: deco.rotation || 0, scaleX: deco.scaleX, scaleY: deco.scaleY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function move(e) {
    const start = active.current;
    if (start?.id !== e.pointerId) return;
    e.stopPropagation();
    const current = start.measure(e.clientX, e.clientY);
    if (start.operation === 'rotate') {
      const delta = (current - start.start + 540) % 360 - 180;
      update({ rotation: start.rotation + delta });
      return;
    }
    const ratio = current / Math.max(1, start.start);
    update({
      scaleX: start.operation === 'height' ? start.scaleX : resizedScale(start.scaleX, ratio),
      scaleY: start.operation === 'width' ? start.scaleY : resizedScale(start.scaleY, ratio),
    });
  }

  function controls(operation) {
    return {
      onPointerDown: e => begin(e, operation),
      onPointerMove: move,
      onLostPointerCapture: e => {
        if (active.current?.id === e.pointerId) active.current = null;
      },
      onClick: e => {
        if (e.detail !== 0) return;
        e.stopPropagation();
        if (operation === 'rotate') return update({ rotation: (deco.rotation || 0) + 15 });
        const factor = e.shiftKey ? 1 / 1.1 : 1.1;
        update({
          scaleX: resizedScale(deco.scaleX, operation === 'height' ? 1 : factor),
          scaleY: resizedScale(deco.scaleY, operation === 'width' ? 1 : factor),
        });
      },
    };
  }

  const handleDelete = e => {
    e.stopPropagation();
    setDecorations(prev => prev.filter(d => d.id !== deco.id));
  };

  const invScale = {
    scale: `${1 / (deco.scaleX || 1)} ${1 / (deco.scaleY || 1)}`,
  };

  return (
    <>
      {!hideDelete && <button type="button" aria-label="Remove" className="deco-handle delete-handle" data-tip="Remove" onClick={handleDelete} style={invScale}>
        <Trash2 size={11} />
      </button>}
      {!hideDelete && <button type="button" aria-label="Rotate" className="deco-handle rotate-handle" data-tip="Rotate" {...controls('rotate')} style={invScale}>
        <RotateCw size={13} />
      </button>}
      <button type="button" aria-label="Scale All" className="deco-handle resize-handle" data-tip="Scale All" {...controls('both')} style={invScale}>
        <Sparkles size={13} />
      </button>

      {/* Stretch Handles (Horizontal X & Vertical Y) */}
      <button type="button" aria-label="Stretch Width" className="deco-handle stretch-x-handle" data-tip="Stretch Width" {...controls('width')} style={invScale}>
        <ArrowLeftRight size={13} />
      </button>
      <button type="button" aria-label="Stretch Height" className="deco-handle stretch-y-handle" data-tip="Stretch Height" {...controls('height')} style={invScale}>
        <ArrowUpDown size={13} />
      </button>

      {/* Corner Dots - uniform scale */}
      <div className="deco-corner top-left" {...controls('both')} style={invScale} />
      <div className="deco-corner top-right" {...controls('both')} style={invScale} />
      <div className="deco-corner bottom-left" {...controls('both')} style={invScale} />
      <div className="deco-corner bottom-right" {...controls('both')} style={invScale} />
    </>
  );
}
