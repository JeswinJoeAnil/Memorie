// Multiple remote decoders can deliver frames in the same refresh. Collapse
// them into one paint and tag each source so unchanged cutouts can be reused.
export function createFrameScheduler(render) {
  let paint = null;
  let disposed = false;
  const videos = new Map();

  function request() {
    if (disposed || document.hidden || paint !== null) return;
    paint = requestAnimationFrame(() => {
      paint = null;
      if (!disposed && !document.hidden) render();
    });
  }

  function watch(video) {
    const native = !!(video.requestVideoFrameCallback && video.cancelVideoFrameCallback);
    let callback = null, watchdog = null, previous, previousStamp;
    const info = { frameId: 0, lastFrameAt: performance.now() };
    const readStamp = () => video.getVideoPlaybackQuality?.().totalVideoFrames || video.currentTime;
    const clearWatchdog = () => {
      if (watchdog !== null) {
        clearTimeout(watchdog);
        watchdog = null;
      }
    };
    const armWatchdog = () => {
      if (!native || disposed || document.hidden || !videos.has(video)) return;
      clearWatchdog();
      // Recover if a mobile browser throttles requestVideoFrameCallback on a
      // camera or multi-peer video stream while frames are still decoded.
      watchdog = setTimeout(() => {
        watchdog = null;
        if (disposed || document.hidden || !videos.has(video)) return;
        const stamp = readStamp();
        if (video.readyState >= 2 && video.videoWidth > 0 && !video.paused) {
          if (stamp !== previousStamp) {
            previousStamp = stamp;
            info.frameId++;
            info.lastFrameAt = performance.now();
          }
          request();
        }
        armWatchdog();
      }, 1000);
    };
    const frame = () => {
      callback = null;
      if (disposed || document.hidden || !videos.has(video)) return;
      // Older browsers get a bounded poll for new decoded frames.
      const stamp = native ? null : readStamp();
      if (native || stamp !== previous) {
        previous = stamp;
        previousStamp = native ? readStamp() : stamp;
        info.frameId++;
        info.lastFrameAt = performance.now();
        request();
      }
      start();
    };
    function start() {
      if (callback !== null || document.hidden) return;
      callback = native ? video.requestVideoFrameCallback(frame) : setTimeout(frame, 33);
      armWatchdog();
    }
    function stop() {
      clearWatchdog();
      if (callback !== null) {
        if (native) video.cancelVideoFrameCallback(callback);
        else clearTimeout(callback);
        callback = null;
      }
    }
    videos.set(video, { start, stop, info });
    start();
  }

  function visibility() {
    if (paint !== null) cancelAnimationFrame(paint);
    paint = null;
    for (const entry of videos.values()) {
      if (document.hidden) entry.stop();
      else entry.start();
    }
    request();
  }
  document.addEventListener('visibilitychange', visibility);
  return {
    request,
    sync(participants) {
      const active = new Set();
      for (const part of participants) {
        if (!part.video || part.paused) continue;
        active.add(part.video);
        if (!videos.has(part.video)) watch(part.video);
      }
      for (const [video, entry] of videos) {
        if (active.has(video)) continue;
        entry.stop();
        videos.delete(video);
      }
      request();
    },
    info(video) { return videos.get(video)?.info; },
    destroy() {
      disposed = true;
      document.removeEventListener('visibilitychange', visibility);
      if (paint !== null) cancelAnimationFrame(paint);
      for (const entry of videos.values()) entry.stop();
      videos.clear();
    },
  };
}
