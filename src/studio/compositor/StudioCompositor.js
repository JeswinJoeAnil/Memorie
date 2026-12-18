import { encodeStudioPhoto } from '../capture/encodeStudioPhoto.js';
import { drawStudioBackground, releaseBackground } from './backgroundRenderer.js';
import { normalizePersonCutout } from './personNormalizer.js';
import { segmentationManager } from '../segmentation/segmentationManager.js';
import { getDefaultParticipantTransform } from './participantLayout.js';

export const COMPOSITE_WIDTH = 1280;
export const COMPOSITE_HEIGHT = 720;

// Print camera windows directly when the room selects the split-frame layout.
function drawWindows(ctx, participants, width, height) {
  ctx.fillStyle = '#f5ebdd';
  ctx.fillRect(0, 0, width, height);
  const gap = Math.round(width * 0.016);
  const columns = Math.min(2, Math.max(1, participants.length));
  const rows = Math.max(1, Math.ceil(participants.length / columns));
  const w = (width - gap * (columns + 1)) / columns;
  const h = (height - gap * (rows + 1)) / rows;
  participants.forEach(({ video, mirror, paused }, i) => {
    const x = gap + (i % columns) * (w + gap);
    const y = gap + Math.floor(i / columns) * (h + gap);
    ctx.fillStyle = '#412939';
    ctx.fillRect(x, y, w, h);
    if (paused || !video?.videoWidth || video.readyState < 2) return;
    const scale = Math.max(w / video.videoWidth, h / video.videoHeight);
    const sw = w / scale, sh = h / scale;
    ctx.save();
    ctx.translate(mirror ? x + w : x, y);
    if (mirror) ctx.scale(-1, 1);
    ctx.drawImage(video, (video.videoWidth - sw) / 2, (video.videoHeight - sh) / 2, sw, sh, 0, 0, w, h);
    ctx.restore();
  });
}

// Pre-rendered soft shadow sprite (drawn once, stamped per person)
let _shadowSprite = null;
function getShadowSprite() {
  if (_shadowSprite) return _shadowSprite;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(128, 32, 4, 128, 32, 124);
    g.addColorStop(0, 'rgba(0,0,0,0.42)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.18)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    // Elliptical squash via scale
    ctx.save();
    ctx.translate(128, 32);
    ctx.scale(1, 0.25);
    ctx.translate(-128, -128);
    ctx.fillRect(0, 0, 256, 256);
    ctx.restore();
  }
  _shadowSprite = c;
  return c;
}


export function cameraReady({ video, paused, lastFrameAt }, { maxStaleMs = 2000, allowMuted = false } = {}) {
  if (paused || !video?.videoWidth || !video.videoHeight || video.readyState < 2 || video.paused) return false;
  if (lastFrameAt != null && performance.now() - lastFrameAt > maxStaleMs) return false;
  const track = video.srcObject?.getVideoTracks?.()[0];
  return !track || (track.readyState === 'live' && track.enabled && (allowMuted || !track.muted));
}

// Snapshot all sources before running the first inference. A slow model should
// never cause the last participant to be photographed several frames later.
function freezeSource(video) {
  const source = document.createElement('canvas');
  source.width = video.videoWidth;
  source.height = video.videoHeight;
  const ctx = source.getContext('2d', { alpha: false });
  if (!ctx || ctx.isContextLost?.()) throw new Error('Camera snapshot unavailable');
  ctx.drawImage(video, 0, 0);
  return source;
}

export class StudioCompositor {
  constructor(canvas, onInvalidate) {
    this.canvas = canvas;
    this.onInvalidate = onInvalidate;
    this.setQualityFlags();
    this.setCompositeSize(COMPOSITE_WIDTH, COMPOSITE_HEIGHT);
  }

  setCompositeSize(width, height) {
    this.sceneW = width;
    this.sceneH = height;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
  }

