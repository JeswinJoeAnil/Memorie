import { afterEach, describe, expect, it, vi } from 'vitest';
import { cameraMessage, openCamera } from '../hooks/useBoothCamera.js';
import { encodeVideoFrameToStrip, importPhoto, nextCameraFrame } from './capture.js';
import { photoUrl, releasePhoto, rollUrls } from './photoSources.js';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('camera negotiation', () => {
  it('requests supported ideals, never audio and retries constraint failures once', async () => {
    const getUserMedia = vi.fn().mockRejectedValueOnce({ name: 'OverconstrainedError' }).mockResolvedValueOnce('stream');
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, getSupportedConstraints: () => ({ width: true }) } });
    await expect(openCamera()).resolves.toBe('stream');
    expect(getUserMedia.mock.calls).toEqual([[{ audio: false, video: { width: { ideal: 1920 } } }], [{ audio: false, video: true }]]);
  });

  it.each(['NotAllowedError', 'NotFoundError', 'NotReadableError'])('does not reprompt on %s', async name => {
    const getUserMedia = vi.fn().mockRejectedValue({ name });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    await expect(openCamera()).rejects.toMatchObject({ name });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(cameraMessage(name)).toMatch(/retry|import/i);
  });

  it('cancels a stalled frame callback', async () => {
    vi.useFakeTimers();
    const video = { requestVideoFrameCallback: () => 1, cancelVideoFrameCallback: vi.fn() };
    const pending = expect(nextCameraFrame(video)).rejects.toThrow('paused');
    await vi.advanceTimersByTimeAsync(1501);
    await pending;
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(1);
  });
});

describe('roll integrity', () => {
  it('preserves source dimensions, resets mirroring and surfaces null encodes', async () => {
    const video = { videoWidth: 2160, videoHeight: 3840, readyState: 4 };
    const context = { setTransform: vi.fn(), drawImage: vi.fn() };
    const canvas = { getContext: () => context, toBlob: (cb, type) => cb(new Blob(['pixels'], { type })) };
    expect((await encodeVideoFrameToStrip(canvas, video, true)).type).toBe('image/png');
    expect(context.setTransform).toHaveBeenCalledWith(-1, 0, 0, 1, 2160, 0);
    expect(context.drawImage).toHaveBeenCalledWith(video, 0, 0, 2160, 3840);
    canvas.toBlob = cb => cb(null);
    await expect(encodeVideoFrameToStrip(canvas, video, false)).rejects.toThrow('encode');
    expect(context.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, 0);
  });
  it('rejects unsupported and oversized imports before decode', async () => {
    await expect(importPhoto({ type: 'image/svg+xml' })).rejects.toThrow('JPEG');
    await expect(importPhoto({ type: 'image/jpeg', size: 25 * 1024 ** 2 })).rejects.toThrow('24 MB');
  });
  it('deduplicates shared frames and releases each URL exactly once', () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:photo', revokeObjectURL });
    const photo = photoUrl(new Blob());
    const roll = rollUrls([photo], { 0: { frames: [photo, 'blob:other', photo] } });
    expect(roll.size).toBe(2);
    for (const url of [...roll, photo]) releasePhoto(url);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});
