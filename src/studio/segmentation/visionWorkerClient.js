// One worker per room. One preview in flight, plus at most one still per peer.
// Terminating the worker reclaims its WASM instance and WebGL context.
export function startVisionWorker(signal, cpuOnly, previewSize) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./vision.worker.js', import.meta.url), { type: 'module' });
    let closed = false;
    let sequence = 0;
    const requests = new Map();

    function close() {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', close);
      worker.terminate();
      const error = new Error('Studio vision worker unavailable');
      reject(error);
      for (const request of requests.values()) {
        clearTimeout(request.timeout);
        request.reject(error);
      }
      requests.clear();
    }

    async function infer(canvas) {
      if (closed || requests.size >= 5) throw new Error('Studio vision worker busy');
      const input = await createImageBitmap(canvas);
      if (closed) {
        input.close();
        throw new Error('Studio closed');
      }
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(close, 5000);
        requests.set(id, { resolve, reject, timeout });
        try { worker.postMessage({ id, input }, [input]); }
        catch {
          input.close();
          close();
        }
      });
    }

    signal.addEventListener('abort', close, { once: true });
    worker.onerror = worker.onmessageerror = close;
    worker.onmessage = ({ data }) => {
      if (!data.id) {
        if (data.error) return close();
        resolve({ segmenter: { close, infer }, backend: data.backend + ' worker' });
        return;
      }
      const request = requests.get(data.id);
      if (!request) return;
      requests.delete(data.id);
      clearTimeout(request.timeout);
      if (data.error) request.reject(new Error('Segmentation failed'));
      else request.resolve(data);
    };
    worker.postMessage({ cpuOnly, previewSize });
  });
}
