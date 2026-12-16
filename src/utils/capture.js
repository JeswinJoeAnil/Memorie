import { encodeStill } from './encodeStill.js';

function withDeadline(start, message, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeout);
    const finish = value => {
      clearTimeout(timer);
      if (value) resolve(value);
      else reject(new Error(message));
    };
    try { start(finish); }
    catch (error) { clearTimeout(timer); reject(error); }
  });
}

export async function importPhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type) || file.size > 24 * 1024 * 1024) {
    throw new Error('Choose a JPEG, PNG, WebP or AVIF photo under 24 MB.');
  }
  // Keep original bytes, orientation and alpha. Don't put the file name into a draft.
  const blob = file.slice(0, file.size, file.type);
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await withDeadline(done => {
      image.onload = () => done(true);
      image.onerror = () => done(false);
      image.src = url;
    }, 'Could not read the photo. Choose a valid JPEG, PNG, WebP or AVIF.');
    const pixels = image.naturalWidth * image.naturalHeight;
    if (!pixels || pixels > 64_000_000) throw new Error('Choose a photo under 64 megapixels.');
    return blob;
  } finally {
    image.onload = image.onerror = null;
    URL.revokeObjectURL(url);
  }
}

// Draw the full decoded frame, never the displayed CSS box. The video is
// object-fit:contain. Mirror only here so the saved pixels match the preview.
export async function encodeVideoFrameToStrip(canvas, video, mirrorOn, animation = false) {
  const { videoWidth: width, videoHeight: height } = video;
  if (!width || !height || video.readyState < 2) throw new Error('Wait for a live camera frame.');
  const scale = animation ? Math.min(1, 1600 / Math.max(width, height)) : 1;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx || ctx.isContextLost?.()) throw new Error('Camera frame buffer unavailable. Retry or import a photo.');
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(mirrorOn ? -1 : 1, 0, 0, 1, mirrorOn ? w : 0, 0);
  ctx.drawImage(video, 0, 0, w, h);
  // First frames are also exported as stills. Only the additional GIF frames
  // use the old 1600px bound to keep the 16-frame working set manageable.
  return encodeStill(canvas, animation ? 'image/jpeg' : 'image/png', 0.94);
}

// Wait for a new presented frame after the shutter or countdown, with a
// fallback for older browsers. Never let a suspended decoder hold the roll.
export function nextCameraFrame(video) {
  if (typeof video.requestVideoFrameCallback !== 'function') {
    return withDeadline(done => requestAnimationFrame(() => done(true)), 'Camera paused. Retry when ready.', 1500);
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      video.cancelVideoFrameCallback?.(id);
      reject(new Error('Camera paused. Retry when ready.'));
    }, 1500);
    const id = video.requestVideoFrameCallback(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}
