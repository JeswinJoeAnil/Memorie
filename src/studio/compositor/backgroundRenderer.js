// One preview layer and its source. An HD still is painted directly on its
// own canvas, so there is no long-lived copy of an uploaded background.
let scene;
let image;
let imageUrl;

export function invalidateBackgroundCache() {
  if (scene) scene.canvas.width = 0;
  scene = null;
}

export function releaseBackground() {
  invalidateBackgroundCache();
  if (image) image.onload = image.onerror = null;
  image = null;
  imageUrl = null;
}

function loadImage(url, invalidate) {
  if (url !== imageUrl) {
    releaseBackground();
    imageUrl = url;
    if (url) {
      image = new Image();
      image.decoding = 'async';
      image.onload = image.onerror = () => {
        invalidateBackgroundCache();
        invalidate?.();
      };
      image.src = url;
    }
  }
  return image;
}

export function backgroundStatus(background) {
  const url = background?.customImageUrl;
  if (!url) return 'ready';
  if (imageUrl !== url || !image?.complete) return 'loading';
  return image.naturalWidth ? 'ready' : 'error';
}

function paintScene(ctx, background, width, height, enableGlow, source) {
  if (source?.complete && source.naturalWidth > 0) {
    const scale = Math.max(width / source.naturalWidth, height / source.naturalHeight);
    const w = source.naturalWidth * scale, h = source.naturalHeight * scale;
    ctx.drawImage(source, (width - w) / 2, (height - h) / 2, w, h);
    return;
  }

  // 2. Preset Gradient Background
  const defaultGrad = ['#2d1b4e', '#1a0a2e', '#0d0520'];
  const gradientColors =
    background && Array.isArray(background.gradient) && background.gradient.length > 0
      ? background.gradient
      : defaultGrad;

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  gradientColors.forEach((color, i) => {
    grad.addColorStop(i / (gradientColors.length - 1), color);
  });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // 3. Ambient Lighting (skipped entirely on performance tier)
  if (enableGlow !== false && background?.ambientGlow) {
    background.ambientGlow.forEach((glow) => {
      const gx = glow.x * width;
      const gy = glow.y * height;
      const radius = (glow.radius / 800) * width;
      if (radius <= 0) return;
      const gRad = ctx.createRadialGradient(gx, gy, 0, gx, gy, radius);
      gRad.addColorStop(0, glow.color);
      gRad.addColorStop(1, 'transparent');
      ctx.fillStyle = gRad;
      ctx.fillRect(0, 0, width, height);
    });
  }

  // 4. Studio Floor Plane
  const floorColor = background?.floorColor || 'rgba(192, 132, 252, 0.06)';
  const floorGrad = ctx.createLinearGradient(0, height * 0.62, 0, height);
  floorGrad.addColorStop(0, 'transparent');
  floorGrad.addColorStop(1, floorColor);
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, 0, width, height);
}


export function drawStudioBackground(ctx, background, width, height, opts = {}) {
  const enableGlow = opts.enableGlow !== false;
  if (opts.photo) {
    if (backgroundStatus(background) !== 'ready') throw new Error('Studio background unavailable');
    paintScene(ctx, background, width, height, enableGlow, background?.customImageUrl ? image : null);
    return;
  }
  const source = loadImage(background?.customImageUrl, opts.onInvalidate);
  // Reference identity is intentional. Two different JPEG data URLs can
  // share both header and byte count, and hashing them every frame is costly.
  if (scene?.background !== background || scene?.width !== width || scene?.height !== height ||
      scene?.enableGlow !== enableGlow) {
    invalidateBackgroundCache();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const layer = canvas.getContext('2d');
    if (!layer) return paintScene(ctx, background, width, height, enableGlow, source);
    paintScene(layer, background, width, height, enableGlow, source);
    scene = { background, width, height, enableGlow, canvas };
  }
  ctx.drawImage(scene.canvas, 0, 0);
}
