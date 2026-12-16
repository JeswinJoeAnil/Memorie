import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

function setup(behavior) {
  const terminate = vi.fn();
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
  vi.stubGlobal('OffscreenCanvas', class { convertToBlob() {} });
  vi.stubGlobal('Worker', class {
    terminate = terminate;
    postMessage(message, transfer) { behavior(this, message, transfer); }
  });
  const canvas = {
    toBlob: vi.fn((done, type) => done(new Blob(['original'], { type }))),
  };
  return { canvas, terminate, bitmap };
}

describe('still encoding', () => {
  it('transfers one bitmap and disposes an idle encoder', async () => {
    vi.useFakeTimers();
    const output = new Blob(['photo'], { type: 'image/png' });
    const { canvas, terminate, bitmap } = setup((worker, message, transfer) => {
      expect(message.bitmap).toBe(bitmap);
      expect(transfer).toEqual([bitmap]);
      worker.onmessage({ data: output });
    });
    const { encodeStill } = await import('./encodeStill.js');
    expect(await encodeStill(canvas)).toBe(output);
    expect(canvas.toBlob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(8100);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('keeps the source canvas usable when worker setup fails', async () => {
    const { canvas, terminate, bitmap } = setup(() => { throw Error('Unsupported'); });
    const { encodeStill } = await import('./encodeStill.js');
    expect((await encodeStill(canvas, 'image/jpeg', 0.94)).type).toBe('image/jpeg');
    expect(bitmap.close).toHaveBeenCalledOnce();
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.94);
    expect(terminate).toHaveBeenCalledOnce();
  });

  it('never replaces an in-flight callback and recovers from a lost worker', async () => {
    vi.useFakeTimers();
    const { canvas, terminate } = setup(() => {});
    const { encodeStill } = await import('./encodeStill.js');
    const pending = encodeStill(canvas);
    expect((await encodeStill(canvas, 'image/jpeg')).type).toBe('image/jpeg');
    await vi.advanceTimersByTimeAsync(5001);
    expect((await pending).type).toBe('image/png');
    expect(canvas.toBlob).toHaveBeenCalledTimes(2);
    expect(terminate).toHaveBeenCalledOnce();
  });
});
