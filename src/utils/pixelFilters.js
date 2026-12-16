import { processPixels, drawOverlays } from './pixelGrade.js';

let worker;
let failed = false;
let pending;
let idleTimer;
let queue = Promise.resolve();

function stopWorker() {
  clearTimeout(idleTimer);
  worker?.terminate();
  worker = null;
}

function failWorker() {
  failed = true;
  stopWorker();
  pending?.(null);
}

function getWorker() {
  if (failed || typeof Worker === 'undefined') return null;
  clearTimeout(idleTimer);
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./pixelFilters.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = event => pending?.(event.data.data);
    worker.onerror = worker.onmessageerror = failWorker;
    return worker;
  } catch {
    failWorker();
    return null;
  }
}

async function filterPixels(ctx, pixel, width, height, signal) {
  signal?.throwIfAborted?.();
  const instance = getWorker();
  let image = ctx.getImageData(0, 0, width, height);
  if (instance) {
    const buffer = await new Promise(resolve => {
      const timer = setTimeout(failWorker, 15000);
      pending = data => {
        clearTimeout(timer);
        pending = null;
        if (worker) idleTimer = setTimeout(stopWorker, 30000);
        resolve(data);
      };
      try {
        instance.postMessage({ data: image.data.buffer, pixel, width, height }, [image.data.buffer]);
      } catch {
        failWorker();
      }
    });
    signal?.throwIfAborted?.();
    if (buffer) image = new ImageData(new Uint8ClampedArray(buffer), width, height);
    else {
      // A failed worker can leave the transferred buffer detached.
      if (!image.data.length) image = ctx.getImageData(0, 0, width, height);
      processPixels(image.data, pixel, width, height);
    }
  } else processPixels(image.data, pixel, width, height);
  ctx.putImageData(image, 0, 0);
  drawOverlays(ctx, pixel, width, height);
}

export function applyPixelFilterAsync(ctx, pixel, width, height, signal) {
  if (!pixel) return;
  // Defer the readback until the single worker is free. Superseded slider
  // changes exit before allocating or transferring another RGBA buffer.
  const job = queue.then(() => filterPixels(ctx, pixel, width, height, signal));
  queue = job.catch(() => {});
  return job;
}
