// Chromium can defer HTMLCanvasElement.toBlob for seconds when video and
// effects keep the page busy. Keep the original canvas intact for fallback.
let worker, idle;
let unsupported = false;

function stop() {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
}

function canTransfer() {
  return !unsupported && typeof Worker === 'function' && typeof createImageBitmap === 'function' &&
    typeof OffscreenCanvas === 'function' && typeof OffscreenCanvas.prototype.convertToBlob === 'function';
}

function transfer(canvas, type, quality) {
  return new Promise(resolve => {
    clearTimeout(idle);
    let active = true;
    const timer = setTimeout(() => finish(null), 5000);
    function finish(blob) {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      if (!blob?.size || blob.type !== type) {
        unsupported = true;
        stop();
        return resolve(null);
      }
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      idle = setTimeout(stop, 8000);
      resolve(blob);
    }
    try {
      worker ||= new Worker(new URL('./encodeStill.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = event => finish(event.data);
      worker.onerror = worker.onmessageerror = () => finish(null);
      createImageBitmap(canvas).then(bitmap => {
        if (!active) return bitmap.close();
        try { worker.postMessage({ bitmap, type, quality }, [bitmap]); }
        catch { bitmap.close(); finish(null); }
      }, () => finish(null));
    } catch { finish(null); }
  });
}

export async function encodeStill(canvas, type = 'image/png', quality = 0.92) {
  // A stopped capture can overlap the next one. Never replace its callback.
  if (canTransfer() && !worker?.onmessage) {
    const blob = await transfer(canvas, type, quality);
    if (blob) return blob;
  }
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Could not encode the photo. Retry or import a photo.'));
    const timer = setTimeout(fail, 15000);
    try {
      canvas.toBlob(blob => {
        clearTimeout(timer);
        if (!blob?.size || blob.type !== type) return fail();
        resolve(blob);
      }, type, quality);
    } catch (err) {
      clearTimeout(timer);
      reject(err);
    }
  });
}
