import { createSegmenter } from './visionRuntime.js';

let segmenter;
let timestamp = 0;

self.onmessage = async ({ data }) => {
  const { id, input, cpuOnly, previewSize = 256 } = data;
  try {
    if (!input) {
      const runtime = await createSegmenter(new AbortController().signal, cpuOnly);
      segmenter = runtime.segmenter;
      // Driver compilation can take seconds on a cold GPU. Finish it here,
      // without blocking the preview controls or ever sending camera data.
      const warmup = new OffscreenCanvas(previewSize, previewSize);
      warmup.getContext('2d').fillRect(0, 0, previewSize, previewSize);
      // Warm the same bitmap upload and confidence readback used by the
      // first preview. An empty callback leaves the GPU readback path cold.
      const sample = warmup.transferToImageBitmap();
      try {
        segmenter.segmentForVideo(sample, ++timestamp, result => {
          result.confidenceMasks?.[0]?.getAsFloat32Array();
        });
      } finally {
        sample.close();
      }
      self.postMessage({ backend: runtime.backend });
      return;
    }
    let sent = false;
    segmenter.segmentForVideo(input, ++timestamp, result => {
      const mask = result.confidenceMasks?.[0];
      if (!mask) return;
      // The GPU/heap-backed view expires when the callback returns. Transfer
      // a single owned copy so the main thread never reads native memory.
      const values = mask.getAsFloat32Array().slice();
      self.postMessage({ id, width: mask.width, height: mask.height, values }, [values.buffer]);
      sent = true;
    });
    if (!sent) throw new Error('No mask');
  } catch {
    self.postMessage({ id, error: true });
  } finally {
    input?.close();
  }
};
