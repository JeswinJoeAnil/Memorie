import { afterEach, describe, it, expect, vi } from 'vitest';
import { createFrameScheduler } from './frameScheduler.js';
import { PerfMonitor } from './perfMonitor.js';
import { SegmentationManager } from '../segmentation/segmentationManager.js';
import { buildSmoothMaskImageData, extractPersonBoundingBox, fitCamera } from '../segmentation/maskProcessor.js';
import { executeCaptureSequence } from '../capture/studioCapture.js';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Studio graphics', () => {
  it('does not crop the source into the square model or count padding as body', () => {
    const portrait = fitCamera(720, 1280, 256);
    expect(portrait).toEqual({ x: 56, y: 0, w: 144, h: 256 });
    expect(fitCamera(1280, 720, 256)).toEqual({ x: 0, y: 56, w: 256, h: 144 });
    const mask = new Float32Array(256 * 256);
    for (let y = 0; y < 256; y++) mask.fill(1, y * 256, y * 256 + 56);
    const bounds = () => extractPersonBoundingBox(mask, 256, 256, null, .35, 0, 1, 0, portrait);
    expect(bounds().detected).toBe(false);
    mask.fill(1);
    expect(bounds()).toMatchObject({ normX: 0, normY: 0, normWidth: 1, normHeight: 1, detected: true });
  });

  it('reuses alpha storage, eases noise and clears high-motion pixels immediately', () => {
    const image = { data: new Uint8ClampedArray(12), width: 3, height: 1 };
    const history = new Float32Array([0, .5, 1]);
    expect(buildSmoothMaskImageData([1, .6, 0], 3, 1, history, image, { temporalAlpha: .5 })).toBe(image);
    expect(image.data[3]).toBe(255);
    expect(image.data[7]).toBeCloseTo(128, -1);
    expect(image.data[11]).toBe(0);
  });

  it('ignores a late native model and closes it after leaving', async () => {
    const manager = new SegmentationManager();
    const close = vi.fn();
    let finish;
    manager.loadModel = () => new Promise(resolve => { finish = resolve; });
    const init = manager.init();
    manager.destroy();
    finish({ segmenter: { close } });
    expect(await init).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(manager.isReady).toBe(false);
  });

  it('coalesces video callbacks and cancels detached sources', () => {
    vi.useFakeTimers();
    const render = vi.fn();
    const scheduler = createFrameScheduler(render);
    const video = { requestVideoFrameCallback: vi.fn(() => 1), cancelVideoFrameCallback: vi.fn() };
    scheduler.sync([{ video }, { video }]);
    scheduler.request();
    expect(video.requestVideoFrameCallback).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(20);
    expect(render).toHaveBeenCalledTimes(1);
    scheduler.sync([]);
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(1);
    scheduler.destroy();
    vi.advanceTimersByTime(100);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('only downgrades under sustained pressure and recovers after a longer interval', () => {
    const change = vi.fn();
    const monitor = new PerfMonitor({ tier: 'high', onChange: change });
    let now = 0;
    function sample(ms, cost) {
      for (let t = 0; t < ms; t += 40) {
        monitor.record(now, now + cost);
        now += 40;
      }
    }
    sample(3000, 30);
    expect(change).not.toHaveBeenCalled();
    sample(2000, 30);
    expect(monitor.tier).toBe('balanced');
    sample(6000, 3);
    expect(monitor.tier).toBe('balanced');
    sample(9000, 3);
    expect(monitor.tier).toBe('high');
  });

  it('refuses to silently deliver an incomplete take after the roster changes', async () => {
    const captureHD = vi.fn();
    const getSceneParticipants = vi.fn().mockReturnValueOnce([{ peerId: 'a' }, { peerId: 'b' }])
      .mockReturnValue([{ peerId: 'a' }]);
    await expect(executeCaptureSequence({ getSceneParticipants, totalShots: 1,
      timerSec: 0, compositorEngine: { captureHD } })).rejects.toThrow('changed');
    expect(captureHD).not.toHaveBeenCalled();
  });

  it('recovers via watchdog when requestVideoFrameCallback stalls on a live video', () => {
    vi.useFakeTimers();
    const render = vi.fn();
    const scheduler = createFrameScheduler(render);
    let frames = 1;
    const video = {
      readyState: 2,
      videoWidth: 640,
      paused: false,
      currentTime: 0.1,
      getVideoPlaybackQuality: () => ({ totalVideoFrames: frames }),
      requestVideoFrameCallback: vi.fn(() => 1),
      cancelVideoFrameCallback: vi.fn(),
    };
    scheduler.sync([{ video }]);
    vi.advanceTimersByTime(50);
    expect(render).toHaveBeenCalledTimes(1);
    frames = 5;
    vi.advanceTimersByTime(1000);
    expect(scheduler.info(video).frameId).toBe(1);
    expect(render).toHaveBeenCalledTimes(2);
    scheduler.destroy();
  });

  it('retries undetected participants on the same frameId and retains ready cutouts in 3-peer sessions', () => {
    vi.useFakeTimers();
    const manager = new SegmentationManager();
    manager.isReady = true;
    const stream = {};
    const video = { srcObject: stream, videoWidth: 640, videoHeight: 480, readyState: 2 };
    // Simulate a stalled initial frameId=0 that returned undetected.
    manager.participantState.set('p1', {
      input: { width: 144 },
      mask: { width: 0 },
      cutout: { width: 100, height: 100 },
      stream,
      width: 640,
      height: 480,
      frameId: 0,
      lastInferenceFrame: 0,
      lastSegmentTime: 0,
      maskTime: 0,
      status: 'undetected',
    });
    expect(manager.nextParticipant([{ peerId: 'p1', video, frameId: 0 }], 100)).toBeNull();
    expect(manager.nextParticipant([{ peerId: 'p1', video, frameId: 0 }], 1000)).toBe('p1');

    // Simulate a ready cutout in a 3-peer session staying valid past 650ms.
    const entry = manager.participantState.get('p1');
    entry.status = 'ready';
    entry.maskTime = 0;
    entry.cutoutFrame = 1;
    vi.setSystemTime(900);
    const result = manager.processParticipant('p1', video, 3, false, 1);
    expect(result.status).toBe('ready');
    expect(result.cutout).toBe(entry.cutout);
  });
});
