import { useCallback, useEffect, useRef, useState } from 'react';
import { isStreamAlive } from '../utils/captureGuards.js';

export async function openCamera(deviceId, stillWanted = () => true) {
  const media = navigator.mediaDevices;
  if (!media?.getUserMedia) throw new DOMException('Camera unavailable', 'NotSupportedError');
  const supported = media.getSupportedConstraints?.();
  const constraints = {
    width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 },
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'user' } }),
  };
  for (const key of Object.keys(constraints)) {
    if (supported && !supported[key]) delete constraints[key];
  }
  try {
    return await media.getUserMedia({ video: constraints, audio: false });
  } catch (err) {
    // Avoid a second prompt after a denial or a request that outlived its owner.
    if (!stillWanted() || !['TypeError', 'OverconstrainedError', 'ConstraintNotSatisfiedError'].includes(err.name)) throw err;
    return media.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : true, audio: false });
  }
}

export function cameraMessage(name) {
  if (['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(name)) return 'Camera permission denied. Allow camera access and retry, or import photos.';
  if (['NotFoundError', 'DevicesNotFoundError'].includes(name)) return 'No camera found. Connect a camera or import photos.';
  if (['NotReadableError', 'TrackStartError'].includes(name)) return 'Camera unavailable. Close other apps using it and retry.';
  if (name === 'NotSupportedError') return 'Camera access is unavailable here. Open the booth over HTTPS or import photos.';
  return 'Could not start the camera. Retry or import photos.';
}

const stop = stream => stream?.getTracks().forEach(track => track.stop());

export function useBoothCamera(active, studioOpen) {
  const inStudio = useRef(studioOpen);
  inStudio.current = studioOpen;
  const owner = useRef({ sequence: 0, stream: null, pending: false, device: null, resume: false });
  const [stream, setStream] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [devices, setDevices] = useState([]);

  const release = useCallback((message = '') => {
    const state = owner.current;
    state.sequence++;
    clearTimeout(state.timeout);
    state.pending = false;
    const previous = state.stream;
    state.stream = null;
    stop(previous);
    setStream(null);
    setPending(false);
    setError(message);
  }, []);

  const request = useCallback(async device => {
    const state = owner.current;
    if (!active || inStudio.current || state.pending || document.hidden || (!device && isStreamAlive(state.stream))) return;
    // Some mobile browsers cannot open a second camera until the first stops.
    release();
    const sequence = state.sequence;
    const current = () => sequence === state.sequence;
    state.pending = true;
    setPending(true);
    state.timeout = setTimeout(() => {
      if (current()) release('Camera start timed out. Check permissions and retry.');
    }, 20000);
    let next;
    try {
      next = await openCamera(device, current);
      if (!current()) return stop(next);
      if (!isStreamAlive(next) || document.hidden) {
        stop(next);
        release('Camera interrupted. Retry when ready.');
        return;
      }
      clearTimeout(state.timeout);
      state.pending = false;
      state.stream = next;
      const [track] = next.getVideoTracks();
      state.device = track.getSettings?.().deviceId;
      setStream(next);
      setPending(false);
    } catch (err) {
      if (current()) {
        stop(next);
        release(cameraMessage(err.name));
      }
    }
  }, [active, release]);

  useEffect(() => {
    if (!stream) return;
    const [track] = stream.getVideoTracks();
    const expired = () => {
      if (owner.current.stream === stream) release('Camera disconnected. Reconnect and retry.');
    };
    const media = navigator.mediaDevices;
    const update = async () => {
      if (!isStreamAlive(stream)) return expired();
      try {
        const list = await media.enumerateDevices();
        if (owner.current.stream === stream) setDevices(list.filter(d => d.kind === 'videoinput' && d.deviceId));
      } catch { /* A single default camera still works without enumeration. */ }
    };
    update();
    media.addEventListener?.('devicechange', update);
    track.addEventListener('ended', expired);
    stream.addEventListener?.('inactive', expired);
    if (!isStreamAlive(stream)) expired();
    return () => {
      track.removeEventListener('ended', expired);
      stream.removeEventListener?.('inactive', expired);
      media.removeEventListener?.('devicechange', update);
    };
  }, [stream, release]);

  useEffect(() => {
    const state = owner.current;
    if (!active) {
      state.resume = false;
      release();
      return;
    }
    const suspend = () => {
      if (state.stream) {
        state.resume = true;
        release();
      }
    };
    const restore = () => {
      if (state.resume && !inStudio.current && !document.hidden) {
        state.resume = false;
        request(state.device);
      }
    };
    const visibility = () => document.hidden ? suspend() : restore();
    const hide = () => { suspend(); release(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
      state.sequence++;
      clearTimeout(state.timeout);
      stop(state.stream);
      state.stream = null;
      state.pending = false;
    };
  }, [active, request, release]);

  useEffect(() => {
    const state = owner.current;
    if (studioOpen && state.pending) release();
    if (!studioOpen && active && state.resume && !document.hidden) {
      state.resume = false;
      request(state.device);
    }
  }, [studioOpen, active, request, release]);

  // Once Studio owns a cloned track, release the original so Pause can
  // actually idle the sensor. Resume the solo camera on return to the booth.
  const handOff = useCallback(() => {
    owner.current.resume = true;
    release();
  }, [release]);

  const switchCamera = devices.length > 1 && stream ? () => {
    const index = devices.findIndex(d => d.deviceId === owner.current.device);
    request(devices[(index + 1) % devices.length].deviceId);
  } : null;
  return { stream, error, request, pending, release, switchCamera, handOff };
}