  _drawCutout(ctx, cutout, drawX, drawY, drawWidth, drawHeight, baselineY = 1.0) {
    if (baselineY >= 0.96 || !cutout?.width || !cutout?.height) {
      ctx.drawImage(cutout, drawX, drawY, drawWidth, drawHeight);
      return;
    }
    if (!this._fadeCanvas) {
      this._fadeCanvas = document.createElement('canvas');
    }
    if (!this._fadeCtx || this._fadeCanvas.width !== cutout.width || this._fadeCanvas.height !== cutout.height) {
      this._fadeCanvas.width = cutout.width;
      this._fadeCanvas.height = cutout.height;
      this._fadeCtx = this._fadeCanvas.getContext('2d');
    }
    const fCtx = this._fadeCtx;
    if (!fCtx) {
      ctx.drawImage(cutout, drawX, drawY, drawWidth, drawHeight);
      return;
    }
    const w = cutout.width;
    const h = cutout.height;
    fCtx.clearRect(0, 0, w, h);
    fCtx.globalCompositeOperation = 'source-over';
    fCtx.drawImage(cutout, 0, 0);
    fCtx.globalCompositeOperation = 'destination-in';
    const grad = fCtx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(0.86, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    fCtx.fillStyle = grad;
    fCtx.fillRect(0, 0, w, h);
    fCtx.globalCompositeOperation = 'source-over';
    ctx.drawImage(this._fadeCanvas, drawX, drawY, drawWidth, drawHeight);
  }

  setQualityFlags({ enableGlow = true, enableShadows = true } = {}) {
    this.enableGlow = enableGlow;
    this.enableShadows = enableShadows;
  }

  /**
   * Draws a soft, elliptical contact shadow under the participant's feet.
   * Uses a pre-rendered sprite: no per-frame gradient allocation.
   */
  drawContactShadow(ctx, centerX, floorY, personWidth) {
    const shadowW = Math.max(56, personWidth * 0.7);
    const shadowH = shadowW * 0.22;
    try {
      ctx.drawImage(
        getShadowSprite(),
        Math.round(centerX - shadowW / 2),
        Math.round(floorY - shadowH / 2),
        Math.round(shadowW),
        Math.round(shadowH)
      );
    } catch { }
  }

  /**
   * Draws a placeholder silhouette while a participant's camera or model loads.
   */
  drawLoadingSilhouette(ctx, drawX, drawY, width, height) {
    ctx.save();
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';

    // Head
    ctx.beginPath();
    ctx.ellipse(
      drawX + width / 2,
      drawY + height * 0.22,
      width * 0.22,
      width * 0.22,
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();

    // Torso / Body
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(
        drawX + width * 0.22,
        drawY + height * 0.32,
        width * 0.56,
        height * 0.55,
        12
      );
    } else {
      ctx.rect(drawX + width * 0.22, drawY + height * 0.32, width * 0.56, height * 0.55);
    }
    ctx.fill();
    ctx.restore();
  }


  drawScene(ctx, { background, sceneParticipants, split }, width, height, photos = null) {
    const photo = !!photos;
    if (!ctx || ctx.isContextLost?.()) throw new Error('Studio canvas unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = photo ? 'high' : 'low';
    if (split) {
      drawWindows(ctx, sceneParticipants, width, height);
      return;
    }

    const count = sceneParticipants.length;
    const next = photo ? null : segmentationManager.nextParticipant(sceneParticipants, performance.now());
    const layers = [];
    drawStudioBackground(ctx, background, width, height, {
      enableGlow: photo || this.enableGlow, onInvalidate: this.onInvalidate, photo,
    });
    for (let i = 0; i < count; i++) {
      const part = sceneParticipants[i];
      let cutout = null;
      if (photo) {
        cutout = photos[i];
      } else if (cameraReady(part, { maxStaleMs: 6000, allowMuted: part.isSelf })) {
        const result = segmentationManager.processParticipant(part.peerId, part.video, count,
          part.peerId === next, part.frameId);
        cutout = result.cutout;
      }
      const metrics = normalizePersonCutout({
        cutoutCanvas: cutout,
        transform: part.transform ?? getDefaultParticipantTransform(i, count),
        sceneWidth: width, sceneHeight: height, totalCount: count,
      });
      layers.push({ mirror: part.mirror, cutout, ...metrics });
    }
    layers.sort((a, b) => a.zIndex - b.zIndex);
    if (photo || this.enableShadows) {
      for (const layer of layers) {
        if (layer.baselineY < 0.96) {
          this.drawContactShadow(ctx, layer.centerX, layer.floorY, layer.drawWidth);
        }
      }
    }
    for (const { cutout, mirror, centerX, drawX, drawY, drawWidth, drawHeight, baselineY } of layers) {
      ctx.save();
      try {
        if (mirror) {
          ctx.translate(centerX * 2, 0);
          ctx.scale(-1, 1);
        }
        if (cutout) this._drawCutout(ctx, cutout, drawX, drawY, drawWidth, drawHeight, baselineY);
        else if (!photo) this.drawLoadingSilhouette(ctx, drawX, drawY, drawWidth, drawHeight);
        else throw new Error('Participant unavailable');
      } finally {
        ctx.restore();
      }
    }
  }

  renderFrame(scene) {
    // A single synchronous canvas pass. The browser presents after JS yields.
    this.drawScene(this.ctx, scene, this.sceneW, this.sceneH);
  }

  async captureHD({ targetWidth = 1920, targetHeight = 1080, ...scene }) {
    if (!scene.sceneParticipants.length || !scene.sceneParticipants.every(cameraReady)) {
      throw new Error('A camera is unavailable');
    }
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const frozen = [], cutouts = [];
    try {
      if (!scene.split) {
        for (const part of scene.sceneParticipants) frozen.push(freezeSource(part.video));
        for (let i = 0; i < frozen.length; i++) {
          const { cutout } = await segmentationManager.processHighQuality(scene.sceneParticipants[i].peerId, frozen[i]);
          cutouts.push(cutout);
          frozen[i].width = 0;
        }
      }
      const ctx = canvas.getContext('2d', { alpha: false });
      this.drawScene(ctx, scene, targetWidth, targetHeight, cutouts);
      return await encodeStudioPhoto(canvas);
    } finally {
      for (const source of frozen) source.width = 0;
      for (const cutout of cutouts) cutout.width = 0;
      canvas.width = 0;
    }
  }

  destroy() {
    releaseBackground();
    if (this._fadeCanvas) this._fadeCanvas.width = 0;
    this.canvas.width = 0;
    this.ctx = null;
  }
}
