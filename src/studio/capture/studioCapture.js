/**
 * Studio Capture Coordinator
 * Coordinates synchronized multi-shot photo sequences across remote clients.
 * Captures high-resolution, flattened group photos tailored for the photo strip layout.
 */

export function computeCaptureTimestamps(
  totalShots = 4,
  timerSec = 3,
  startTimeMs = Date.now()
) {
  const firstCaptureAt = startTimeMs + (timerSec > 0 ? timerSec * 1000 : 0);
  const shotIntervalMs = 1600;

  return Array.from({ length: totalShots }, (_, i) => {
    return firstCaptureAt + i * (timerSec > 0 ? timerSec * 1000 + shotIntervalMs : shotIntervalMs);
  });
}


function sleepUntil(targetMs, signal) {
  if (signal?.aborted) return Promise.reject(new Error('Capture cancelled'));
  const delay = targetMs - Date.now();
  if (delay <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, delay);
    function cancel() {
      clearTimeout(id);
      reject(new Error('Capture cancelled'));
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

export async function executeCaptureSequence({
  totalShots = 4,
  timerSec = 3,
  captureTimestamps = [],
  compositorEngine,
  split,
  background,
  getSceneParticipants,
  onCountdown = () => {},
  onFlash = () => {},
  onShotIndex = () => {},
  signal,
}) {
  const roster = getSceneParticipants().map(p => p.peerId);
  const shots = [];
  const fallback = computeCaptureTimestamps(totalShots, timerSec);
  try {
    for (let shot = 0; shot < totalShots; shot++) {
      const captureAt = captureTimestamps[shot] ?? fallback[shot];
      await sleepUntil(captureAt - timerSec * 1000, signal);
      onShotIndex(shot + 1);
      for (let sec = timerSec; sec > 0; sec--) {
        if (Date.now() >= captureAt - (sec - 1) * 1000) continue;
        onCountdown(sec);
        await sleepUntil(captureAt - (sec - 1) * 1000, signal);
      }
      onCountdown(null);
      const sceneParticipants = getSceneParticipants();
      if (signal?.aborted || Date.now() - captureAt > 1000 ||
          roster.length !== sceneParticipants.length ||
          sceneParticipants.some((p, i) => p.peerId !== roster[i])) {
        throw new Error('The synchronized shot changed or expired');
      }
      onFlash();
      // Preview tier and video downscaling never determine the output size.
      const photo = await compositorEngine.captureHD({
        background, split, sceneParticipants, targetWidth: 1920, targetHeight: 1080,
      });
      if (!photo || signal?.aborted) throw new Error('Incomplete take');
      shots.push(photo);
    }
    return shots;
  } finally {
    onCountdown(null);
    onShotIndex(null);
  }
}
