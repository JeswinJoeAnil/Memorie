import { domToCanvas } from 'modern-screenshot';
import { decodePhoto, gradePhoto, hasGrade } from './gradePhoto.js';

export function exportSize(width, height, gif = false) {
  if (!(width > 0 && height > 0)) throw new Error('Strip preview is unavailable.');
  const scale = Math.min((gif ? 600 : 900) / width, (gif ? 2000 : 3500) / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale };
}

export function fitPhoto(width, height, slotWidth, slotHeight, contain) {
  const factor = (contain ? Math.min : Math.max)(slotWidth / width, slotHeight / height);
  return { width: width * factor, height: height * factor };
}

function canvasFor({ width, height }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || ctx.isContextLost?.()) throw new Error('Not enough memory to render this strip.');
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

// Read the unscaled layout once. The display's outer scale and the device pixel
// ratio never enter the exported composition. Both templates use center origins.
function matrix(transform) {
  const { a, b, c, d, e, f } = new DOMMatrix(transform === 'none' ? undefined : transform);
  return [a, b, c, d, e, f];
}

function measureSlot(img) {
  const slot = img.parentElement;
  const box = getComputedStyle(slot);
  const photo = getComputedStyle(img);
  const width = parseFloat(box.width);
  const height = parseFloat(box.height);
  const border = parseFloat(box.borderLeftWidth);
  const custom = slot.classList.contains('custom-template-slot');
  let clipPolygon = null;
  if (slot.dataset.clipPolygon) {
    try { clipPolygon = JSON.parse(slot.dataset.clipPolygon); } catch { clipPolygon = null; }
  }
  return {
    slot, custom, index: Number(img.dataset.photoIndex), z: Number(box.zIndex) || 0,
    x: (custom ? parseFloat(box.left) : slot.offsetLeft) + width / 2,
    y: (custom ? parseFloat(box.top) : slot.offsetTop) + height / 2,
    width, height, border, radius: parseFloat(box.borderRadius) || 0,
    clipPolygon,
    transform: matrix(box.transform), imageTransform: matrix(img.style.transform || photo.transform),
    contain: photo.objectFit === 'contain',
  };
}

// Use the DOM only for the static artwork (fonts, tape, stickers, vector
// doodles and CSS lens effects). Never serialize photo pixels to
// SVG, flatten their alpha to JPEG, or use a 640px preview as an export source.
async function artwork(element, width, height, scale, layer, signal) {
  let failed = false;
  const background = layer === 'background';
  const canvas = await domToCanvas(element, {
    width, height, scale: scale + 1e-7, timeout: 12000,
    style: {
      transform: 'none', margin: '0', boxShadow: 'none', outline: 'none',
      filter: 'none', position: 'relative', ...(!background && { background: 'transparent' }),
    },
    fetch: { placeholderImage: () => { failed = true; return ''; } },
    filter(node) {
      if (background) return Boolean(node.matches?.('.result-meta') || node.nodeType === 3);
      if (layer !== 'sharedTrim' && node.matches?.('.photo-slots')) return false;
      if (layer === 'vignette') return false;
      return !node.matches?.('.selection-frame, .deco-handle, .deco-corner, .custom-template-slot, .custom-template-overlay, .result-meta, [data-photo-index], [data-clip-size]');
    },
    onCloneEachNode(node) {
      if (node.classList?.contains('photo-slot')) {
        node.style.background = 'transparent';
        node.style.outline = 'none';
      }
      if (node.classList?.contains('active-deco')) {
        node.style.outline = 'none';
        if (!node.classList.contains('drag-sticker') || node.dataset.stickerShadow !== 'true') {
          node.style.boxShadow = 'none';
        }
      }
    },
    onCloneNode(node) {
      // Keep the ::before vignette on the foreground only.
      if (background || layer === 'marks') node.removeAttribute('class');
    },
  });
  if (failed || !canvas.getContext('2d') || signal?.aborted) {
    canvas.width = 0;
    signal?.throwIfAborted?.();
    throw new Error('A template or sticker could not be rendered.');
  }
  return canvas;
}

function overlaps(slots) {
  const boxes = slots.map(({ slot }) => slot.getBoundingClientRect());
  // A subpixel intersection of rounded bounding boxes does not cover artwork.
  return boxes.some((box, i) => boxes.slice(i + 1).some(other =>
    box.left + 0.5 < other.right && box.right > other.left + 0.5 && box.top + 0.5 < other.bottom && box.bottom > other.top + 0.5));
}

async function paintTemplate(canvas, strip, template, width, height, scale, signal) {
  const ctx = canvas.getContext('2d');
  const image = await decodePhoto(template, signal);
  const radius = parseFloat(getComputedStyle(strip).borderRadius);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  clipRect(ctx, canvas.width, canvas.height, radius * scale);
  ctx.drawImage(image, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height);
  ctx.restore();
  if (strip.querySelector('.drag-sticker, .doodle-overlay polyline[points]')) {
    const marks = await artwork(strip, width, height, scale, 'marks', signal);
    ctx.drawImage(marks, 0, 0);
    marks.width = 0;
  }
}

function clipRect(ctx, width, height, radius) {
  ctx.beginPath();
  if (radius > 0 && ctx.roundRect) ctx.roundRect(-width / 2, -height / 2, width, height, radius);
  else ctx.rect(-width / 2, -height / 2, width, height);
  ctx.clip();
}

