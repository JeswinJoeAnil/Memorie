import { GradedPhoto } from './GradedPhoto.jsx';
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import {
  BatteryMedium,
  Camera,
  Flashlight,
  Grid2X2,
  Pause,
  RefreshCcw,
  Repeat,
  RotateCw,
  Sparkles,
  Upload,
  Video,
  Zap,
} from 'lucide-react';
import { assetPhotos } from '../constants/assets.js';
import { photoUrl, releasePhoto } from '../utils/photoSources.js';
import { importPhoto, encodeVideoFrameToStrip, nextCameraFrame } from '../utils/capture.js';
import { burstConfirmMessage, fullStripMessage, isStreamAlive, isStripFull, needsBurstConfirm } from '../utils/captureGuards.js';
import { getFormattedTimestamp } from '../utils/timestamp.js';
import { CameraOverlay } from './CameraOverlay.jsx';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function CameraBoothComponent({
  disabled,
  keepDraft,
  onDraftChange,
  onComplete,
  mode,
  setMode,
  timer,
  setTimer,
  activeFilter,
  captured,
  setCaptured,
  timestamp,
  setTimestamp,
  flashOn,
  setFlashOn,
  mirrorOn,
  setMirrorOn,
  onCapture,
  camera,
  gifMode,
  setGifMode,
  setCapturedAnimations,
}) {
  const { stream: cameraStream, request, release, error: cameraError, pending, switchCamera } = camera;
  const present = useIsPresent();
  const videoRef = useRef(null);
  const lastShot = useRef(null);
  const canvasRef = useRef(null);
  const capturedRef = useRef(captured);
  capturedRef.current = captured;

  const [streaming, setStreaming] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [shotIndex, setShotIndex] = useState(null);
  const [statusMessage, setStatusMessage] = useState('');
  useEffect(() => {
    if (cameraError) setStatusMessage('');
  }, [cameraError]);
  const [shooting, setShooting] = useState(false);
  const shootingRef = useRef(false);
  const [flashFire, setFlashFire] = useState(false);
  const [gifRecording, setGifRecording] = useState(false);
  const [gifProgress, setGifProgress] = useState(0);

  const updateTimestamp = useCallback(() => {
    setTimestamp(getFormattedTimestamp());
  }, [setTimestamp]);

  const operation = useRef(0);
  const flashTimeout = useRef(null);
  const importing = useRef(false);
  const reset = useCallback(() => {
    shootingRef.current = false;
    importing.current = false;
    setShooting(false);
    setCountdown(null);
    setShotIndex(null);
    setGifRecording(false);
    setGifProgress(0);
  }, []);
  const stopBurst = useCallback(() => {
    if (!shootingRef.current) return;
    operation.current++;
    reset();
    setStatusMessage('Capture stopped.');
  }, [reset]);

  useEffect(() => {
    const visibility = () => { if (document.hidden && !importing.current) stopBurst(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      operation.current++;
      clearTimeout(flashTimeout.current);
    };
  }, [stopBurst]);

  useEffect(() => {
    if (disabled || !present) stopBurst();
  }, [disabled, present, stopBurst]);

  // A permission grant can precede the first decoded video frame by seconds.
  useLayoutEffect(() => {
    const video = videoRef.current;
    lastShot.current = null;
    setStreaming(false);
    if (!cameraStream || !present || disabled) {
      if (!importing.current) stopBurst();
      return;
    }
    let live = true;
    const failed = () => {
      if (live) release('Camera preview interrupted. Tap Retry or import photos.');
    };
    const timeout = setTimeout(failed, 12000);
    const ready = () => {
      if (!live || !video.videoWidth || !video.videoHeight || !isStreamAlive(cameraStream)) return;
      clearTimeout(timeout);
      setStreaming(true);
      setStatusMessage('Camera ready.');
    };
    video.addEventListener('playing', ready);
    video.addEventListener('error', failed);
    video.srcObject = cameraStream;
    video.play()?.catch(failed);
    return () => {
      live = false;
      clearTimeout(timeout);
      video.removeEventListener('playing', ready);
      video.removeEventListener('error', failed);
      video.srcObject = null;
    };
  }, [cameraStream, release, stopBurst, present, disabled]);

  const signalShot = () => {
    if (flashOn && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setFlashFire(true);
      clearTimeout(flashTimeout.current);
      flashTimeout.current = setTimeout(() => setFlashFire(false), 480);
    }
    onCapture?.();
  };

  const handleFileUpload = async event => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || disabled || shootingRef.current) return;
    const room = mode - captured.length;
    if (room <= 0) return setStatusMessage(fullStripMessage(mode));
    const session = ++operation.current;
    shootingRef.current = importing.current = true;
    setShooting(true);
    setStatusMessage('Opening photos…');
    const added = [];
    let warning = '';
    try {
      for (const file of files) {
        if (added.length === room || session !== operation.current) break;
        try { added.push(await importPhoto(file)); }
        catch (err) { warning = err.message || 'Could not read a photo.'; }
      }
      if (session !== operation.current) return;
      if (added.length) {
        if (!captured.length) updateTimestamp();
        const urls = added.map(blob => photoUrl(blob));
        setCaptured(list => [...list, ...urls]);
        onCapture?.();
      }
      if (!warning && added.length < files.length) warning = 'Some files were skipped.';
      setStatusMessage(('Added ' + added.length + ' photos. ' + warning).trim());
    } finally {
      if (session === operation.current) reset();
    }
  };

  const captureClip = async (session, burst) => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const frames = [];
    const count = gifMode ? 16 : 1;
    if (gifMode) setGifRecording(true);
    for (let i = 0; i < count; i++) {
      if (operation.current !== session) return null;
      // A direct shutter should freeze the displayed frame. Demand a new one
      // for timed shots, sequences and repeated taps on the same decoded frame.
      const track = cameraStream.getVideoTracks()[0];
      if (timer || burst || gifMode || video.readyState < 3 || track?.muted || lastShot.current === video.currentTime) {
        await nextCameraFrame(video);
      }
      if (operation.current !== session) return null;
      if (!isStreamAlive(cameraStream) || track?.muted || video.paused || document.hidden) throw new Error('Camera interrupted. Retry when ready.');
      const start = performance.now();
      lastShot.current = video.currentTime;
      frames.push(await encodeVideoFrameToStrip(canvas, video, mirrorOn, i > 0));
      if (operation.current !== session) return null;
      if (gifMode) setGifProgress((i + 1) / count);
      // Encoding time counts toward the frame interval. Never queue more frames.
      if (i + 1 < count) await delay(Math.max(0, 90 - (performance.now() - start)));
    }
    setGifRecording(false);
    setGifProgress(0);
    return frames;
  };

  const runCapture = async burst => {
    if (disabled || shootingRef.current || !present) return;
    if (!streaming || !isStreamAlive(cameraStream)) {
      request();
      setStatusMessage('Waiting for the camera…');
      return;
    }
    const existing = capturedRef.current.length;
    if (!burst && isStripFull(existing, mode)) return setStatusMessage(fullStripMessage(mode));
    if (burst && needsBurstConfirm(existing) && !window.confirm(burstConfirmMessage(existing, mode))) return;
    const session = ++operation.current;
    shootingRef.current = true;
    setShooting(true);
    const photos = burst ? [] : [...capturedRef.current];
    try {
      for (let i = 0; i < (burst ? mode : 1); i++) {
        if (session !== operation.current) return;
        const slot = photos.length;
        setShotIndex(slot + 1);
        const deadline = performance.now() + timer * 1000;
        for (let t = timer; t > 0; t--) {
          setCountdown(t);
          await delay(Math.max(0, deadline - performance.now() - (t - 1) * 1000));
          if (session !== operation.current) return;
        }
        setCountdown(null);
        const clip = await captureClip(session, burst);
        if (!clip || session !== operation.current) return;
        const urls = [];
        try { for (const blob of clip) urls.push(photoUrl(blob)); }
        catch (err) { urls.forEach(releasePhoto); throw err; }
        if (slot === 0) updateTimestamp();
        const boomerang = gifMode === 'boomerang';
        const frames = boomerang ? [...urls, ...urls.slice(1, -1).reverse()] : urls;
        // Commit only complete clips. Burst replacement drops old animations
        // with the first successful shot, never on permission or encode failure.
        setCapturedAnimations(prev => {
          const next = burst && i === 0 ? {} : { ...prev };
          if (gifMode) next[slot] = { frames, boomerang };
          else delete next[slot];
          return next;
        });
        photos.push(urls[0]);
        setCaptured([...photos]);
        signalShot();
        setStatusMessage((gifMode ? 'Recorded clip ' : 'Captured photo ') + photos.length + ' of ' + mode + '.');
        if (photos.length === mode) onComplete();
        if (burst && photos.length < mode) await delay(800);
      }
    } catch (err) {
      if (session === operation.current) setStatusMessage(err.message || 'Could not capture. Retry or import photos.');
    } finally {
      if (session === operation.current) reset();
    }
  };

  const flashPortal = createPortal(
    <AnimatePresence>
      {flashFire && (
        <motion.div className="flash" initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0] }} exit={{ opacity: 0 }} transition={{ duration: 0.46 }} />
      )}
    </AnimatePresence>,
    document.body,
  );

  return (
    <>
      <motion.section className="booth-card capture-card" initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ type: 'spring' }}>
        <div className="section-title">
          <Sparkles size={18} />
          <span>Live Booth</span>
          {shooting && !importing.current && <span className="shooting-badge" aria-live="polite">● SHOOTING {shotIndex}/{mode}</span>}
        </div>
        <div className="capture-layout">
          <div className="mode-stack" role="radiogroup" aria-label="Photo count">
            <span className="mode-stack-label">Strip length</span>
            {[1, 2, 3, 4, 6].map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                className={mode === item ? 'active' : ''}
                onClick={() => { if (!shooting) { setMode(item); setStatusMessage(`Strip set to ${item} photos.`); } }}
                aria-checked={mode === item}
                disabled={shooting || disabled}
              >
                <Grid2X2 size={18} />
                <span>{item}</span>
                <span className="mode-shots-label">{item === 1 ? 'shot' : 'shots'}</span>
              </button>
            ))}
          </div>
          <div className="camera-stage">
            <video ref={videoRef} autoPlay playsInline muted className="live-video" aria-label="Live camera preview" style={{ filter: activeFilter.css, transform: mirrorOn ? 'scaleX(-1)' : 'none' }} />
            {!streaming && <GradedPhoto filter={activeFilter} src={assetPhotos[captured.length % assetPhotos.length]} className="live-video fallback-video" alt="" />}
            <CameraOverlay timestamp={timestamp} />
            <AnimatePresence mode="wait">
              {countdown && <motion.div className="countdown" role="timer" aria-live="polite" aria-atomic="true" key={countdown} initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 1.5, opacity: 0 }}>{countdown}</motion.div>}
            </AnimatePresence>
            <AnimatePresence>
              {gifRecording && (
                <motion.div
                  className="gif-recording-overlay"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  key="gif-rec"
                >
                  <div className="gif-rec-badge">
                    <span className="gif-rec-dot" />
                    <span className="gif-rec-label">REC</span>
                    <span className="gif-rec-mode">{gifMode === 'boomerang' ? 'BOOMERANG' : 'GIF'}</span>
                  </div>
                  <div className="gif-rec-progress-track">
                    <motion.div
                      className="gif-rec-progress-bar"
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: gifProgress }}
                      transition={{ duration: 0.08, ease: 'linear' }}
                    />
                  </div>
                  <div className="gif-rec-hint">Hold your pose!</div>
                </motion.div>
              )}
            </AnimatePresence>
            {cameraError && <div className="camera-error">{cameraError}</div>}
          </div>
          <div className="camera-options">
            <button type="button" disabled={shooting} className={flashOn ? 'opt-active' : ''} onClick={() => setFlashOn((v) => !v)} aria-pressed={flashOn}><Flashlight size={18} /> Flash <span>{flashOn ? 'on' : 'off'}</span></button>
            <button type="button" disabled={shooting} className={mirrorOn ? 'opt-active' : ''} onClick={() => setMirrorOn((v) => !v)} aria-pressed={mirrorOn}><RefreshCcw size={18} /> Mirror <span>{mirrorOn ? 'on' : 'off'}</span></button>
            <button
              type="button"
              disabled={shooting}
              className={timer > 0 ? 'opt-active' : ''}
              onClick={() => {
                const options = [0, 2, 3, 5, 10];
                const next = options[(options.indexOf(timer) + 1) % options.length];
                setTimer(next);
                setStatusMessage(next === 0 ? 'Timer turned off.' : `Timer set to ${next} seconds.`);
              }}
            >
              <BatteryMedium size={18} /> Timer <span>{timer === 0 ? 'off' : `${timer}s`}</span>
            </button>
            <button
              type="button"
              disabled={shooting}
              className={gifMode ? 'opt-active gif-mode-btn' : 'gif-mode-btn'}
              onClick={() => {
                const modes = [null, 'gif', 'boomerang'];
                const next = modes[(modes.indexOf(gifMode) + 1) % modes.length];
                setGifMode(next);
                if (!next) setStatusMessage('GIF mode off — capturing photos.');
                else if (next === 'gif') setStatusMessage('GIF mode on — captures a looping clip.');
                else setStatusMessage('Boomerang mode — captures a bouncing clip.');
              }}
            >
              {gifMode === 'boomerang' ? <Repeat size={18} /> : <Video size={18} />}
              {!gifMode ? 'GIF' : gifMode === 'gif' ? 'GIF' : 'Boomerang'}
              <span>{gifMode || 'off'}</span>
            </button>
            <button type="button" onClick={() => { if (!shooting) { setCaptured((list) => list.slice(0, -1)); setCapturedAnimations(prev => { const next = { ...prev }; delete next[captured.length - 1]; return next; }); setStatusMessage('Removed the latest photo.'); } }} disabled={shooting || captured.length === 0}><RotateCw size={18} /> Retake <span>{captured.length}</span></button>
          </div>
        </div>
        {statusMessage && (
          <div className="accessible-status" role="status" aria-live="polite">
            {statusMessage}
          </div>
        )}
        <div className="capture-actions">
          {!shooting ? (
            <>
              {cameraError ? (
                <div className="camera-status-bar camera-status-bar--error" role="alert">
                  <span className="camera-status-dot camera-status-dot--error" />
                  <span>{cameraError}</span>
                  <button type="button" className="pill-button" onClick={() => request()} style={{ marginLeft: 8 }}>Retry</button>
                </div>
              ) : !streaming && (
                <div className="camera-status-bar" role="status">
                  <span className="camera-status-dot" />
                  <span>{pending || cameraStream ? 'Starting camera…' : 'camera off · tap capture to start'}</span>
                </div>
              )}
              <div className="capture-btn-row">
                <div className="capture-btn-wrapper">
                  <button type="button" className="shutter-large burst-button" disabled={disabled || pending} onClick={() => runCapture(true)}><Zap size={22} /> Burst Mode</button>
                  <span className="capture-hint">Takes all {mode} shots in a row</span>
                </div>
                <div className="capture-btn-wrapper">
                  <button type="button" className="shutter-large" disabled={disabled || pending} onClick={() => runCapture(false)}><Camera size={24} /> Capture Shot</button>
                  <span className="capture-hint">One photo at a time</span>
                </div>
              </div>
              <div className="secondary-actions" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px' }}>
                <button type="button" className="pill-button" onClick={() => { if (captured.length === 0) return; const ok = window.confirm(`Clear all ${captured.length} photos? This cannot be undone.`); if (!ok) return; setCaptured([]); setCapturedAnimations({}); setStatusMessage('Roll cleared.'); }} disabled={shooting || captured.length === 0}>Clear roll</button>
                {switchCamera && <button type="button" className="pill-button" onClick={switchCamera}>Switch camera</button>}
                {cameraStream && <button type="button" className="pill-button" onClick={() => { release(); setStatusMessage('Camera off.'); }}>Camera off</button>}
                <button type="button" disabled={disabled} className="pill-button import-btn" onClick={() => document.getElementById('booth-file-upload').click()} aria-controls="booth-file-upload">
                  <Upload size={16} /> Import
                </button>
                <input type="file" id="booth-file-upload" className="sr-only" disabled={disabled || shooting} multiple accept="image/jpeg,image/png,image/webp,image/avif" onChange={handleFileUpload} aria-label="Import photos" />
              </div>
            </>
          ) : (
            <button type="button" className="shutter-large stop-button" onClick={stopBurst}><Pause size={22} /> Stop</button>
          )}
        </div>
        <label className="draft-choice">
          <input type="checkbox" checked={keepDraft} onChange={onDraftChange} disabled={disabled || shooting} />
          Save stills and edits on this device
        </label>
        <a href="#templates" className="vibe-link"><Sparkles size={16} /> Choose Your Vibe</a>
        <canvas ref={canvasRef} hidden />
      </motion.section>
      {flashPortal}
    </>
  );
}

export const CameraBooth = memo(CameraBoothComponent);
