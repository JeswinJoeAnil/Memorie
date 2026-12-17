import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  Timer,
  Camera,
  Check,
  Flashlight,
  Grid2X2,
  Image as ImageIcon,
  RefreshCcw,
  Sliders,
  Upload,
  Users,
} from 'lucide-react';
import { cameraReady } from '../../studio/compositor/StudioCompositor.js';
import { segmentationManager } from '../../studio/segmentation/segmentationManager.js';
import { backgroundStatus } from '../../studio/compositor/backgroundRenderer.js';
import { useStudioRenderer } from '../../studio/performance/useStudioRenderer.js';
import { encodeStudioBackground } from '../../studio/capture/encodeStudioPhoto.js';
import { STUDIO_BACKGROUNDS } from '../../constants/studioAssets.js';
import { activeMembers, sortMembersByJoinOrder } from '../../studio/room/roomState.js';
import {
  constrainParticipantPosition,
  getDefaultParticipantTransform,
} from '../../studio/compositor/participantLayout.js';
import {
  computeCaptureTimestamps,
  executeCaptureSequence,
} from '../../studio/capture/studioCapture.js';
import {
  createShutterMessage,
  PROTOCOL_TYPES,
} from '../../studio/room/roomProtocol.js';

import { InviteButton } from './StudioReview.jsx';
import './studioSession.css';

const RESOLUTION_OPTIONS = [
  { id: '1080p', label: '1080p (Full HD)', desc: 'Highest photo detail & crisp resolution', width: 1920, height: 1080 },
  { id: '720p', label: '720p (HD)', desc: 'Balanced sharpness & smooth motion', width: 1280, height: 720 },
  { id: '480p', label: '480p (SD)', desc: 'Fastest performance & low latency', width: 854, height: 480 },
];

const POSES = ['Look at each other', 'Swap expressions', 'Pose for an album cover', 'Give your biggest smile'];
const SHOW_DEBUG = import.meta.env.DEV;

// Stable refs avoid restarting playback on every room update.
const StudioVideo = memo(function StudioVideo({ peerId, stream, attach }) {
  const ref = useRef(null);
  useEffect(() => attach(peerId, stream, ref.current), [peerId, stream, attach]);
  return <video ref={ref} style={{ width: 320, height: 240 }} autoPlay playsInline muted disablePictureInPicture />;
});

