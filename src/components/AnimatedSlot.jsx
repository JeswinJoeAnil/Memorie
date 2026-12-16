import React, { memo, useEffect, useRef } from 'react';
import { gradePhoto, hasGrade } from '../utils/gradePhoto.js';

// Drive only the current frame. Slow grades skip obsolete frames without
// queuing a second job, redrawing the whole strip or retaining a clip cache.
function AnimatedSlotComponent({ frames, filter, paused, alt, index, ...props }) {
  const element = useRef(null);
  const graded = hasGrade(filter);
  useEffect(() => {
    const node = element.current;
    if (!node || !frames?.length || paused) return;
    const controller = new AbortController();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const period = 1000 / 12;
    const start = performance.now();
    let timer;
    let drawing = false;
    const draw = async () => {
      clearTimeout(timer);
      if (controller.signal.aborted || document.hidden || drawing) return;
      drawing = true;
      const frame = Math.floor((performance.now() - start) / period);
      const source = frames[frame % frames.length];
      try {
        if (graded) {
          const canvas = await gradePhoto(source, filter, 640, controller.signal);
          try {
            if (!controller.signal.aborted) {
              if (node.width !== canvas.width) node.width = canvas.width;
              if (node.height !== canvas.height) node.height = canvas.height;
              node.getContext('2d').drawImage(canvas, 0, 0);
            }
          } finally { canvas.width = 0; }
        } else {
          node.src = source;
        }
      } catch (error) {
        if (!controller.signal.aborted) console.warn('Animated preview frame failed.', error);
      } finally {
        drawing = false;
      }
      if (controller.signal.aborted || document.hidden || reduced?.matches || frames.length < 2) return;
      const next = start + (frame + 1) * period;
      timer = setTimeout(draw, Math.max(1, Math.ceil(next - performance.now())));
    };
    draw();
    document.addEventListener('visibilitychange', draw);
    reduced?.addEventListener?.('change', draw);
    return () => {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener('visibilitychange', draw);
      reduced?.removeEventListener?.('change', draw);
    };
  }, [frames, filter, graded, paused]);

  if (!frames?.length) return null;
  const label = alt || `Animated photo ${(index ?? 0) + 1}`;
  return graded
    ? <canvas ref={element} role="img" aria-label={label} data-photo-index={index} {...props}
        style={{ ...props.style, position: 'absolute', inset: 0 }} />
    : <img ref={element} alt={label} src={frames[0]} data-photo-index={index} {...props} />;
}

export const AnimatedSlot = memo(AnimatedSlotComponent);
