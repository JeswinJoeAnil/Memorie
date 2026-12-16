import { applyPixelFilterAsync } from './pixelFilters.js';

export const hasGrade = filter => Boolean((filter?.css && filter.css !== 'none') || filter?.pixel);

export async function decodePhoto(source, signal) {
  signal?.throwIfAborted?.();
  const image = new Image();
  let timer;
  const cancel = () => image.removeAttribute('src');
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    image.src = source;
    await Promise.race([
      image.decode(),
      new Promise((_, reject) => {
        timer = setTimeout(() => { cancel(); reject(new Error('Photo decoding timed out.')); }, 20000);
      }),
    ]);
    signal?.throwIfAborted?.();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('This photo is unreadable.');
    return image;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function gradePhoto(source, filter, longEdge, signal) {
  const image = typeof source === 'string' ? await decodePhoto(source, signal) : source;
  signal?.throwIfAborted?.();
  const { naturalWidth: w, naturalHeight: h } = image;
  // Limit the temporary filter surface for extreme imported panoramas and zoom.
  // This never alters the original, the exported dimensions or the preview scale.
  const scale = Math.min(1, Math.min(longEdge, 4096) / Math.max(w, h), Math.sqrt(12_000_000 / (w * h)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  try {
    const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(filter.pixel) });
    if (!ctx || ctx.isContextLost?.()) throw new Error('Photo grading is unavailable.');
    ctx.imageSmoothingQuality = 'high';
    ctx.filter = filter.css || 'none';
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    ctx.filter = 'none';
    await applyPixelFilterAsync(ctx, filter.pixel, canvas.width, canvas.height, signal);
    signal?.throwIfAborted?.();
    return canvas;
  } catch (error) {
    canvas.width = 0;
    throw error;
  }
}