function StudioRoomComponent({
  isHost,
  roomCode,
  connectionError,
  roomState,
  selfPeerId,
  participants,
  localStream,
  broadcast,
  onData,
  onLeave,
  onCaptureComplete,
  selectedResolution,
  setSelectedResolution,
  updateSelfParticipant,
  updateHostSettings,
}) {
  const [localCustomBgUrl, setLocalCustomBgUrl] = useState(null);
  const [countdown, setCountdown] = useState(null);
  const [flashFire, setFlashFire] = useState(false);
  const [showBgPicker, setShowBgPicker] = useState(false);
  const [showQualityControls, setShowQualityControls] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [shotIndex, setShotIndex] = useState(null);
  const [streamTick, setStreamTick] = useState(0);
  const compositorCanvasRef = useRef(null);
  const videoElementsRef = useRef(new Map());
  const fileInputRef = useRef(null);
  const captureRef = useRef(null);
  const flashTimer = useRef(null);
  const uploadRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [decodeBlocked, setDecodeBlocked] = useState(false);
  const pendingPosition = useRef(null);
  const lastPositionSent = useRef(0);
  const dragRef = useRef(null);
  const isCancelledRef = useRef(false);

  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const split = roomState?.layout === 'windows';

  const customBgUrl = roomState?.customBgUrl ?? localCustomBgUrl ?? null;

  const background = useMemo(() => {
    const bgId = roomState?.backgroundId || 'wine-velvet';
    return STUDIO_BACKGROUNDS.find((b) => b.id === bgId) || STUDIO_BACKGROUNDS[0];
  }, [roomState?.backgroundId]);

  const timer = roomState?.timer ?? 3;
  const shotCount = roomState?.shots ?? 3;

  const selfMember = useMemo(
    () => roomState?.members?.find((m) => m.peerId === selfPeerId),
    [roomState?.members, selfPeerId]
  );

  const resuming = !paused && !!selfMember?.paused;
  const mirrorOn = selfMember?.mirror ?? true;
  const flashOn = selfMember?.flash ?? true;

  const sortedMembers = useMemo(
    () => sortMembersByJoinOrder(activeMembers(roomState?.members || [])),
    [roomState?.members]
  );

  const pausedPeers = sortedMembers.filter(m => m.peerId !== selfPeerId && m.paused);

  const sceneParticipants = useMemo(() => {
    return sortedMembers.map((m) => ({
      peerId: m.peerId,
      name: m.displayName,
      video: videoElementsRef.current.get(m.peerId) || null,
      mirror: m.mirror,
      flash: m.flash,
      transform: m.transform,
      paused: m.peerId === selfPeerId ? paused : !!m.paused,
      mediaState: m.mediaState,
      connectionState: m.connectionState,
      joinedAt: m.joinedAt,
      isSelf: m.peerId === selfPeerId,
    }));
  }, [sortedMembers, selfPeerId, streamTick, paused]);

  const activeBackground = useMemo(() => customBgUrl
    ? { customImageUrl: customBgUrl } : background, [customBgUrl, background]);

  const { engineRef: compositorEngineRef, sceneRef: sceneParticipantsRef,
    perfSnap, perfTier, selectTier, modelState, retryCutouts } = useStudioRenderer({
    canvas: compositorCanvasRef, background: activeBackground, split, sceneParticipants, showDebug, setError,
  });

  // On return, peers still see us as paused until our camera is playing
  // and this device can process another synchronized take.
  useEffect(() => {
    if (!resuming || (!split && modelState !== 'ready')) return;
    const video = videoElementsRef.current.get(selfPeerId);
    if (!video) return;
    const announce = () => updateSelfParticipant({ paused: false });
    if (video.readyState >= 2 && !video.paused) {
      announce();
      return;
    }
    video.addEventListener('playing', announce, { once: true });
    return () => video.removeEventListener('playing', announce);
  }, [resuming, split, modelState, selfPeerId, streamTick, updateSelfParticipant]);

  const resumeDecoding = useCallback(() => {
    setDecodeBlocked(false);
    for (const video of videoElementsRef.current.values()) {
      if (video.paused) video.play().catch(() => setDecodeBlocked(true));
    }
  }, []);

  useEffect(() => {
    isCancelledRef.current = false;
    const visibility = () => {
      if (document.hidden) captureRef.current?.abort();
      else resumeDecoding();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      isCancelledRef.current = true;
      document.removeEventListener('visibilitychange', visibility);
      captureRef.current?.abort();
      clearTimeout(flashTimer.current);
      uploadRef.current?.abort();
    };
  }, [resumeDecoding]);

  const attachVideo = useCallback((peerId, stream, el) => {
    const map = videoElementsRef.current;
    map.set(peerId, el);
    el.srcObject = stream;
    let attached = true;
    el.play().catch(() => { if (attached) setDecodeBlocked(true); });
    setStreamTick(t => t + 1);
    return () => {
      attached = false;
      el.srcObject = null;
      if (map.get(peerId) === el) map.delete(peerId);
      segmentationManager.removeParticipant(peerId);
      if (!isCancelledRef.current) setStreamTick(t => t + 1);
    };
  }, []);

  const allVideoSources = useMemo(() => {
    const sources = [];
    if (localStream && selfPeerId) {
      sources.push({ peerId: selfPeerId, stream: localStream });
    }
    participants.forEach((p) => {
      if (p.stream) sources.push({ peerId: p.peerId, stream: p.stream });
    });
    return sources;
  }, [localStream, selfPeerId, participants]);

  const handleResolutionChange = useCallback(
    (opt) => {
      setSelectedResolution(opt.id);
      if (localStream) {
        const videoTrack = localStream.getVideoTracks()?.[0];
        if (videoTrack?.applyConstraints) {
          videoTrack
            .applyConstraints({
              width: { ideal: opt.width },
              height: { ideal: opt.height },
            })
            .catch((err) => console.warn('Camera resolution notice:', err));
        }
      }
    },
    [localStream, setSelectedResolution]
  );

  const handleBackgroundChange = useCallback(
    (bg) => {
      uploadRef.current?.abort();
      setUploading(false);
      setError('');
      setLocalCustomBgUrl(null);
      setShowBgPicker(false);
      if (isHost) {
        updateHostSettings({ backgroundId: bg.id, customBgUrl: null });
      }
    },
    [isHost, updateHostSettings]
  );

  const handleCustomImageUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !isHost) return;

    // Pre-decode guard: reject oversized files before decoding (OOM protection)
    const MAX_FILE_SIZE = 8 * 1024 * 1024; // 8 MB
    if (file.size > MAX_FILE_SIZE) {
      setError('Choose a background smaller than 8 MB.');
      e.target.value = '';
      return;
    }

    // Validate file type: only raster image formats accepted, no SVG
    const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('Choose a JPEG, PNG or WebP background.');
      e.target.value = '';
      return;
    }

    uploadRef.current?.abort();
    const controller = new AbortController();
    uploadRef.current = controller;
    setUploading(true);
    e.target.value = '';
    const objectUrl = URL.createObjectURL(file);
    const canvas = document.createElement('canvas');
    try {
      const img = new Image();
      img.src = objectUrl;
      await img.decode();
      if (controller.signal.aborted) return;
      const { naturalWidth: w, naturalHeight: h } = img;
      if (!w || !h || w * h > 64000000) throw new Error('Image too large');
      const scale = Math.min(1, 1920 / w, 1080 / h);
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Background canvas unavailable');
      // The shared room protocol caps custom backdrops at 250 KiB. Always
      // resize from the original pixels, with a bounded number of attempts.
      for (let attempt = 0; attempt < 10; attempt++) {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const url = await encodeStudioBackground(canvas, attempt === 0 ? 0.84 : 0.82);
        if (controller.signal.aborted) return;
        if (url.length <= 250 * 1024) {
          setError('');
          setLocalCustomBgUrl(url);
          setShowBgPicker(false);
          updateHostSettings({ customBgUrl: url, backgroundId: null });
          return;
        }
        canvas.width = Math.max(1, Math.floor(canvas.width * 0.75));
        canvas.height = Math.max(1, Math.floor(canvas.height * 0.75));
      }
      throw new Error('Background too large to share');
    } catch {
      if (!controller.signal.aborted) setError('This image could not be opened. Try a smaller background.');
    } finally {
      URL.revokeObjectURL(objectUrl);
      canvas.width = 0;
      if (!controller.signal.aborted) setUploading(false);
    }
  };

  const toggleMirror = useCallback(() => {
    updateSelfParticipant({ mirror: !mirrorOn });
  }, [mirrorOn, updateSelfParticipant]);

  const toggleFlash = useCallback(() => {
    updateSelfParticipant({ flash: !flashOn });
  }, [flashOn, updateSelfParticipant]);

  // Pointer dragging to reposition participant in normalized space
  const handlePointerDown = useCallback(
    (e) => {
      if (!selfMember?.transform) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      dragRef.current = {
        pointerId: e.pointerId, width: rect.width, height: rect.height,
        startX: e.clientX,
        startY: e.clientY,
        originX: selfMember.transform.x,
        originBaselineY: selfMember.transform.baselineY ?? 1.0,
      };
    },
    [selfMember]
  );

  const handlePointerMove = useCallback(
    (e) => {
      if (!dragRef.current || e.pointerId !== dragRef.current.pointerId || !selfMember?.transform) return;
      const rect = dragRef.current;
      const dx = (e.clientX - dragRef.current.startX) / rect.width;
      const dy = (e.clientY - dragRef.current.startY) / rect.height;

      const rawX = dragRef.current.originX + dx;
      const rawBaselineY = dragRef.current.originBaselineY + dy;
      const constrained = constrainParticipantPosition(rawX, rawBaselineY);

      const patch = { transform: { ...selfMember.transform, x: constrained.x, baselineY: constrained.baselineY, isManual: true } };
      pendingPosition.current = patch;
      if (performance.now() - lastPositionSent.current >= 50) {
        updateSelfParticipant(patch);
        lastPositionSent.current = performance.now();
        pendingPosition.current = null;
      }
    },
    [selfMember, updateSelfParticipant]
  );

  const handlePointerUp = useCallback(() => {
    if (pendingPosition.current) updateSelfParticipant(pendingPosition.current);
    pendingPosition.current = null;
    dragRef.current = null;
  }, [updateSelfParticipant]);

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [handlePointerMove, handlePointerUp]);

  // Synchronized multi-shot capture execution
  const runCapture = useCallback(
    async (totalShots, timerSec, captureTimestamps) => {
      if (captureRef.current || document.hidden) return;
      const controller = new AbortController();
      captureRef.current = controller;
      setShowQualityControls(false);
      setShooting(true);

      setError('');
      try {
        const captured = await executeCaptureSequence({
          totalShots,
          timerSec,
          captureTimestamps,
          compositorEngine: compositorEngineRef.current,
          split,
          background: activeBackground,
          getSceneParticipants: () => sceneParticipantsRef.current,
          onCountdown: setCountdown,
          onFlash: () => {
            if (flashOn) {
              setFlashFire(true);
              clearTimeout(flashTimer.current);
              flashTimer.current = setTimeout(() => setFlashFire(false), 450);
            }
          },
          onShotIndex: setShotIndex,
          signal: controller.signal,
        });

        if (!isCancelledRef.current) {
          if (captured.length !== totalShots) throw new Error('Incomplete capture');
          await onCaptureComplete(captured, totalShots);
        }
      } catch {
        if (!isCancelledRef.current) {
          setError('This take could not be developed. Check the camera preview and try again.');
          if (isHost) updateHostSettings({ capturePhase: 'idle' });
        }
      } finally {
        captureRef.current = null;
        if (!isCancelledRef.current) setShooting(false);
      }
    },
    [activeBackground, flashOn, isHost, split, onCaptureComplete, updateHostSettings]
  );

  useEffect(() => {
    const unsubscribe = onData((data) => {
      if (!data?.type) return;

      if (data.type === PROTOCOL_TYPES.SHUTTER) {
        const receivedAt = Date.now();
        const times = (data.captureTimestamps || []).map(time => receivedAt + Math.max(0, time - data.timestamp));
        runCapture(data.totalShots, data.timerSec, times);
      }

      if (data.type === PROTOCOL_TYPES.FLASH_FIRE && flashOn) {
        setFlashFire(true);
        clearTimeout(flashTimer.current);
        flashTimer.current = setTimeout(() => setFlashFire(false), 450);
      }
    });

    return unsubscribe;
  }, [onData, runCapture, flashOn]);

  const handleShutter = useCallback(() => {
    if (!isHost || shooting || captureRef.current || document.hidden || uploading) return;

    const scene = sceneParticipantsRef.current;
    if (!scene.length || scene.some(p => !cameraReady(p))) {
      setError('Waiting for camera video. Try again when everyone appears in the preview.');
      return;
    }
    if (!split && backgroundStatus(activeBackground) !== 'ready') {
      setError('Wait for the background to appear or choose another one.');
      return;
    }
    if (!split && scene.some(p => segmentationManager.getStatus(p.peerId) !== 'ready')) {
      setError('Make sure everyone is visible or switch to Split frame to use the full camera views.');
      return;
    }
    setShowBgPicker(false);
    setShowQualityControls(false);
    const timerSec = timer;
    const totalShots = shotCount;
    updateHostSettings({ capturePhase: 'shooting' });
    const captureTimestamps = computeCaptureTimestamps(totalShots, timerSec);

    broadcast(
      createShutterMessage({
        totalShots,
        timerSec,
        captureTimestamps,
      })
    );


    runCapture(totalShots, timerSec, captureTimestamps);
  }, [isHost, shooting, timer, shotCount, broadcast, activeBackground, uploading, runCapture, updateHostSettings, split]);

  const cycleTimer = useCallback(() => {
    if (!isHost || shooting) return;
    const options = [0, 2, 3, 5, 10];
    const next = options[(options.indexOf(timer) + 1) % options.length];
    updateHostSettings({ timer: next });
  }, [isHost, shooting, timer, updateHostSettings]);

  const cycleShots = useCallback(() => {
    if (!isHost || shooting) return;
    const options = [1, 2, 3, 4, 6];
    const next = options[(options.indexOf(shotCount) + 1) % options.length];
    updateHostSettings({ shots: next });
  }, [isHost, shooting, shotCount, updateHostSettings]);

  const segReadyCount = sceneParticipants.filter(
    (p) => segmentationManager.getStatus(p.peerId) === 'ready'
  ).length;
  const streamCount = sceneParticipants.filter((p) => p.video?.readyState >= 1).length;
  const expectedRemotes = sortedMembers.length - 1;
  const connectedPeers = participants.filter((p) => p.stream).length;

  return (
    <motion.div
      className="studio-room"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* Hidden video container — kept in-viewport to prevent browser decoding suspension */}
      <div
        style={{
          position: 'absolute',
          width: '1px',
          height: '1px',
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap',
          pointerEvents: 'none',
        }}
        aria-hidden="true"
      >
        {allVideoSources.map(({ peerId, stream }) => (
          <StudioVideo key={peerId} peerId={peerId} stream={stream} attach={attachVideo} />
        ))}
      </div>

      <input
        type="file"
        ref={fileInputRef}
        accept="image/*"
        className="hidden"
        style={{ display: 'none' }}
        onChange={handleCustomImageUpload}
      />

      {/* Top Bar */}
      <div className="studio-room-topbar">
        <button type="button" className="studio-room-back" onClick={onLeave}>
          <ArrowLeft size={18} />
          <span>Leave Studio</span>
        </button>
        <div className="studio-room-info">
          <InviteButton code={roomCode} />
          <span className="studio-room-code-badge">{roomCode}</span>
          <span className="studio-room-participant-count">
            <Users size={14} /> {sortedMembers.length}
          </span>
          {SHOW_DEBUG && (
            <button
              type="button"
              className="studio-room-code-badge"
              onClick={() => setShowDebug((v) => !v)}
              style={{ marginLeft: 8, cursor: 'pointer' }}
            >
              DBG
            </button>
          )}
        </div>
      </div>

      {(error || connectionError) && <p className="studio-session-error" role="alert">{error || connectionError}</p>}
      {decodeBlocked && <button className="studio-copy-btn studio-video-resume" onClick={resumeDecoding}>Resume video playback</button>}
      {!split && modelState !== 'ready' && (
        <div role="status" className="studio-seg-status studio-seg-unavailable">
          {modelState === 'loading' ? 'Preparing cutouts…' : (
            <>
              <span>Cutouts unavailable. {isHost ? 'Try Split frame.' : 'The host can switch to Split frame.'}</span>
              <button type="button" className="studio-copy-btn" onClick={retryCutouts}>Retry</button>
            </>
          )}
        </div>
      )}
      {/* Development Diagnostics */}
      {showDebug && SHOW_DEBUG && (
        <div
          style={{
            position: 'absolute',
            top: 56,
            right: 12,
            zIndex: 50,
            background: 'rgba(0,0,0,0.85)',
            color: '#00ffcc',
            fontFamily: 'monospace',
            fontSize: 11,
            padding: '8px 12px',
            borderRadius: 8,
            lineHeight: 1.6,
            pointerEvents: 'none',
            border: '1px solid rgba(0,255,204,0.3)',
          }}
        >
          <div>ROOM: {roomCode}</div>
          <div>SELF: {selfPeerId?.slice(-8)}</div>
          <div>ROLE: {isHost ? 'HOST' : 'GUEST'}</div>
          <div>MEMBERS: {sortedMembers.length} / 4</div>
          <div>PEERS: {connectedPeers}/{expectedRemotes}</div>
          <div>STREAMS: {streamCount}/{sortedMembers.length}</div>
          <div>SEGMENTED: {segReadyCount}/{sortedMembers.length}</div>
          <div>TIER: {perfTier} ({perfSnap.backend || segmentationManager.backend})</div>
          <div>FPS: {perfSnap.fps} | SEG: {perfSnap.avgSegMs}ms | RND: {perfSnap.avgRenderMs}ms</div>
          <div>STATE: v{roomState?.version ?? 0}</div>
        </div>
      )}

      {shooting && shotIndex && (
        <motion.div
          className="studio-shooting-badge"
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
        >
          {roomState?.poses && <span>{POSES[(shotIndex - 1) % POSES.length]} · </span>}Frame {shotIndex} of {shotCount}
        </motion.div>
      )}

      {/* Viewport Canvas */}
      <div className="studio-viewport">
        <canvas
          ref={compositorCanvasRef}
          className="studio-compositor-canvas"
          width={1280}
          height={720}
          onPointerDown={split || shooting ? undefined : handlePointerDown}
          onKeyDown={(e) => {
            if (split || shooting || !selfMember?.transform) return;
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const step = 0.02;
              const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
              const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
              const rawX = (selfMember?.transform?.x ?? 0.5) + dx;
              const rawY = (selfMember?.transform?.baselineY ?? 1.0) + dy;
              const c = constrainParticipantPosition(rawX, rawY);
              updateSelfParticipant({ transform: { ...selfMember.transform, x: c.x, baselineY: c.baselineY, isManual: true } });
            }
          }}
          tabIndex={0}
          role="img"
          aria-label={split ? 'Studio split frame' : 'Studio stage — drag or use arrow keys to reposition'}
          style={split ? undefined : { touchAction: 'none', cursor: 'grab' }}
        />

        <div className="studio-framing-guide">
          <div className="studio-framing-box" />
          <span className="studio-framing-text">{split ? 'Split frame · Full camera view' : 'Drag or use arrow keys to position yourself'}</span>
        </div>

        <div aria-live="assertive" aria-atomic="true" className="sr-only">{countdown !== null ? `Capturing in ${countdown}` : ''}</div>
        <AnimatePresence mode="wait">
          {countdown !== null && (
            <motion.div
              className="studio-countdown-overlay"
              key={countdown}
              initial={{ scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 1.6, opacity: 0 }}
              transition={{ duration: 0.35 }}
              aria-hidden="true"
            >
              <span className="studio-countdown-number">{countdown}</span>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {flashFire && (
            <motion.div
              className="studio-flash"
              initial={{ opacity: 0 }}
              animate={{ opacity: [0, 1, 0] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45 }}
            />
          )}
        </AnimatePresence>
      </div>

      {/* Studio Controls */}
      <div className="studio-controls">
        <button className="studio-bg-btn" disabled={shooting} aria-pressed={paused} onClick={() => {
          localStream?.getVideoTracks().forEach(track => { track.enabled = paused; });
          setPaused(!paused);
          updateSelfParticipant({ paused: !paused });
          setError('');
        }}>{paused ? 'Resume camera' : 'Pause camera'}</button>

        {isHost && <button className="studio-opt-btn studio-bg-btn" disabled={shooting} onClick={() => updateHostSettings({layout: split ? 'set' : 'windows'})}>{split ? 'Split frame' : 'Shared set'} · Switch</button>}
        {pausedPeers.length > 0 ? (
          <span className="studio-ready-count" role="status">
            Waiting for {pausedPeers.map(m => m.displayName).join(', ')} to resume
          </span>
        ) : isHost && sortedMembers.length > 1 && (
          <span className="studio-ready-count">{sortedMembers.filter(m => m.ready && m.peerId !== selfPeerId).length}/{sortedMembers.length - 1} guests ready</span>
        )}
        <motion.button
          type="button"
          disabled={shooting}
          className={`studio-bg-btn studio-opt-btn ${showQualityControls ? 'opt-active' : ''}`}
          onClick={() => {
            setShowQualityControls(!showQualityControls);
            setShowBgPicker(false);
          }}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.96 }}
        >
          <Sliders size={16} /> Settings
        </motion.button>

        {isHost ? (
          <motion.button
            type="button"
            className="studio-shutter-btn"
            onClick={handleShutter}
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            disabled={shooting || uploading || paused || resuming || pausedPeers.length > 0 || countdown !== null}
            aria-label="Take Photo"
          >
            <Camera size={24} />
          </motion.button>
        ) : (
          <button className="studio-copy-btn" aria-pressed={!!selfMember?.ready} onClick={() => updateSelfParticipant({ready: !selfMember?.ready})}>
            {selfMember?.ready ? 'Ready ✓' : 'I’m ready'}
          </button>
        )}

        {isHost && (
          <>
            <motion.button
              type="button"
              className={`studio-bg-btn studio-opt-btn ${timer > 0 ? 'opt-active' : ''}`}
              onClick={cycleTimer}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.96 }}
              disabled={shooting}
            >
              <Timer size={16} /> Timer <span>{timer === 0 ? 'off' : `${timer}s`}</span>
            </motion.button>

            <motion.button
              type="button"
              className="studio-bg-btn studio-opt-btn opt-active"
              onClick={cycleShots}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.96 }}
              disabled={shooting}
            >
              <Grid2X2 size={16} /> Shots <span>{shotCount}</span>
            </motion.button>

            <motion.button
              type="button"
              className={`studio-bg-btn ${showBgPicker ? 'opt-active' : ''}`}
              onClick={() => {
                setShowBgPicker(!showBgPicker);
                setShowQualityControls(false);
              }}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.96 }}
              disabled={shooting}
            >
              <ImageIcon size={16} /> Background
            </motion.button>
          </>
        )}
      </div>

      {/* Background Picker */}
      <AnimatePresence>
        {showBgPicker && (
          <motion.div
            className="studio-bg-picker"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
          >
            <div className="studio-picker-header">
              <span className="studio-bg-picker-label">Studio Backgrounds</span>
              <button
                type="button"
                className="studio-upload-btn"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} /> {uploading ? 'Preparing…' : 'Upload Custom'}
              </button>
            </div>
            <div className="studio-bg-picker-grid">
              {STUDIO_BACKGROUNDS.map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  className={`studio-bg-option ${!customBgUrl && background.id === bg.id ? 'active' : ''}`}
                  onClick={() => handleBackgroundChange(bg)}
                  title={bg.name}
                >
                  <div
                    className="studio-bg-swatch"
                    style={{
                      background: bg.customImageUrl ? `center / cover url("${bg.customImageUrl}")` : `linear-gradient(135deg, ${bg.gradient[0]}, ${bg.accent || bg.gradient[bg.gradient.length - 1]})`,
                    }}
                  />
                  <span>{bg.name}</span>
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Quality Controls */}
      <AnimatePresence>
        {showQualityControls && (
          <motion.div
            className="studio-quality-panel"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
          >
            <div className="studio-setting-toggles">
        <motion.button
          type="button"
          className={`studio-bg-btn studio-opt-btn ${flashOn ? 'opt-active' : ''}`}
          onClick={toggleFlash}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.96 }}
          aria-pressed={flashOn}
        >
          <Flashlight size={16} /> Flash <span>{flashOn ? 'on' : 'off'}</span>
        </motion.button>

        <motion.button
          type="button"
          className={`studio-bg-btn studio-opt-btn ${mirrorOn ? 'opt-active' : ''}`}
          onClick={toggleMirror}
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.96 }}
          aria-pressed={mirrorOn}
        >
          <RefreshCcw size={16} /> Mirror <span>{mirrorOn ? 'on' : 'off'}</span>
        </motion.button>

        {isHost && <button className="studio-bg-btn" disabled={shooting} aria-pressed={!!roomState.poses} onClick={() => updateHostSettings({poses: !roomState.poses})}>Pose prompts {roomState.poses ? 'on' : 'off'}</button>}
            </div>
            {selfMember?.transform && (
              <div style={{ marginBottom: 14 }}>
                <div className="studio-picker-header">
                  <span className="studio-bg-picker-label">
                    Your Size ({Math.round((selfMember.transform.scale ?? 1) * 100)}%)
                  </span>
                  <button
                    type="button"
                    className="studio-upload-btn"
                    onClick={() => {
                      const joinIndex = sortedMembers.findIndex((m) => m.peerId === selfPeerId);
                      const def = getDefaultParticipantTransform(Math.max(0, joinIndex), sortedMembers.length);
                      updateSelfParticipant({ transform: def });
                    }}
                  >
                    Reset Framing
                  </button>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  value={selfMember.transform.scale ?? 1.0}
                  className="studio-slider"
                  aria-label="Your portrait size"
                  onChange={(e) => {
                    const nextScale = Number(e.target.value);
                    updateSelfParticipant({
                      transform: { ...selfMember.transform, scale: nextScale, isManual: true },
                    });
                  }}
                />
              </div>
            )}
            <div className="studio-picker-header">
              <span className="studio-bg-picker-label">Camera Quality</span>
            </div>
            <div className="studio-resolution-list">
              {RESOLUTION_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`studio-resolution-item ${selectedResolution === opt.id ? 'active' : ''}`}
                  onClick={() => handleResolutionChange(opt)}
                >
                  <div className="studio-res-info">
                    <span className="studio-res-title">{opt.label}</span>
                    <span className="studio-res-desc">{opt.desc}</span>
                  </div>
                  {selectedResolution === opt.id && <Check size={16} className="studio-res-check" />}
                </button>
              ))}
            </div>
            <div className="studio-picker-header" style={{ marginTop: 12 }}>
              <span className="studio-bg-picker-label">Studio Performance (auto: {perfTier})</span>
            </div>
            <div className="studio-resolution-list">
              {[
                { id: 'high', label: 'High', desc: '1280×720 preview · full glow + shadows' },
                { id: 'balanced', label: 'Balanced', desc: '960×540 preview · reduced AI rate' },
                { id: 'performance', label: 'Speed', desc: '854×480 preview · fastest, photo stays HD' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`studio-resolution-item ${perfTier === opt.id ? 'active' : ''}`}
                  onClick={() => selectTier(opt.id)}
                >
                  <div className="studio-res-info">
                    <span className="studio-res-title">{opt.label}</span>
                    <span className="studio-res-desc">{opt.desc}</span>
                  </div>
                  {perfTier === opt.id && <Check size={16} className="studio-res-check" />}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export const StudioRoom = memo(StudioRoomComponent);
