/**
 * Fit the entire camera into the model's square. The same rectangle is used
 * for reading the mask, so portrait heads and landscape shoulders stay aligned.
 */
export function fitCamera(width, height, size) {
  const scale = size / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return { x: Math.floor((size - w) / 2), y: Math.floor((size - h) / 2), w, h };
}

/** Coordinates in the returned box are relative to the unpadded video. */
export function extractPersonBoundingBox(
  mask, width, height, previous = null, threshold = 0.35, padding = 0.10,
  _stride = 1, headroom = 0.06, frame = { x: 0, y: 0, w: width, h: height }
) {
  const { x, y, w, h } = frame;
  let left = w, top = h, right = 0, bottom = 0, count = 0;
  // Use exclusive right and bottom edges to include the last opaque pixel.
  for (let row = 0; row < h; row++) {
    const offset = (y + row) * width + x;
    for (let col = 0; col < w; col++) {
      if (mask[offset + col] >= threshold) {
        if (col < left) left = col;
        if (col >= right) right = col + 1;
        if (row < top) top = row;
        bottom = row + 1;
        count++;
      }
    }
  }
  if (count < 20) return { detected: false };
  const side = Math.round((right - left) * padding);
  const body = bottom - top;
  left = Math.max(0, (left - side) / w);
  right = Math.min(1, (right + side) / w);
  top = Math.max(0, (top - Math.round(body * (padding + headroom))) / h);
  bottom = bottom >= h - Math.max(3, Math.round(h * 0.04))
    ? 1 : Math.min(1, (bottom + Math.max(2, Math.round(body * 0.015))) / h);

  // Follow new edges immediately. Ease each contracting edge independently
  // to prevent width/height smoothing from moving the opposite edge inward.
  if (previous?.detected) {
    left = Math.min(left, 0.75 * previous.normX + 0.25 * left);
    top = Math.min(top, 0.75 * previous.normY + 0.25 * top);
    right = Math.max(right, 0.75 * (previous.normX + previous.normWidth) + 0.25 * right);
    bottom = Math.max(bottom, 0.75 * (previous.normY + previous.normHeight) + 0.25 * bottom);
  }
  return { normX: left, normY: top, normWidth: right - left, normHeight: bottom - top, detected: true };
}

export function expandVideoBoundsForPhone(bounds, {
  topPad = 0.07, sidePad = 0.05, bottomPad = 0, minWidth = 0.55, minHeight = 0.6,
} = {}) {
  if (!bounds?.detected) return bounds;
  const { normX, normY, normWidth, normHeight } = bounds;
  const w = Math.min(1, Math.max(normWidth + sidePad * 2, minWidth));
  const h = Math.min(1, Math.max(normHeight + topPad + bottomPad, minHeight));
  const x = Math.max(0, Math.min(1 - w, normX + (normWidth - w) / 2));
  const y = Math.max(0, Math.min(1 - h, normY + normHeight + bottomPad - h));
  return { normX: x, normY: y, normWidth: w, normHeight: h, detected: true };
}

/** The destination-in operation reads only alpha. RGB can stay zero. */
export function buildSmoothMaskImageData(
  values, width, height, history, target, { temporalAlpha = 0.7, lowThresh = 0.35, highThresh = 0.75 } = {}
) {
  const image = target?.width === width && target.height === height ? target : new ImageData(width, height);
  const pixels = image.data;
  const inv = 1 / Math.max(1e-4, highThresh - lowThresh);
  for (let i = 0; i < values.length; i++) {
    let confidence = values[i];
    // Confidence jumps indicate motion. Blending them lags fast hands and
    // exposes a ghost of the room where a participant used to be.
    if (temporalAlpha < 1 && Math.abs(confidence - history[i]) < 0.45) {
      confidence = history[i] + (confidence - history[i]) * temporalAlpha;
    }
    history[i] = confidence;
    const t = (confidence - lowThresh) * inv;
    pixels[i * 4 + 3] = t <= 0 ? 0 : t >= 1 ? 255 : t * t * (3 - 2 * t) * 255;
  }
  return image;
}

/** Both inputs sample the same floating-point edges. Round only the output size. */
export function cropPersonCutout(source, mask, bounds, output, frame, quality, heightLimit = Infinity) {
  const width = source.videoWidth || source.width;
  const height = source.videoHeight || source.height;
  const { normX: x, normY: y, normWidth: w, normHeight: h } = bounds;
  const scale = Math.min(1, heightLimit / (height * h));
  const outW = Math.max(1, Math.round(width * w * scale));
  const outH = Math.max(1, Math.round(height * h * scale));
  if (output.width !== outW) output.width = outW;
  if (output.height !== outH) output.height = outH;
  const ctx = output.getContext('2d');
  if (!ctx || ctx.isContextLost?.()) throw new Error('Cutout canvas unavailable');
  ctx.clearRect(0, 0, outW, outH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = quality;
  ctx.drawImage(source, x * width, y * height, w * width, h * height, 0, 0, outW, outH);
  ctx.globalCompositeOperation = 'destination-in';
  try {
    ctx.drawImage(mask, frame.x + x * frame.w, frame.y + y * frame.h,
      w * frame.w, h * frame.h, 0, 0, outW, outH);
  } finally {
    ctx.globalCompositeOperation = 'source-over';
  }
  return output;
}