async function paintSlot(ctx, slot, source, filter, scale, signal) {
  const { x, y, width, height, border, radius, imageTransform } = slot;
  const w = width - 2 * border;
  const h = height - 2 * border;
  const photo = await decodePhoto(source, signal);
  const fit = fitPhoto(photo.naturalWidth, photo.naturalHeight, w, h, slot.contain);
  const zoom = Math.max(Math.hypot(...imageTransform.slice(0, 2)), Math.hypot(...imageTransform.slice(2, 4)));
  const stretch = Math.max(Math.hypot(...slot.transform.slice(0, 2)), Math.hypot(...slot.transform.slice(2, 4)));
  const edge = Math.max(1600, Math.ceil(Math.max(fit.width, fit.height) * zoom * stretch * scale));
  const graded = hasGrade(filter) ? await gradePhoto(photo, filter, edge, signal) : null;
  ctx.save();
  try {
    ctx.scale(scale, scale);
    ctx.translate(x, y);
    ctx.transform(...slot.transform);
    if (Array.isArray(slot.clipPolygon) && slot.clipPolygon.length >= 3) {
      ctx.beginPath();
      slot.clipPolygon.forEach(([px, py], i) => {
        const cx = -width / 2 + px * width;
        const cy = -height / 2 + py * height;
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.closePath();
      ctx.clip();
    } else {
      clipRect(ctx, width, height, radius);
    }
    if (slot.slot.classList.contains('photo-slot')) {
      ctx.fillStyle = '#111';
      ctx.fillRect(-width / 2, -height / 2, width, height);
    }
    ctx.save();
    clipRect(ctx, w, h, Math.max(0, radius - border));
    ctx.transform(...imageTransform);
    clipRect(ctx, w, h, slot.slot.classList.contains('photo-slot') ? 8 : 0);
    if (slot.slot.classList.contains('photo-slot')) {
      ctx.fillStyle = '#000';
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    ctx.drawImage(graded || photo, -fit.width / 2, -fit.height / 2, fit.width, fit.height);
    ctx.restore();
    if (slot.trim) ctx.drawImage(slot.trim, -width / 2, -height / 2, width, height);
  } finally {
    ctx.restore();
    if (graded) graded.width = 0;
  }
}

export async function createStripRenderer({ photos, filter, stripElement, type, animations = {}, signal }) {
  if (!stripElement) throw new Error('Strip preview is unavailable.');
  await document.fonts?.ready;
  for (const img of stripElement.querySelectorAll('img[data-clip-size]')) {
    if (!img.complete) await img.decode();
  }
  signal?.throwIfAborted?.();
  const style = getComputedStyle(stripElement);
  const width = parseFloat(style.width);
  const height = parseFloat(style.height);
  const size = exportSize(width, height, type === 'gif');
  const slots = Array.from(stripElement.querySelectorAll('[data-photo-index]'), measureSlot)
    .sort((a, b) => a.z - b.z);
  if (slots.length !== photos.length || !slots.length) throw new Error('Strip photos changed. Please try again.');
  const template = stripElement.querySelector('.custom-template-overlay')?.src;
  const separateTrim = !template && overlaps(slots);
  const allocated = [];
  function keep(canvas) {
    allocated.push(canvas);
    return canvas;
  }
  function dispose(except) {
    for (const canvas of allocated) if (canvas !== except) canvas.width = 0;
  }

  try {
    const output = canvasFor(size);
    keep(output.canvas);
    const layers = [];
    const animated = type === 'gif';
    let target = animated ? canvasFor(size) : output;
    if (animated) layers.push(keep(target.canvas));
    if (type === 'jpg') {
      target.fillStyle = '#fff';
      target.fillRect(0, 0, size.width, size.height);
    }
    const base = await artwork(stripElement, width, height, size.scale, 'background', signal);
    target.drawImage(base, 0, 0, size.width, size.height);
    base.width = 0;
    // Each uninterrupted run of static photos needs just one backing surface.
    // Keeping them in paint order also handles overlapping, dragged slots.
    for (const slot of slots) {
      signal?.throwIfAborted?.();
      if (separateTrim && slot.slot.classList.contains('photo-slot')) {
        slot.trim = keep(await artwork(slot.slot, slot.width, slot.height, size.scale, 'trim', signal));
      }
      const frames = animations[slot.index]?.frames;
      if (animated && frames?.length) {
        layers.push({ slot, frames });
        target = null;
      } else {
        if (!target) {
          target = canvasFor(size);
          layers.push(keep(target.canvas));
        }
        await paintSlot(target, slot, photos[slot.index], filter, size.scale, signal);
        if (slot.trim) slot.trim.width = 0;
      }
    }
    const layer = template ? 'vignette' : separateTrim ? 'foreground' : 'sharedTrim';
    const top = keep(await artwork(stripElement, width, height, size.scale, layer, signal));
    if (template) await paintTemplate(top, stripElement, template, width, height, size.scale, signal);
    if (width !== parseFloat(style.width) || height !== parseFloat(style.height) ||
        template !== stripElement.querySelector('.custom-template-overlay')?.src) {
      throw new Error('The strip layout changed during export. Please try again.');
    }
    return {
      dispose,
      async render(frame = 0) {
        signal?.throwIfAborted?.();
        if (animated) output.clearRect(0, 0, size.width, size.height);
        for (const layer of layers) {
          if (layer.frames) {
            await paintSlot(output, layer.slot, layer.frames[frame % layer.frames.length], filter, size.scale, signal);
          } else output.drawImage(layer, 0, 0);
        }
        output.drawImage(top, 0, 0, size.width, size.height);
        if (output.isContextLost?.()) throw new Error('Canvas memory was lost. Please try again.');
        return output.canvas;
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

export async function renderExport(options) {
  const renderer = await createStripRenderer(options);
  let result;
  try {
    result = await renderer.render();
    return result;
  } finally {
    renderer.dispose(result);
  }
}
