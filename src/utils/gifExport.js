import { GIFEncoder } from 'gifenc';
import { createStripRenderer } from './exportCanvas.js';
import { indexFrame } from './gifPalette.js';

function inWorker(worker, pixels, signal) {
  return new Promise(resolve => {
    const fail = () => done(null);
    const timer = setTimeout(fail, 15000);
    signal?.addEventListener('abort', fail, { once: true });
    const done = value => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', fail);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      resolve(value);
    };
    worker.onmessage = event => done(event.data);
    worker.onerror = worker.onmessageerror = () => done(null);
    try { worker.postMessage(pixels, [pixels.buffer]); }
    catch { done(null); }
  });
}

export async function exportStripAsGif(options) {
  const { animations, onProgress, signal } = options;
  const frames = Math.max(...Object.values(animations).map(a => a.frames.length), 1);
  const gif = GIFEncoder();
  const renderer = await createStripRenderer({ ...options, type: 'gif' });
  let worker;
  try {
    if (typeof Worker !== 'undefined') {
      try { worker = new Worker(new URL('./gifPalette.worker.js', import.meta.url), { type: 'module' }); }
      catch { /* Local encoder fallback below. */ }
    }
    for (let i = 0; i < frames; i++) {
      onProgress?.(i / frames);
      const canvas = await renderer.render(i);
      const { width, height } = canvas;
      const ctx = canvas.getContext('2d');
      const read = () => ctx.getImageData(0, 0, width, height).data;
      const result = worker && await inWorker(worker, read(), signal);
      signal?.throwIfAborted?.();
      if (worker && !result) {
        worker.terminate();
        worker = null;
      }
      const { index, ...palette } = result || indexFrame(read());
      // GIF delays are quantized to centiseconds. Distribute the rounding
      // error over the clip so the export follows the 12 fps preview clock.
      const delay = (Math.round((i + 1) * 100 / 12) - Math.round(i * 100 / 12)) * 10;
      gif.writeFrame(index, width, height, { ...palette, delay });
      if (!worker) await new Promise(resolve => setTimeout(resolve, 0));
    }
    gif.finish();
    onProgress?.(1);
    return new Blob([gif.bytesView()], { type: 'image/gif' });
  } finally {
    worker?.terminate();
    renderer.dispose();
  }
}
