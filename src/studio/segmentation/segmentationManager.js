import { startVisionWorker } from './visionWorkerClient.js';
import {
  buildSmoothMaskImageData, cropPersonCutout, expandVideoBoundsForPhone,
  extractPersonBoundingBox, fitCamera,
} from './maskProcessor.js';
import { detectDeviceTier, getTierConfig, intervalForCountAndTier } from '../performance/deviceTier.js';

const PHOTO_INPUT = 256;
const MODEL_TIMEOUT_MS = 30000;

function createBuffers(size) {
  const input = document.createElement('canvas');
  input.width = input.height = size;
  const mask = document.createElement('canvas');
  const cutout = document.createElement('canvas');
  return {
    input, mask, cutout, inputCtx: input.getContext('2d', { alpha: false }),
    maskCtx: mask.getContext('2d'), status: 'loading', lastSegmentTime: -Infinity, errors: 0,
  };
}

function releaseBuffers(entry, keepCutout = false) {
  entry.input.width = entry.mask.width = 0;
  if (!keepCutout) entry.cutout.width = 0;
}

function closeSegmenter(segmenter) {
  try { segmenter?.close(); } catch { /* Already lost graphics context. */ }
}

export class SegmentationManager {
  constructor() {
    this.participantState = new Map();
    this.tier = detectDeviceTier();
    this.config = getTierConfig(this.tier);
    this.lastTimestampMs = 0;
    this._segDurEMA = 0;
    this.isReady = false;
    this.initFailed = false;
  }

  setTier(tier) {
    if (!tier || tier === this.tier) return;
    this.tier = tier;
    this.config = getTierConfig(tier);
    this.clearParticipants();
  }

  getTier() { return this.tier; }

  getStats() {
    return {
      backend: this.backend, tier: this.tier,
      avgSegMs: Math.round(this._segDurEMA * 10) / 10,
      participants: this.participantState.size, ready: this.isReady,
    };
  }

  getIntervalForCount(count) {
    return intervalForCountAndTier(count, this.config);
  }

