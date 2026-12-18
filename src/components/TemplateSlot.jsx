import React from 'react';

export function TemplateSlot({ slot, children }) {
  const clipPath = slot.clip
    ? `polygon(${slot.clip.map(([px, py]) => `${px * 100}% ${py * 100}%`).join(', ')})`
    : undefined;
  return (
    <div
      className="custom-template-slot"
      data-clip-polygon={slot.clip ? JSON.stringify(slot.clip) : undefined}
      style={{
        left: `${slot.x * 100}%`,
        top: `${slot.y * 100}%`,
        width: `${slot.w * 100}%`,
        height: `${slot.h * 100}%`,
        transform: slot.rot ? `rotate(${slot.rot}deg)` : undefined,
        clipPath,
      }}
    >
      {children}
    </div>
  );
}
