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
  Move,
  RefreshCcw,
  Sliders,
  SlidersHorizontal,
  Upload,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { cameraReady, COMPOSITE_HEIGHT, COMPOSITE_WIDTH } from '../../studio/compositor/StudioCompositor.js';
import { segmentationManager } from '../../studio/segmentation/segmentationManager.js';
import { backgroundStatus } from '../../studio/compositor/backgroundRenderer.js';
import { useStudioRenderer } from '../../studio/performance/useStudioRenderer.js';
import { encodeStudioBackground } from '../../studio/capture/encodeStudioPhoto.js';
import { STUDIO_BACKGROUNDS } from '../../constants/studioAssets.js';
import { useMediaQuery } from '../../hooks/useMediaQuery.js';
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
  const [showToolsDrawer, setShowToolsDrawer] = useState(false);
  const [toolsTab, setToolsTab] = useState('background');
  const [showDragHint, setShowDragHint] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [shotIndex, setShotIndex] = useState(null);
  const [streamTick, setStreamTick] = useState(0);
  const viewportRef = useRef(null);
  const stageFrameRef = useRef(null);
  const compositorCanvasRef = useRef(null);
  const videoElementsRef = useRef(new Map());
  const fileInputRef = useRef(null);
  const captureRef = useRef(null);
  const flashTimer = useRef(null);
  const uploadRef = useRef(null);
  const dragHintTimerRef = useRef(null);
  const hasDraggedRef = useRef(false);
  const missingSinceRef = useRef(new Map());
  const [cameraHint, setCameraHint] = useState('');
  const [uploading, setUploading] = useState(false);
  const [decodeBlocked, setDecodeBlocked] = useState(false);
  const pendingPosition = useRef(null);
  const lastPositionSent = useRef(0);
  const dragRef = useRef(null);
  const isCancelledRef = useRef(false);

  const isLandscapeMobile = useMediaQuery('(orientation: landscape) and (max-height: 540px)');
  const isCoarsePointer = useMediaQuery('(pointer: coarse)');
  const useTouchCopy = isLandscapeMobile || isCoarsePointer;

  const [paused, setPaused] = useState(false);
  const [error, setError] = useState('');
  const split = roomState?.layout === 'windows';

  const customBgUrl = roomState?.customBgUrl ?? localCustomBgUrl ?? null;

  const background = useMemo(() => {
    const bgId = roomState?.backgroundId || 'y2k-chrome';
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
      clearTimeout(dragHintTimerRef.current);
      uploadRef.current?.abort();
    };
  }, [resumeDecoding]);

  // Size the stage frame strictly to the compositor aspect ratio inside the live
  // viewport container without reallocating the canvas or restarting streams.
  useEffect(() => {
    const viewport = viewportRef.current;
    const frame = stageFrameRef.current;
    if (!viewport || !frame) return;
    const aspect = COMPOSITE_WIDTH / COMPOSITE_HEIGHT;
    const update = () => {
      const cw = viewport.clientWidth;
      const ch = viewport.clientHeight;
      if (!cw || !ch) return;
      const w = Math.min(cw, ch * aspect);
      const h = w / aspect;
      frame.style.width = `${Math.floor(w)}px`;
      frame.style.height = `${Math.floor(h)}px`;
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  // Close open drawers cleanly on Escape before the modal dialog exits Studio.
  useEffect(() => {
    if (!showBgPicker && !showQualityControls && !showToolsDrawer) return;
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setShowBgPicker(false);
      setShowQualityControls(false);
      setShowToolsDrawer(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [showBgPicker, showQualityControls, showToolsDrawer]);

  // Keep drawer state tidy across orientation transitions.
  useEffect(() => {
    if (isLandscapeMobile) {
      if (showBgPicker) {
        setToolsTab('background');
        setShowToolsDrawer(true);
        setShowBgPicker(false);
      } else if (showQualityControls) {
        setToolsTab('settings');
        setShowToolsDrawer(true);
        setShowQualityControls(false);
      }
    } else if (showToolsDrawer) {
      if (isHost && toolsTab === 'background') setShowBgPicker(true);
      else setShowQualityControls(true);
      setShowToolsDrawer(false);
    }
  }, [isLandscapeMobile, showBgPicker, showQualityControls, showToolsDrawer, toolsTab, isHost]);

  // Show a temporary non-blocking positioning hint in Shared Set mode, then fade out.
  useEffect(() => {
    clearTimeout(dragHintTimerRef.current);
    if (split || shooting || paused || hasDraggedRef.current) {
      setShowDragHint(false);
      return;
    }
    setShowDragHint(true);
    dragHintTimerRef.current = setTimeout(() => {
      setShowDragHint(false);
    }, 3500);
    return () => clearTimeout(dragHintTimerRef.current);
  }, [split, shooting, paused]);

  const attachVideo = useCallback((peerId, stream, el) => {
    const map = videoElementsRef.current;
    map.set(peerId, el);
    el.srcObject = stream;
    let attached = true;
    const play = () => {
      if (!attached || document.hidden) return;
      el.play().catch(() => { if (attached) setDecodeBlocked(true); });
    };
    const wake = () => {
      if (!attached) return;
      if (el.paused) play();
      setStreamTick((t) => t + 1);
    };
    const events = ['loadedmetadata', 'loadeddata', 'playing', 'resize'];
    events.forEach((evt) => el.addEventListener(evt, wake));
    const tracks = stream?.getVideoTracks?.() || [];
    tracks.forEach((track) => track.addEventListener('unmute', wake));
    play();
    setStreamTick((t) => t + 1);
    return () => {
      attached = false;
      events.forEach((evt) => el.removeEventListener(evt, wake));
      tracks.forEach((track) => track.removeEventListener('unmute', wake));
      el.srcObject = null;
      if (map.get(peerId) === el) map.delete(peerId);
      segmentationManager.removeParticipant(peerId);
      if (!isCancelledRef.current) setStreamTick((t) => t + 1);
    };
  }, []);

  // Surface a concise hint only if a non-paused participant stays stuck without
  // video or cutout for several seconds (never during normal joins).
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return;
      const now = performance.now();
      const scene = sceneParticipantsRef.current || [];
      const seen = new Set();
      let message = '';
      for (const part of scene) {
        seen.add(part.peerId);
        if (part.paused) {
          missingSinceRef.current.delete(part.peerId);
          continue;
        }
        const videoOk = part.video?.readyState >= 2 && part.video.videoWidth > 0 && part.video.videoHeight > 0;
        const previewOk = videoOk && cameraReady(part, { maxStaleMs: 6000, allowMuted: part.isSelf });
        const segStatus = !split && modelState === 'ready' ? segmentationManager.getStatus(part.peerId) : 'ready';
        const healthy = split ? videoOk : (previewOk && segStatus === 'ready');
        if (healthy) {
          missingSinceRef.current.delete(part.peerId);
          continue;
        }
        const since = missingSinceRef.current.get(part.peerId) ?? now;
        if (!missingSinceRef.current.has(part.peerId)) missingSinceRef.current.set(part.peerId, now);
        if (!message && now - since >= 4500) {
          if (!videoOk) {
            message = part.isSelf
              ? 'Waiting for your camera video…'
              : `Waiting for ${part.name || 'guest'}’s camera…`;
          } else if (!previewOk) {
            message = part.isSelf
              ? 'Camera stalled. Try Pause then Resume.'
              : `${part.name || 'Guest'}’s camera stalled.`;
          } else if (segStatus === 'undetected') {
            message = part.isSelf
              ? 'Move into frame so cutouts can see you'
              : `${part.name || 'Guest'} isn’t visible in the cutout yet`;
          }
        }
      }
      for (const key of missingSinceRef.current.keys()) {
        if (!seen.has(key)) missingSinceRef.current.delete(key);
      }
      setCameraHint((prev) => (prev === message ? prev : message));
    }, 1500);
    return () => {
      clearInterval(id);
      missingSinceRef.current.clear();
    };
  }, [split, modelState, sceneParticipantsRef]);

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
      setShowToolsDrawer(false);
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
          setShowToolsDrawer(false);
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
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      hasDraggedRef.current = true;
      clearTimeout(dragHintTimerRef.current);
      setShowDragHint(false);
      dragRef.current = {
        pointerId: e.pointerId,
        width: rect.width,
        height: rect.height,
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
    if (pendingPosition.current) {
      updateSelfParticipant(pendingPosition.current);
      lastPositionSent.current = performance.now();
    }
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
      setShowBgPicker(false);
      setShowToolsDrawer(false);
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
    setShowToolsDrawer(false);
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
  const togglePause = useCallback(() => {
    localStream?.getVideoTracks().forEach((track) => { track.enabled = paused; });
    setPaused(!paused);
    updateSelfParticipant({ paused: !paused });
    setError('');
  }, [localStream, paused, updateSelfParticipant]);
  const switchLayout = useCallback((layout) => {
    if (!isHost || shooting) return;
    updateHostSettings({ layout });
  }, [isHost, shooting, updateHostSettings]);

  const statusReadyText = pausedPeers.length > 0
    ? `Waiting for ${pausedPeers.map((m) => m.displayName).join(', ')} to resume`
    : (isHost && sortedMembers.length > 1
      ? `${sortedMembers.filter((m) => m.ready && m.peerId !== selfPeerId).length}/${sortedMembers.length - 1} guests ready`
      : '');
  const hasStatusBanner = Boolean(
    error ||
    connectionError ||
    decodeBlocked ||
    (!split && modelState !== 'ready') ||
    cameraHint ||
    (shooting && shotIndex) ||
    (isLandscapeMobile && statusReadyText)
  );
  const canReposition = !split && !shooting && !paused;
  const hintVisible = canReposition && showDragHint && !showToolsDrawer && !showBgPicker && !showQualityControls && !hasStatusBanner;
  const panelOpen = isLandscapeMobile ? showToolsDrawer : (showBgPicker || showQualityControls);

  const bgPickerContent = (
    <>
      <div className="studio-picker-header">
        <span className="studio-bg-picker-label">Studio Backgrounds</span>
        <div className="studio-picker-header-actions">
          <button
            type="button"
            className="studio-upload-btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} /> {uploading ? 'Preparing…' : 'Upload Custom'}
          </button>
          {!isLandscapeMobile && (
            <button
              type="button"
              className="studio-drawer-close"
              onClick={() => setShowBgPicker(false)}
              aria-label="Close backgrounds"
            >
              <X size={16} />
            </button>
          )}
        </div>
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
    </>
  );

  const settingsContent = (
    <>
      {!isLandscapeMobile && (
        <div className="studio-picker-header">
          <span className="studio-bg-picker-label">Studio Settings</span>
          <button
            type="button"
            className="studio-drawer-close"
            onClick={() => setShowQualityControls(false)}
            aria-label="Close settings"
          >
            <X size={16} />
          </button>
        </div>
      )}
      <div className="studio-setting-toggles">
        <button
          type="button"
          className={`studio-bg-btn studio-opt-btn ${flashOn ? 'opt-active' : ''}`}
          onClick={toggleFlash}
          aria-pressed={flashOn}
        >
          <Flashlight size={15} /> Flash <span>{flashOn ? 'on' : 'off'}</span>
        </button>

        <button
          type="button"
          className={`studio-bg-btn studio-opt-btn ${mirrorOn ? 'opt-active' : ''}`}
          onClick={toggleMirror}
          aria-pressed={mirrorOn}
        >
          <RefreshCcw size={15} /> Mirror <span>{mirrorOn ? 'on' : 'off'}</span>
        </button>

        {isHost && (
          <button
            type="button"
            className={`studio-bg-btn studio-opt-btn ${roomState.poses ? 'opt-active' : ''}`}
            disabled={shooting}
            aria-pressed={!!roomState.poses}
            onClick={() => updateHostSettings({ poses: !roomState.poses })}
          >
            Pose prompts <span>{roomState.poses ? 'on' : 'off'}</span>
          </button>
        )}
      </div>
      {selfMember?.transform && (
        <div className="studio-size-control">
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
      <div className="studio-picker-header studio-perf-header">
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
    </>
  );

  return (
    <motion.div
      className="studio-room"
      data-landscape-mobile={isLandscapeMobile ? 'true' : undefined}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* Hidden video container — kept unclipped in-viewport so mobile browsers keep decoding frames */}
      <div
        style={{
          position: 'fixed',
          left: 0,
          bottom: 0,
          width: '2px',
          height: '2px',
          opacity: 0.001,
          overflow: 'hidden',
          pointerEvents: 'none',
          zIndex: 0,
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
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        style={{ display: 'none' }}
        onChange={handleCustomImageUpload}
      />

      {/* Top Bar */}
      <div className="studio-room-topbar">
        <button
          type="button"
          className="studio-room-back"
          onClick={onLeave}
          aria-label="Leave Studio"
        >
          <ArrowLeft size={isLandscapeMobile ? 14 : 18} />
          <span>{isLandscapeMobile ? 'Leave' : 'Leave Studio'}</span>
        </button>
        <div className="studio-room-info">
          <InviteButton code={roomCode} compact={isLandscapeMobile} />
          <span className="studio-room-code-badge">{roomCode}</span>
          <span className="studio-room-participant-count">
            <Users size={isLandscapeMobile ? 12 : 14} /> {sortedMembers.length}
          </span>
          {SHOW_DEBUG && (
            <button
              type="button"
              className="studio-room-code-badge"
              onClick={() => setShowDebug((v) => !v)}
              style={{ marginLeft: isLandscapeMobile ? 0 : 8, cursor: 'pointer' }}
            >
              DBG
            </button>
          )}
        </div>
      </div>

      {/* Development Diagnostics */}
      {showDebug && SHOW_DEBUG && (
        <div
          style={{
            position: 'absolute',
            top: isLandscapeMobile ? 42 : 56,
            right: isLandscapeMobile ? 84 : 12,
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

      {/* Viewport Canvas */}
      <div className="studio-viewport" ref={viewportRef}>
        <div className="studio-stage-frame" ref={stageFrameRef}>
          <canvas
            ref={compositorCanvasRef}
            className="studio-compositor-canvas"
            width={COMPOSITE_WIDTH}
            height={COMPOSITE_HEIGHT}
            onPointerDown={split || shooting ? undefined : handlePointerDown}
            onKeyDown={(e) => {
              if (split || shooting || !selfMember?.transform) return;
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault();
                hasDraggedRef.current = true;
                clearTimeout(dragHintTimerRef.current);
                setShowDragHint(false);
                const step = 0.02;
                const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
                const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
                const rawX = (selfMember?.transform?.x ?? 0.5) + dx;
                const rawY = (selfMember?.transform?.baselineY ?? 1.0) + dy;
                const c = constrainParticipantPosition(rawX, rawY);
                updateSelfParticipant({ transform: { ...selfMember.transform, x: c.x, baselineY: c.baselineY, isManual: true } });
              }
            }}
            tabIndex={split ? -1 : 0}
            role="img"
            aria-label={
              split
                ? 'Studio split frame'
                : (useTouchCopy ? 'Studio stage — drag to reposition' : 'Studio stage — drag or use arrow keys to reposition')
            }
            style={split ? undefined : { touchAction: 'none', cursor: 'grab' }}
          />

          <div className="studio-framing-guide" aria-hidden="true">
            {!split && sortedMembers.length <= 1 && !shooting && (
              <div className="studio-framing-box" />
            )}
          </div>

          <AnimatePresence>
            {hintVisible && (
              <motion.div
                className="studio-drag-hint"
                role="note"
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.25 }}
              >
                <Move size={12} aria-hidden="true" />
                <span>{useTouchCopy ? 'Drag to reposition' : 'Drag or use arrow keys to reposition'}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {!isLandscapeMobile && split && !shooting && !hasStatusBanner && (
            <span className="studio-framing-text" aria-hidden="true">Split frame · Full camera view</span>
          )}

          {hasStatusBanner && (
            <div className="studio-status-stack">
              {(error || connectionError) && (
                <p className="studio-session-error" role="alert">{error || connectionError}</p>
              )}
              {decodeBlocked && (
                <button type="button" className="studio-copy-btn studio-video-resume" onClick={resumeDecoding}>
                  Resume video playback
                </button>
              )}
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
              {cameraHint && (split || modelState === 'ready') && (
                <p role="status" className="studio-seg-status studio-camera-hint">{cameraHint}</p>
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
              {isLandscapeMobile && statusReadyText && (
                <span className="studio-ready-count studio-ready-pill" role="status">
                  {statusReadyText}
                </span>
              )}
            </div>
          )}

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
      </div>

      {/* Studio Controls */}
      {isLandscapeMobile ? (
        <div className="studio-controls studio-right-dock" role="toolbar" aria-label="Studio camera controls" aria-orientation="vertical">
          <button
            type="button"
            disabled={shooting}
            className={`studio-rail-btn studio-tools-toggle ${showToolsDrawer ? 'opt-active' : ''}`}
            aria-expanded={showToolsDrawer}
            aria-label={isHost ? 'Studio tools' : 'Studio settings'}
            title={isHost ? 'Background, layout & settings' : 'Settings'}
            onClick={() => {
              if (!showToolsDrawer && !isHost) setToolsTab('settings');
              setShowToolsDrawer((v) => !v);
            }}
          >
            <SlidersHorizontal size={18} />
          </button>

          {isHost && (
            <button
              type="button"
              className={`studio-rail-btn studio-rail-metric ${timer > 0 ? 'opt-active' : ''}`}
              onClick={cycleTimer}
              disabled={shooting}
              aria-label={`Timer ${timer === 0 ? 'off' : `${timer} seconds`}`}
              title="Cycle timer"
            >
              <Timer size={15} />
              <span className="sr-only">Timer </span>
              <span className="studio-rail-value">{timer === 0 ? 'off' : `${timer}s`}</span>
            </button>
          )}

          {isHost ? (
            <motion.button
              type="button"
              className="studio-shutter-btn"
              onClick={handleShutter}
              whileTap={{ scale: 0.93 }}
              disabled={shooting || uploading || paused || resuming || pausedPeers.length > 0 || countdown !== null}
              aria-label="Take Photo"
            >
              <Camera size={24} />
            </motion.button>
          ) : (
            <button
              type="button"
              className={`studio-rail-ready-btn ${selfMember?.ready ? 'is-ready' : ''}`}
              aria-pressed={!!selfMember?.ready}
              aria-label={selfMember?.ready ? 'Ready' : "I'm ready"}
              onClick={() => updateSelfParticipant({ ready: !selfMember?.ready })}
            >
              <Check size={20} />
              <span>{selfMember?.ready ? 'Ready' : 'I’m ready'}</span>
            </button>
          )}

          {isHost && (
            <button
              type="button"
              className="studio-rail-btn studio-rail-metric opt-active"
              onClick={cycleShots}
              disabled={shooting}
              aria-label={`Shots ${shotCount}`}
              title="Cycle shot count"
            >
              <Grid2X2 size={15} />
              <span className="sr-only">Shots </span>
              <span className="studio-rail-value">{shotCount}</span>
            </button>
          )}

          <button
            type="button"
            className={`studio-rail-btn studio-rail-pause ${paused ? 'is-paused' : ''}`}
            disabled={shooting}
            aria-pressed={paused}
            aria-label={paused ? 'Resume camera' : 'Pause camera'}
            title={paused ? 'Resume camera' : 'Pause camera'}
            onClick={togglePause}
          >
            {paused ? <VideoOff size={18} /> : <Video size={18} />}
          </button>
        </div>
      ) : (
        <div className="studio-controls">
          <button
            type="button"
            className="studio-bg-btn"
            disabled={shooting}
            aria-pressed={paused}
            onClick={togglePause}
          >
            {paused ? 'Resume camera' : 'Pause camera'}
          </button>

          {isHost && (
            <button
              type="button"
              className="studio-opt-btn studio-bg-btn"
              disabled={shooting}
              onClick={() => switchLayout(split ? 'set' : 'windows')}
            >
              {split ? 'Split frame' : 'Shared set'} · Switch
            </button>
          )}
          {statusReadyText && (
            <span className="studio-ready-count" role={pausedPeers.length > 0 ? 'status' : undefined}>
              {statusReadyText}
            </span>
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
            <button
              type="button"
              className="studio-copy-btn"
              aria-pressed={!!selfMember?.ready}
              onClick={() => updateSelfParticipant({ ready: !selfMember?.ready })}
            >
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
      )}

      {/* Drawers */}
      <AnimatePresence>
        {isLandscapeMobile && panelOpen && (
          <motion.div
            key="tools-drawer"
            className="studio-tools-panel"
            role="dialog"
            aria-label={isHost ? 'Studio tools' : 'Studio settings'}
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 18 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
          >
            <div className="studio-tools-header">
              <span className="studio-bg-picker-label">{isHost ? 'Studio tools' : 'Settings'}</span>
              <button
                type="button"
                className="studio-drawer-close"
                onClick={() => setShowToolsDrawer(false)}
                aria-label="Close panel"
              >
                <X size={16} />
              </button>
            </div>

            {isHost && (
              <>
                <div className="studio-layout-seg" role="group" aria-label="Studio layout">
                  <button
                    type="button"
                    className={`studio-layout-seg-btn ${!split ? 'active' : ''}`}
                    aria-pressed={!split}
                    disabled={shooting}
                    onClick={() => switchLayout('set')}
                  >
                    Shared set
                  </button>
                  <button
                    type="button"
                    className={`studio-layout-seg-btn ${split ? 'active' : ''}`}
                    aria-pressed={split}
                    disabled={shooting}
                    onClick={() => switchLayout('windows')}
                  >
                    Split frame
                  </button>
                </div>

                <div className="studio-mode-tabs studio-tools-tabs" role="tablist" aria-label="Tools sections">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsTab === 'background'}
                    className={`studio-mode-tab studio-tools-tab ${toolsTab === 'background' ? 'active' : ''}`}
                    onClick={() => setToolsTab('background')}
                  >
                    <ImageIcon size={13} /> Background
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={toolsTab === 'settings'}
                    className={`studio-mode-tab studio-tools-tab ${toolsTab === 'settings' ? 'active' : ''}`}
                    onClick={() => setToolsTab('settings')}
                  >
                    <Sliders size={13} /> Settings
                  </button>
                </div>
              </>
            )}

            <div className="studio-tools-body">
              {isHost && toolsTab === 'background' ? bgPickerContent : settingsContent}
            </div>
          </motion.div>
        )}

        {!isLandscapeMobile && showBgPicker && (
          <motion.div
            key="bg-picker"
            className="studio-bg-picker"
            role="dialog"
            aria-label="Studio Backgrounds"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
          >
            {bgPickerContent}
          </motion.div>
        )}

        {!isLandscapeMobile && showQualityControls && (
          <motion.div
            key="quality-panel"
            className="studio-quality-panel"
            role="dialog"
            aria-label="Studio Settings"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ type: 'spring', stiffness: 300, damping: 26 }}
          >
            {settingsContent}
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export const StudioRoom = memo(StudioRoomComponent);
