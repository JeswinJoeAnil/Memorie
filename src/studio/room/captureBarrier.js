// Keep cameras connected until all devices have frozen their final frame.
// Only an acknowledgement crosses the data channel, never a source photo.
// A slow, sleeping or disconnected participant cannot block the editor.
export class CaptureBarrier {
  constructor(timestamp, members, hostId) {
    this.timestamp = timestamp;
    this.pending = new Set(members);
    this.hostId = hostId;
  }

  acknowledge(id) {
    this.pending.delete(id);
    if (!this.pending.size) this.release();
  }

  wait() {
    if (!this.pending.size) return;
    if (!this.promise) {
      this.promise = new Promise(resolve => {
        this.resolve = resolve;
        this.timer = setTimeout(() => this.release(), this.hostId ? 5500 : 5000);
      });
    }
    return this.promise;
  }

  release() {
    clearTimeout(this.timer);
    this.pending.clear();
    this.resolve?.();
  }
}