  async loadModel(signal, cpuOnly) {
    if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' &&
        typeof createImageBitmap !== 'undefined') {
      try { return await startVisionWorker(signal, cpuOnly, this.config.segInputSize); }
      catch { /* Module workers, SIMD or WebGL can be blocked independently. */ }
    }
    if (signal.aborted) return null;
    const runtime = await import('./visionRuntime.js');
    // Avoid expensive synchronous GPU compilation on the UI thread.
    return signal.aborted ? null : runtime.createSegmenter(signal, true);
  }

  init(cpuOnly = false) {
    if (this.isReady) return Promise.resolve(true);
    if (this.initPromise) return this.initPromise;
    const controller = new AbortController();
    this.controller = controller;
    this.initFailed = false;
    const { signal } = controller;
    const timeout = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
    const cancelled = new Promise(resolve => {
      signal.addEventListener('abort', () => resolve(false), { once: true });
    });
    const load = this.loadModel(signal, cpuOnly)
      .then(result => {
        // Native compilation may complete after timeout, room exit or retry.
        if (signal.aborted || !result) {
          closeSegmenter(result?.segmenter);
          return false;
        }
        this.segmenter = result.segmenter;
        this.backend = result.backend;
        return true;
      })
      .catch(() => false);
    this.initPromise = Promise.race([load, cancelled]).then(ready => {
      clearTimeout(timeout);
      if (this.controller !== controller) return false;
      this.initPromise = null;
      this.isReady = ready;
      this.initFailed = !ready;
      return ready;
    });
    return this.initPromise;
  }

  getStatus(id) {
    if (this.initFailed) return 'error';
    if (!this.isReady) return 'loading';
    return this.participantState.get(id)?.status || 'idle';
  }

  // At most one inference in flight for the preview. The longest waiting source
  // wins, even when several cameras deliver frames at the same instant.
  nextParticipant(participants, now) {
    if (!this.isReady || this.pendingPreview || this.pendingPhoto) return null;
    const interval = this.getIntervalForCount(participants.length);
    let earliest = Infinity, candidate = null;
    for (const part of participants) {
      if (part.paused || !part.video?.videoWidth || part.video.readyState < 2) continue;
      const entry = this.participantState.get(part.peerId);
      const previous = entry?.lastSegmentTime ?? -Infinity;
      // Avoid stalling forever on frameId 0 or a dark initial frame: only skip
      // unchanged frames once the participant has a valid ready cutout.
      if (entry && entry.status === 'ready' && entry.lastInferenceFrame === part.frameId && part.frameId != null) continue;
      if (entry && entry.status !== 'ready' && entry.lastInferenceFrame === part.frameId && part.frameId != null &&
          now - previous < Math.max(interval * 2, 500)) continue;
      if (now - previous >= interval && previous < earliest) {
        candidate = part.peerId;
        earliest = previous;
      }
    }
    return candidate;
  }

  processParticipant(peerId, video, count, allowInference = true, frameId) {
    if (!this.isReady) return { status: this.getStatus(peerId) };
    const now = performance.now();
    let entry = this.participantState.get(peerId);
    if (!entry || entry.stream !== video.srcObject || entry.width !== video.videoWidth ||
        entry.height !== video.videoHeight) {
      this.removeParticipant(peerId);
      entry = createBuffers(this.config.segInputSize);
      entry.stream = video.srcObject;
      entry.width = video.videoWidth;
      entry.height = video.videoHeight;
      this.participantState.set(peerId, entry);
    }
    const interval = this.getIntervalForCount(count);
    if (allowInference && !this.pendingPreview && !this.pendingPhoto && now - entry.lastSegmentTime >= interval) {
      entry.lastSegmentTime = now;
      entry.lastInferenceFrame = frameId;
      const complete = () => {
        entry.cutoutFrame = null;
        // Measure mask freshness from completion time, not inference start time.
        entry.maskTime = performance.now();
        entry.errors = 0;
        entry.status = entry.bounds?.detected ? 'ready' : 'undetected';
      };
      const fail = () => {
        entry.errors++;
        entry.status = entry.errors >= 3 ? 'error' : 'loading';
        entry.lastSegmentTime += entry.errors >= 3 ? 1000 : 0;
        entry.bounds = null;
      };
      try {
        const task = this._segmentMediapipe(entry, video, now, false);
        if (task) {
          this.pendingPreview = task;
          task.then(complete, fail).finally(() => {
            if (this.pendingPreview === task) this.pendingPreview = null;
          });
        } else complete();
      } catch { fail(); }
    }
    // With 3-4 participants sharing one worker on mobile, round-robin refresh
    // exceeds 500ms; retain the last valid cutout until its next turn.
    const maxStale = Math.max(interval * Math.max(1, count) * 3, 2500);
    if (entry.status !== 'ready' || now - entry.maskTime > maxStale) {
      return { status: entry.status === 'ready' ? 'loading' : entry.status };
    }
    if (frameId == null || entry.cutoutFrame !== frameId) {
      try {
        cropPersonCutout(video, entry.mask, entry.bounds, entry.cutout, entry.frame,
          this.config.smoothingQuality, this.config.compositeHeight);
        entry.cutoutFrame = frameId;
      } catch {
        entry.status = 'error';
        return { status: 'error' };
      }
    }
    return { cutout: entry.cutout, bounds: entry.bounds, status: entry.status };
  }

  _segmentMediapipe(entry, source, now, photo) {
    const size = entry.input.width;
    const frame = fitCamera(source.videoWidth || source.width, source.videoHeight || source.height, size);
    const ctx = entry.inputCtx;
    if (!ctx || !entry.maskCtx || ctx.isContextLost?.() || entry.maskCtx.isContextLost?.()) {
      throw new Error('Segmentation canvas unavailable');
    }
    ctx.imageSmoothingQuality = photo ? 'high' : 'low';
    // Black letterbox bars have no camera pixels. Clear on every orientation change.
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(source, frame.x, frame.y, frame.w, frame.h);

    // A single segmenter serves all peers, so its clock must also be global.
    this.lastTimestampMs = Math.max(this.lastTimestampMs + 1, Math.round(now));
    const applyMask = ({ width, height, values }) => {
      if (!entry.input.width) return; // A peer left or the tier changed.
      if (!width || !height || values.length !== width * height) throw new Error('Invalid mask');
      if (!entry.history || entry.mask.width !== width || entry.mask.height !== height) {
        entry.mask.width = width;
        entry.mask.height = height;
        entry.history = new Float32Array(values.length);
        entry.rawBounds = null;
      }
      const fx = Math.max(0, Math.min(width - 1, Math.round(frame.x * width / size)));
      const fy = Math.max(0, Math.min(height - 1, Math.round(frame.y * height / size)));
      entry.frame = {
        x: fx,
        y: fy,
        w: Math.max(1, Math.min(width - fx, Math.round(frame.w * width / size))),
        h: Math.max(1, Math.min(height - fy, Math.round(frame.h * height / size))),
      };
      entry.image = buildSmoothMaskImageData(values, width, height, entry.history, entry.image, {
        temporalAlpha: photo || !entry.rawBounds?.detected ? 1 : this.config.temporalAlpha,
        lowThresh: this.config.maskThresholdLow, highThresh: this.config.maskThresholdHigh,
      });
      entry.rawBounds = extractPersonBoundingBox(entry.history, width, height, entry.rawBounds,
        this.config.maskThresholdLow, 0.08, 1, 0.03, entry.frame);
      entry.bounds = expandVideoBoundsForPhone(entry.rawBounds, {
        topPad: 0.03, sidePad: 0.04, minWidth: 0.4, minHeight: 0.4,
      });
      if (entry.bounds.detected) entry.maskCtx.putImageData(entry.image, 0, 0);
      const duration = performance.now() - now;
      this._segDurEMA = this._segDurEMA ? this._segDurEMA * 0.9 + duration * 0.1 : duration;
    };
    if (this.segmenter.infer) return this.segmenter.infer(entry.input).then(applyMask);
    let completed = false;
    this.segmenter.segmentForVideo(entry.input, this.lastTimestampMs, result => {
      const mask = result.confidenceMasks?.[0];
      if (!mask) return;
      applyMask({ width: mask.width, height: mask.height, values: mask.getAsFloat32Array() });
      completed = true;
    });
    if (!completed) throw new Error('No segmentation result');
  }

  /** Every shot gets independent buffers and a fresh mask of its frozen source. */
  async processHighQuality(peerId, source) {
    if (!this.isReady) throw new Error('Cutouts unavailable');
    const entry = createBuffers(PHOTO_INPUT);
    let keep = false;
    const segmenter = this.segmenter;
    this.pendingPhoto = true;
    try {
      await this._segmentMediapipe(entry, source, performance.now(), true);
      if (segmenter !== this.segmenter) throw new Error('Room closed');
      if (!entry.bounds?.detected) throw new Error('Person missing from shot');
      cropPersonCutout(source, entry.mask, entry.bounds, entry.cutout, entry.frame, 'high');
      keep = true;
      return { cutout: entry.cutout, bounds: entry.bounds, status: 'ready' };
    } finally {
      if (segmenter === this.segmenter) this.pendingPhoto = false;
      releaseBuffers(entry, keep);
    }
  }

  removeParticipant(peerId) {
    const entry = this.participantState.get(peerId);
    if (entry) releaseBuffers(entry);
    this.participantState.delete(peerId);
  }

  clearParticipants() {
    for (const entry of this.participantState.values()) releaseBuffers(entry);
    this.participantState.clear();
  }

  destroy() {
    this.controller?.abort();
    this.controller = null;
    this.clearParticipants();
    closeSegmenter(this.segmenter);
    this.pendingPreview = null;
    this.pendingPhoto = false;
    this.segmenter = null;
    this.isReady = false;
    this.initPromise = null;
    this.initFailed = false;
    this.lastTimestampMs = 0;
    this._segDurEMA = 0;
  }
}

export const segmentationManager = new SegmentationManager();
