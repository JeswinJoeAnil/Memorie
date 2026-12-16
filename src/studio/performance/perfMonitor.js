const LEVELS = ['performance', 'balanced', 'high'];

/** Profile the actual work. A camera delivering 15 fps is not by itself slow. */
export class PerfMonitor {
  constructor({ tier, onChange } = {}) {
    this.preferred = tier;
    this.tier = tier;
    this.onChange = onChange;
    this.reset();
  }

  reset() {
    this.frames = this.fps = this.avgRenderMs = 0;
    this.lastSample = this.previous = null;
    this.slow = this.fast = 0;
  }

  record(start, end) {
    // Ignore gaps when there was no new video or the tab was hidden.
    if (this.previous != null && start - this.previous > 1000) this.reset();
    this.previous = end;
    this.lastSample ??= start;
    const dt = end - start;
    this.avgRenderMs = this.frames || this.fps ? this.avgRenderMs * 0.9 + dt * 0.1 : dt;
    this.frames++;
    const elapsed = end - this.lastSample;
    if (elapsed < 1000) return;
    this.fps = Math.round(this.frames * 1000 / elapsed);
    this.frames = 0;
    this.lastSample = end;

    const heavy = this.avgRenderMs > 24 || (this.avgRenderMs > 16 && this.fps < 22);
    this.slow = heavy ? this.slow + 1 : 0;
    this.fast = this.avgRenderMs < 11 && this.fps >= 20 ? this.fast + 1 : 0;
    const current = LEVELS.indexOf(this.tier);
    const next = this.slow >= 4 ? Math.max(0, current - 1)
      : this.fast >= 12 ? Math.min(LEVELS.indexOf(this.preferred), current + 1) : current;
    if (current !== next) {
      this.tier = LEVELS[next];
      this.slow = this.fast = 0;
      this.onChange?.(this.tier);
    }
  }

  snapshot() {
    return { fps: this.fps, avgRenderMs: Math.round(this.avgRenderMs * 10) / 10 };
  }
}
