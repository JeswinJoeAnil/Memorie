import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Camera, Sparkles, Users } from 'lucide-react';
import { ASSETS, BACKGROUNDS, customTemplates, filters, frames, stickers } from './constants/assets.js';
import { getPreviewPhotos, getStripPhotos } from './utils/stripPhotos.js';
import { useBoothCamera } from './hooks/useBoothCamera.js';
import { photoUrl, releasePhoto, rollUrls } from './utils/photoSources.js';
import { Feature } from './components/Feature.jsx';
import { clearDraft, loadDraft, saveDraft } from './utils/draftStorage.js';
import { generateShuffleDecorations, triggerMagicFlashOnStrip } from './utils/shuffleDecorations.js';
import { getFormattedTimestamp } from './utils/timestamp.js';
import { AmbientLayers } from './components/AmbientLayers.jsx';
import { SiteChrome } from './components/SiteChrome.jsx';
import { Hero } from './components/Hero.jsx';
import { CameraBooth } from './components/CameraBooth.jsx';
import { CameraEditor } from './components/CameraEditor.jsx';
import { TemplateRail } from './components/TemplateRail.jsx';
import { Footer } from './components/Footer.jsx';
import { NotFound } from './components/NotFound.jsx';
import { invitedRoomCode } from './utils/roomCode.js';

const studioEnabled = import.meta.env.VITE_ENABLE_STUDIO !== 'false';
const loadStudio = studioEnabled ? () => import('./components/Studio/StudioMode.jsx') : null;
const loadEditor = () => import('./components/EditorTools.js');

function clearStudioInvite() {
  const url = new URL(window.location.href);
  if (url.searchParams.has('studio')) {
    url.searchParams.delete('studio');
    window.history.replaceState(window.history.state, '', url);
  }
}

function readPage() {
  const url = new URL(window.location.href);
  const base = import.meta.env.BASE_URL;
  if (![base, base.slice(0, -1), base + 'index.html', '/', '/index.html'].includes(url.pathname)) return '404';
  return url.searchParams.get('page') === 'editor' || url.hash === '#editor' ? 'editor' : 'capture';
}

