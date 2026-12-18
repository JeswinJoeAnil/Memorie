import React from 'react';
import { Check, Minus, Plus, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { resizedScale } from './DecoHandles.jsx';

// Outside the scaled strip so hit targets never shrink, rotate or enter the export.
export function SelectionBar({ decorations, activeId, setDecorations, setActiveDecoId }) {
  if (!decorations.length) return null;
  const active = decorations.find(item => item.id === activeId);
  const done = () => setActiveDecoId(null);
  function change(transform) {
    setDecorations(items => items.map(item => item.id === activeId ? transform(item) : item));
  }
  function resize(factor) {
    change(item => ({
      ...item,
      scaleX: resizedScale(item.scaleX, factor),
      scaleY: resizedScale(item.scaleY, factor),
    }));
  }
  function rotate(step) {
    change(item => ({ ...item, rotation: ((item.rotation || 0) + step + 540) % 360 - 180 }));
  }
  function remove() {
    setDecorations(items => items.filter(item => item.id !== activeId));
    done();
  }

  return (
    <div className="selection-space">
      {active && (
        <div className="selection-bar" role="group" aria-label={'Selected ' + active.type}
          onKeyDown={event => { if (event.key === 'Escape') done(); }}>
          <button type="button" aria-label="Make smaller" title="Make smaller" onClick={() => resize(1 / 1.1)}><Minus /></button>
          <button type="button" aria-label="Make larger" title="Make larger" onClick={() => resize(1.1)}><Plus /></button>
          <button type="button" aria-label="Rotate left" title="Rotate left 15°" onClick={() => rotate(-15)}><RotateCcw /></button>
          <button type="button" aria-label="Rotate right" title="Rotate right 15°" onClick={() => rotate(15)}><RotateCw /></button>
          <button type="button" className="selection-remove" aria-label={'Delete ' + active.type} title="Delete" onClick={remove}><Trash2 /></button>
          <button type="button" className="selection-done" aria-label="Done" title="Done" onClick={done}><Check /></button>
        </div>
      )}
    </div>
  );
}
