import { useEffect, useRef, useState } from 'react';
import { segmentationManager } from '../segmentation/segmentationManager.js';
import { StudioCompositor } from '../compositor/StudioCompositor.js';
import { backgroundStatus } from '../compositor/backgroundRenderer.js';
import { PerfMonitor } from './perfMonitor.js';
import { getTierConfig } from './deviceTier.js';
import { createFrameScheduler } from './frameScheduler.js';

export function useStudioRenderer({
  canvas, background, split, sceneParticipants, showDebug, setError,
}) {
  const schedulerRef = useRef(null);
  const monitorRef = useRef(null);
  const options = useRef({});
  const engineRef = useRef(null);
  const sceneRef = useRef([]);
  const [modelState, setModelState] = useState('loading');
  const [retry, setRetry] = useState(0);
  const [perfTier, setPerfTier] = useState(() => segmentationManager.getTier());
  const [perfSnap, setPerfSnap] = useState({ fps: 0, avgSegMs: 0, avgRenderMs: 0 });

  useEffect(() => {
    const monitor = new PerfMonitor({ tier: segmentationManager.getTier(), onChange: setPerfTier });
    monitorRef.current = monitor;
    let snapTimer = 0;
    const scheduler = createFrameScheduler(() => {
      const start = performance.now();
      const { background, split, showDebug } = options.current;
      const scene = sceneRef.current;
      for (const part of scene) {
        const clock = scheduler.info(part.video);
        if (clock) {
          part.frameId = clock.frameId;
          part.lastFrameAt = clock.lastFrameAt;
        }
      }
      try {
        engine.renderFrame({ background, split, sceneParticipants: scene });
      } catch {
        setError('The preview was interrupted. Check your cameras or try Split frame.');
        return;
      }
      const end = performance.now();
      monitor.record(start, end);
      if (end - snapTimer > 500) {
        snapTimer = end;
        if (!split && backgroundStatus(background) === 'error') {
          setError('The selected background could not open. Choose a different background.');
        }
        if (!split && scene.some(p => !p.paused && segmentationManager.getStatus(p.peerId) === 'error')) {
          setModelState('error');
        }
        if (import.meta.env.DEV && showDebug) {
          const { avgSegMs, backend } = segmentationManager.getStats();
          setPerfSnap({ ...monitor.snapshot(), avgSegMs, backend });
        }
      }
    });
    schedulerRef.current = scheduler;
    const engine = new StudioCompositor(canvas.current, scheduler.request);
    engineRef.current = engine;
    const visibility = () => {
      if (document.hidden) {
        segmentationManager.clearParticipants();
        monitor.reset();
      }
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      scheduler.destroy();
      schedulerRef.current = null;
      engine.destroy();
      engineRef.current = null;
      // StudioMode owns the model for the session. The view owns frame buffers.
      segmentationManager.clearParticipants();
    };
  }, [canvas, setError]);

  useEffect(() => {
    options.current = { background, split, showDebug };
    schedulerRef.current.request();
  }, [background, split, showDebug]);

  useEffect(() => {
    if (split) {
      // Keep a loaded model for quick switching, but skip the entire
      // model download and all per-camera buffers for Split-only sessions.
      segmentationManager.clearParticipants();
      return;
    }
    let active = true;
    setModelState('loading');
    segmentationManager.init(retry > 0).then(ready => {
      if (!active) return;
      setModelState(ready ? 'ready' : 'error');
      schedulerRef.current?.request();
    });
    return () => { active = false; };
  }, [split, retry]);

  useEffect(() => {
    const cfg = getTierConfig(perfTier);
    segmentationManager.setTier(perfTier);
    const engine = engineRef.current;
    engine.setCompositeSize(cfg.compositeWidth, cfg.compositeHeight);
    engine.setQualityFlags(cfg);
    schedulerRef.current.request();
  }, [perfTier]);

  useEffect(() => {
    const scene = sceneParticipants.map(part => ({ ...part }));
    sceneRef.current = scene;
    for (const part of scene) {
      if (part.paused || !part.video) segmentationManager.removeParticipant(part.peerId);
    }
    schedulerRef.current.sync(scene);
  }, [sceneParticipants]);

  function selectTier(tier) {
    const monitor = monitorRef.current;
    monitor.preferred = monitor.tier = tier;
    monitor.reset();
    setPerfTier(tier);
  }

  function retryCutouts() {
    segmentationManager.destroy();
    setRetry(n => n + 1);
  }

  return { engineRef, sceneRef, perfSnap, perfTier, selectTier, modelState, retryCutouts };
}
