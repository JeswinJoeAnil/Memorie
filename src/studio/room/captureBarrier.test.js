import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureBarrier } from './captureBarrier.js';

describe('capture completion handshake', () => {
  afterEach(() => vi.useRealTimers());

  it('remembers early acknowledgements and ignores duplicates and strangers', async () => {
    vi.useFakeTimers();
    const barrier = new CaptureBarrier(123, ['one', 'two'], null);
    barrier.acknowledge('two');
    const done = vi.fn();
    const waiting = barrier.wait().then(done);
    barrier.acknowledge('two');
    barrier.acknowledge('three');
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    barrier.acknowledge('one');
    await waiting;
    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('unblocks a slow peer and cancels cleanly on user exit', async () => {
    vi.useFakeTimers();
    const barrier = new CaptureBarrier(123, ['host'], 'host');
    const waiting = barrier.wait();
    vi.advanceTimersByTime(5500);
    await waiting;
    expect(barrier.pending.size).toBe(0);
    const next = new CaptureBarrier(124, ['host'], 'host');
    const cancelled = next.wait();
    next.release();
    await cancelled;
    expect(vi.getTimerCount()).toBe(0);
  });
});