export default function App() {
  const [mode, setMode] = useState(4);
  const [timer, setTimer] = useState(3);
  const [captured, setCaptured] = useState([]);
  const [timestamp, setTimestamp] = useState(getFormattedTimestamp);
  const [fitSettings, setFitSettings] = useState({});
  const [photoScales, setPhotoScales] = useState({});
  const [activeFilter, setActiveFilter] = useState(filters[0]);
  const [frame, setFrame] = useState(frames[0]);
  const [audioOn, setAudioOn] = useState(false);
  const [trackIndex, setTrackIndex] = useState(0);
  const audioRef = useRef(null);
  const shutterRef = useRef(null);

  const [developing, setDeveloping] = useState(null);
  const [flashOn, setFlashOn] = useState(true);
  const [resultImage, setResultImage] = useState(null);
  const [decorations, setDecorations] = useState([]);
  const [activeDecoId, setActiveDecoId] = useState(null);
  const [doodlePaths, setDoodlePaths] = useState([]);
  const [doodleBrush, setDoodleBrush] = useState({ color: '#ff5aaf', size: 6, shadow: 0 });
  const [accent, setAccent] = useState('#ff5aaf');
  const [stripBackground, setStripBackground] = useState(BACKGROUNDS[0]);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [grain, setGrain] = useState(36);
  const [lightLeak, setLightLeak] = useState(28);
  const [vignette, setVignette] = useState(16);
  const [editorTab, setEditorTab] = useState('filters');
  const [stripTab, setStripTab] = useState('text');
  const [mirrorOn, setMirrorOn] = useState(true);
  const [gifMode, setGifMode] = useState(null);
  const [capturedAnimations, setCapturedAnimations] = useState({});
  const [currentPage, setCurrentPage] = useState(readPage);
  const [isStudioOpen, setStudioOpen] = useState(() => studioEnabled && Boolean(invitedRoomCode()));
  // Room membership outlives the camera view, but only in this tab.
  const [studioSession, setStudioSession] = useState(null);
  const [studioEnded, setStudioEnded] = useState(false);
  const camera = useBoothCamera(currentPage === 'capture', isStudioOpen);
  const stripElementRef = useRef(null);
  const [storageWarning, setStorageWarning] = useState('');
  const restoredRef = useRef(false);
  const [keepDraft, setKeepDraft] = useState(() => {
    try { return localStorage.getItem('memorie-draft-disabled') !== 'true'; }
    catch { return true; }
  });

  const changeDraft = useCallback(async event => {
    const enabled = event.target.checked;
    if (!enabled && captured.length && !window.confirm('Remove the saved draft from this device? Your open strip will stay here until you close or reload this page.')) return;
    setKeepDraft(enabled);
    try {
      if (enabled) localStorage.removeItem('memorie-draft-disabled');
      else localStorage.setItem('memorie-draft-disabled', 'true');
    } catch { /* The choice still applies for this tab. */ }
    if (!enabled) {
      try { await clearDraft(); setStorageWarning(''); }
      catch { setStorageWarning('The saved draft could not be removed. Check browser storage for this site.'); }
    }
  }, [captured.length]);

  const [draftReady, setDraftReady] = useState(false);
  const roll = useRef(new Set());
  useEffect(() => {
    const next = rollUrls(captured, capturedAnimations);
    for (const src of roll.current) if (!next.has(src)) releasePhoto(src);
    roll.current = next;
  }, [captured, capturedAnimations]);
  useEffect(() => () => roll.current.forEach(releasePhoto), []);

  /* Restore the existing on-device draft before accepting new shots. */
  useEffect(() => {
    // A failed deletion or a different tab may leave a draft behind. Never
    // reopen a saved image when this device has opted out of persistence.
    if (!keepDraft) {
      restoredRef.current = true;
      setDraftReady(true);
      return;
    }
    let live = true;
    loadDraft().then((d) => {
      if (!live) {
        d?.captured?.forEach(releasePhoto);
        return;
      }
      if (!d) {
        restoredRef.current = true;
        return;
      }
      try {
        prevCapturedLength.current = d.captured?.length || 0;
        if (Array.isArray(d.captured)) setCaptured(d.captured.filter((x) => typeof x === 'string').slice(0, 6));
        if (typeof d.mode === 'number' && [1, 2, 3, 4, 6].includes(d.mode)) setMode(d.mode);
        if (d.frameId) {
          const f = [...frames, ...customTemplates].find((x) => x.id === d.frameId);
          if (f) setFrame(f);
        }
        if (d.filterId) {
          const fl = filters.find((x) => x.id === d.filterId);
          if (fl) setActiveFilter(fl);
        }
        if (d.timestamp?.time && d.timestamp?.date) setTimestamp(d.timestamp);
        if (Array.isArray(d.decorations)) setDecorations(d.decorations);
        if (Array.isArray(d.doodlePaths)) setDoodlePaths(d.doodlePaths);
        if (d.fitSettings && typeof d.fitSettings === 'object') setFitSettings(d.fitSettings);
        if (d.photoScales && typeof d.photoScales === 'object') setPhotoScales(d.photoScales);
        if (d.stripBackground?.id) {
          const bg = BACKGROUNDS.find((x) => x.id === d.stripBackground.id);
          if (bg) setStripBackground(bg);
        }
        if (typeof d.accent === 'string') setAccent(d.accent);
        if (typeof d.zoom === 'number' && d.zoom >= 0.5 && d.zoom <= 2) setZoom(d.zoom);
        if (typeof d.rotation === 'number' && d.rotation >= -45 && d.rotation <= 45) setRotation(d.rotation);
        if (typeof d.grain === 'number') setGrain(d.grain);
        if (typeof d.lightLeak === 'number') setLightLeak(d.lightLeak);
        if (typeof d.vignette === 'number') setVignette(d.vignette);
        if (d.doodleBrush?.color) setDoodleBrush(d.doodleBrush);
      } finally {
        restoredRef.current = true;
      }
    }).catch(() => {
      if (live) {
        restoredRef.current = false;
        setStorageWarning('Your saved draft could not be opened. Export this session before leaving.');
      }
    }).finally(() => {
      if (live) setDraftReady(true);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Autosave draft (debounced) — skipped until restore finishes so reload never wipes */
  useEffect(() => {
    if (!restoredRef.current || !keepDraft) return;
    let saved = false;
    const persist = () => {
      if (saved) return;
      saved = true;
      saveDraft({
        captured: captured.slice(0, 6), mode, frameId: frame.id, filterId: activeFilter.id, timestamp,
        decorations, doodlePaths,
        fitSettings, photoScales, stripBackground, accent, zoom, rotation, grain, lightLeak, vignette, doodleBrush,
      }).then(() => setStorageWarning('')).catch(() => setStorageWarning('Draft could not be saved. Check device storage or download your strip before leaving.'));
    };
    // Remove discarded photos from the on-device draft promptly.
    const t = window.setTimeout(persist, captured.length ? 350 : 0);
    const onVisibility = () => { if (document.hidden) persist(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', persist);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', persist);
    };
  }, [keepDraft, captured, mode, frame.id, activeFilter.id, timestamp, decorations, doodlePaths, fitSettings, photoScales, stripBackground, accent, zoom, rotation, grain, lightLeak, vignette, doodleBrush]);

  /* An animated clip or an unsaved roll cannot be recovered from a draft. */
  useEffect(() => {
    if (!developing && !Object.keys(capturedAnimations).length &&
        (!captured.length || (keepDraft && !storageWarning))) return;
    const onBeforeUnload = e => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [developing, capturedAnimations, captured.length, keepDraft, storageWarning]);

  useEffect(() => {
    if (!audioRef.current) return;
    audioRef.current.volume = 0.55;
    if (audioOn) {
      audioRef.current.play().catch(() => { });
    } else {
      audioRef.current.pause();
    }
  }, [audioOn, trackIndex]);

  useEffect(() => {
    if (!audioOn || shutterRef.current) return;
    const sound = new Audio(ASSETS.shutter);
    sound.volume = 0.45;
    shutterRef.current = sound;
  }, [audioOn]);

  const selectedFilter = useMemo(() => ({
    ...activeFilter,
    css: activeFilter.css === 'none' ? '' : `${activeFilter.css} contrast(${1 + grain / 420}) brightness(${1 + lightLeak / 600})`,
  }), [activeFilter, grain, lightLeak]);

  const stripPhotos = useMemo(() => getStripPhotos(captured, mode), [captured, mode]);

  /* Preview-only filler for Hero / template thumbnails. Never exported. */
  const previewPhotos = useMemo(() => getPreviewPhotos(captured, mode), [captured, mode]);

  const stripComplete = captured.length >= mode && mode > 0;
  const missingCount = Math.max(0, mode - captured.length);

  const handleModeChange = useCallback((nextMode) => {
    if (nextMode === mode) return;
    if (captured.length > nextMode) {
      const hidden = captured.length - nextMode;
      const ok = window.confirm(
        `Switch to ${nextMode} photos? The last ${hidden} captured photo${hidden === 1 ? '' : 's'} will be removed from the strip.`
      );
      if (!ok) return;
      setCaptured((prev) => prev.slice(0, nextMode));
      // Trim animation entries for removed slots
      setCapturedAnimations((prev) => {
        const next = {};
        for (const [k, v] of Object.entries(prev)) {
          if (Number(k) < nextMode) next[k] = v;
        }
        return next;
      });
    }
    if (frame.type === 'custom' && frame.slots !== nextMode) setFrame(frames[0]);
    setMode(nextMode);
  }, [captured.length, mode, frame]);

  const nextTrack = useCallback(() => {
    setTrackIndex((prev) => (prev + 1) % ASSETS.playlist.length);
  }, []);

  const toggleAudio = useCallback(() => {
    setAudioOn((v) => !v);
  }, []);

  const playShutter = useCallback(() => {
    if (!audioOn || !shutterRef.current) return;
    const s = shutterRef.current;
    s.currentTime = 0;
    s.play().catch(() => { });
  }, [audioOn]);

  const onStartBooth = useCallback(() => {
    camera.request();
    requestAnimationFrame(() => {
      const target = document.querySelector('.camera-stage') || document.querySelector('#booth');
      target?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
    });
  }, [camera.request]);

  const [shuffleUndo, setShuffleUndo] = useState(null);

  const handleShuffle = useCallback(() => {
    /* Save current state for undo */
    setShuffleUndo({
      frame,
      filter: activeFilter,
      accent,
      decorations: [...decorations],
    });

    const randomFrame = frames[Math.floor(Math.random() * frames.length)];
    setFrame(randomFrame);

    const randomFilter = filters[Math.floor(Math.random() * filters.length)];
    setActiveFilter(randomFilter);

    const accents = ['#ff5aaf', '#5ac8ff', '#b45aff', '#5aff8c', '#ffea5a', '#111111'];
    setAccent(accents[Math.floor(Math.random() * accents.length)]);

    setDecorations(generateShuffleDecorations(stickers));
    setActiveDecoId(null);
    triggerMagicFlashOnStrip();
  }, [frame, activeFilter, accent, decorations]);

  const handleUndoShuffle = useCallback(() => {
    if (!shuffleUndo) return;
    setFrame(shuffleUndo.frame);
    setActiveFilter(shuffleUndo.filter);
    setAccent(shuffleUndo.accent);
    setDecorations(shuffleUndo.decorations);
    setShuffleUndo(null);
  }, [shuffleUndo]);

  const navigate = useCallback((page) => {
    const target = import.meta.env.BASE_URL + (page === 'editor' ? '?page=editor' : '');
    if (location.pathname + location.search + location.hash !== target) history.pushState(null, '', target);
    if (page === 'editor') loadEditor().catch(() => {}); // overlap the existing exit transition
    setCurrentPage(page);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (readPage() === 'editor' && location.hash === '#editor') history.replaceState(null, '', import.meta.env.BASE_URL + '?page=editor');
    const sync = () => setCurrentPage(readPage());
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  const prevCapturedLength = useRef(0);
  useEffect(() => {
    const wasGrowing = captured.length > prevCapturedLength.current;
    const isFull = captured.length >= mode && captured.length > 0;
    prevCapturedLength.current = captured.length;

    if (isFull && wasGrowing && currentPage === 'capture') {
      navigate('editor');
    }
  }, [captured.length, mode, currentPage, navigate]);

  const goToEditor = useCallback(() => navigate('editor'), [navigate]);
  const goToCapture = useCallback(() => navigate('capture'), [navigate]);
  const goToHome = goToCapture;

  const openStudio = useCallback(() => {
    if (studioSession && camera.stream) camera.handOff();
    setStudioEnded(false);
    setStudioOpen(true);
  }, [studioSession, camera.stream, camera.handOff]);

  const closeStudio = useCallback(() => {
    setStudioOpen(false);
    setStudioSession(null);
    clearStudioInvite();
  }, []);

  const handleStudioEnded = useCallback(() => {
    closeStudio();
    setStudioEnded(true);
  }, [closeStudio]);

  const handleStudioCapture = useCallback((photos, studioShotCount, session) => {
    /* Push group photos into the captured state and transition to strip editor */
    const photoList = Array.isArray(photos) ? photos : [photos];
    const count = studioShotCount || photoList.length;
    setFrame(prev => prev.type === 'custom' && prev.slots !== count ? frames[0] : prev);
    // Each source already contains the whole room. Keep edge participants
    // visible in portrait windows and discard transforms from the previous roll.
    setMode(count);
    setFitSettings(Object.fromEntries(photoList.map((_, i) => [i, 'contain'])));
    setPhotoScales({});
    setZoom(1);
    setRotation(0);
    setCapturedAnimations({});
    setCaptured(photoList.map(photo => photo instanceof Blob ? photoUrl(photo) : photo));
    setTimestamp(getFormattedTimestamp());
    setResultImage(null);
    setStudioSession(session);
    setStudioOpen(false);
    clearStudioInvite();
    navigate('editor');
  }, [navigate]);

  const studioStatus = isStudioOpen ? null : studioSession ? (
    <div className="studio-session-strip">
      <span role="status">Studio <strong>{studioSession.code}</strong> · Video paused</span>
      {currentPage === 'editor' && captured.length > 0 && <span>Save this strip before the next take.</span>}
      <button type="button" onClick={closeStudio}>
        {studioSession.isHost ? 'End Studio for everyone' : 'Leave Studio'}
      </button>
    </div>
  ) : studioEnded && (
    <div className="studio-session-strip">
      <span role="status">The Studio session has ended.</span>
      <button type="button" onClick={() => setStudioEnded(false)}>Dismiss</button>
    </div>
  );

  return (
    <main>
      <AmbientLayers />
      {storageWarning && <div role="alert" className="draft-warning">{storageWarning}</div>}
      <SiteChrome
        audioOn={audioOn}
        toggleAudio={toggleAudio}
        nextTrack={nextTrack}
        currentPage={currentPage}
        capturedCount={captured.length}
        onGoToEditor={goToEditor}
        onGoHome={goToHome}
        onStudioOpen={studioEnabled ? openStudio : undefined}
      />
      {loadStudio && (isStudioOpen || studioSession) && draftReady && (
        <Feature label="Studio" load={loadStudio} onCancel={closeStudio}>
          {({ StudioMode }) => (
            <StudioMode
              existingPhotoCount={captured.length}
              existingStream={camera.stream}
              onStreamBorrowed={camera.handOff}
              isOpen={isStudioOpen}
              onClose={closeStudio}
              onSessionEnded={handleStudioEnded}
              onCaptureComplete={handleStudioCapture}
            />
          )}
        </Feature>
      )}
      <audio
        ref={audioRef}
        src={ASSETS.playlist[trackIndex]}
        preload="none"
        onEnded={nextTrack}
        onPlay={(e) => { e.currentTarget.volume = 0.55; }}
        crossOrigin="anonymous"
      />

      <AnimatePresence mode="wait">
        {currentPage === '404' ? (
          <motion.div
            key="notfound-page"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <NotFound onGoHome={goToHome} onOpenLab={goToEditor} />
            <Footer />
          </motion.div>
        ) : currentPage === 'capture' ? (
          <motion.div
            key="capture-page"
            initial={{ opacity: 0, x: -40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -40, transition: { duration: 0.16 } }}
            transition={{ type: 'spring', stiffness: 80, damping: 18 }}
          >
            <Hero
              inStudio={Boolean(studioSession)}
              onStudioOpen={studioEnabled ? openStudio : undefined}
              onStart={onStartBooth}
              photos={previewPhotos}
              filter={selectedFilter}
              timestamp={timestamp}
            />
            {studioStatus}
            <section id="booth" className="studio-grid">
              <CameraBooth
                disabled={!draftReady || isStudioOpen}
                keepDraft={keepDraft}
                onDraftChange={changeDraft}
                onComplete={goToEditor}
                mode={mode}
                setMode={handleModeChange}
                timer={timer}
                setTimer={setTimer}
                activeFilter={selectedFilter}
                captured={captured}
                setCaptured={setCaptured}
                timestamp={timestamp}
                setTimestamp={setTimestamp}
                flashOn={flashOn}
                setFlashOn={setFlashOn}
                mirrorOn={mirrorOn}
                setMirrorOn={setMirrorOn}
                onCapture={playShutter}
                camera={camera}
                gifMode={gifMode}
                setGifMode={setGifMode}
                setCapturedAnimations={setCapturedAnimations}
              />
              <CameraEditor
                activeFilter={activeFilter}
                setActiveFilter={setActiveFilter}
                grain={grain}
                setGrain={setGrain}
                lightLeak={lightLeak}
                setLightLeak={setLightLeak}
                vignette={vignette}
                setVignette={setVignette}
                editorTab={editorTab}
                setEditorTab={setEditorTab}
              />
            </section>
            <TemplateRail frame={frame} setFrame={setFrame} photos={previewPhotos} filter={selectedFilter} accent={accent} mode={mode} compact />
            {captured.length > 0 && (
              <motion.div
                className="go-to-editor-bar"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 }}
              >
                <div className="editor-bar-inner">
                  <div className="editor-bar-info">
                    <span className="editor-bar-count">{captured.length}/{mode}</span>
                    <span>{stripComplete ? 'photos captured' : `${missingCount} more needed`}</span>
                  </div>
                  <button type="button" className="editor-bar-btn" onClick={goToEditor}>
                    {stripComplete ? 'Edit & Download →' : 'Continue Editing →'}
                  </button>
                </div>
              </motion.div>
            )}

            <Footer />
          </motion.div>
        ) : (
          <div key="editor-page" className="editor-page">
            <header className={studioSession ? 'editor-page-header with-studio' : 'editor-page-header'}>
              <div className="editor-return-actions">
                <button type="button" className="back-to-booth-btn" aria-label="Back to Booth" onClick={goToCapture}>
                  <ArrowLeft size={18} />
                  <span>Back to Booth</span>
                </button>
                {studioSession && (
                  <button type="button" className="return-to-studio-btn" onClick={openStudio}>
                    <Users size={16} />
                    <span>Return to Studio</span>
                  </button>
                )}
              </div>
              <div className="editor-page-title">
                <Sparkles size={16} />
                <span>Edit & Download</span>
              </div>
              <button type="button" className="retake-btn" aria-label="Retake" onClick={goToCapture}>
                <Camera size={16} />
                <span>Retake</span>
              </button>
            </header>
            {studioStatus}

            <div className="editor-split">
              {!draftReady ? <p role="status">Opening draft…</p> : captured.length === 0 ? (
                <div className="editor-empty" role="status" style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '48px 20px', background: 'rgba(255,255,255,.7)', borderRadius: 16 }}>
                  <h2 style={{ margin: '0 0 8px' }}>No photos yet</h2>
                  <p style={{ margin: '0 0 16px', color: '#655d56' }}>Capture photos or import images to start editing. We never fill your strip with sample photos.</p>
                  <button type="button" className="editor-bar-btn" onClick={goToCapture}>
                    Back to Booth
                  </button>
                </div>
              ) : (
              <Feature label="the editor" load={loadEditor} onCancel={goToCapture}>
                {({ PhotoResult, StripEditor, MemoryLab }) => <>
              <div id="strip-preview" className="editor-strip-col">
                <div className="editor-strip-canvas">
                  {!stripComplete && (
                    <p role="status" style={{ textAlign: 'center', fontSize: 13, fontWeight: 700, color: '#8e104d', background: '#ffe0ed', borderRadius: 12, padding: '8px 12px', margin: '0 0 12px' }}>
                      Strip incomplete ({captured.length}/{mode}) — export will include only your {captured.length} photo{captured.length === 1 ? '' : 's'}.
                    </p>
                  )}
                  <PhotoResult
                    developing={developing}
                    frame={frame}
                    photos={stripPhotos}
                    filter={selectedFilter}
                    accent={accent}
                    decorations={decorations}
                    setDecorations={setDecorations}
                    activeDecoId={activeDecoId}
                    setActiveDecoId={setActiveDecoId}
                    doodlePaths={doodlePaths}
                    setDoodlePaths={setDoodlePaths}
                    doodleBrush={doodleBrush}
                    stripTab={stripTab}
                    zoom={zoom}
                    rotation={rotation}
                    vignette={vignette}
                    fitSettings={fitSettings}
                    photoScales={photoScales}
                    setPhotoScales={setPhotoScales}
                    timestamp={timestamp}
                    stripBackground={stripBackground}
                    stripElementRef={stripElementRef}
                    capturedAnimations={capturedAnimations}
                  />
                </div>
              </div>

              <div className="editor-controls-col">
                <div className="editor-controls-card">
                  <div className="magic-shuffle-row">
                    <button className="magic-btn" onClick={handleShuffle}>
                      <span className="sparkle-icon">✦</span>
                      MAGIC SHUFFLE
                    </button>
                    {shuffleUndo && (
                      <button type="button" className="pill-button undo-btn" onClick={handleUndoShuffle}>
                        ↩ Undo
                      </button>
                    )}
                  </div>
                </div>

                <div className="editor-controls-card">
                  <TemplateRail inEditor frame={frame} setFrame={setFrame} photos={previewPhotos} filter={selectedFilter} accent={accent} mode={mode} compact />
                </div>

                <div className="editor-controls-card">
                  <CameraEditor
                    activeFilter={activeFilter}
                    setActiveFilter={setActiveFilter}
                    grain={grain}
                    setGrain={setGrain}
                    lightLeak={lightLeak}
                    setLightLeak={setLightLeak}
                    vignette={vignette}
                    setVignette={setVignette}
                    editorTab={editorTab}
                    setEditorTab={setEditorTab}
                  />
                </div>

                <div className="editor-controls-card">
                  <StripEditor
                    decorations={decorations}
                    setDecorations={setDecorations}
                    activeDecoId={activeDecoId}
                    setActiveDecoId={setActiveDecoId}
                    doodlePaths={doodlePaths}
                    setDoodlePaths={setDoodlePaths}
                    doodleBrush={doodleBrush}
                    setDoodleBrush={setDoodleBrush}
                    accentColor={accent}
                    zoom={zoom}
                    setZoom={setZoom}
                    rotation={rotation}
                    setRotation={setRotation}
                    stripTab={stripTab}
                    setStripTab={setStripTab}
                    fitSettings={fitSettings}
                    setFitSettings={setFitSettings}
                    mode={mode}
                    onShuffle={handleShuffle}
                    onUndoShuffle={handleUndoShuffle}
                    canUndoShuffle={!!shuffleUndo}
                    stripBackground={stripBackground}
                    setStripBackground={setStripBackground}
                  />
                </div>

                <div id="downloads" className="editor-controls-card editor-export-card">
                  <div className="paper-note">All set! <Sparkles size={16} /></div>
                  <p>Export your memory</p>
                  <MemoryLab
                    frame={frame}
                    photos={stripPhotos}
                    filter={selectedFilter}
                    developing={developing}
                    setDeveloping={setDeveloping}
                    mode={mode}
                    resultImage={resultImage}
                    setResultImage={setResultImage}
                    stripElementRef={stripElementRef}
                    capturedAnimations={capturedAnimations}
                  />
                </div>
              </div>
                </>}
              </Feature>
              )}
            </div>

            <Footer />
          </div>
        )}
      </AnimatePresence>
    </main>
  );
}
