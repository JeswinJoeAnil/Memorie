import { TemplateSlot } from './TemplateSlot.jsx';
import { GradedPhoto } from './GradedPhoto.jsx';
import { AnimatedSlot } from './AnimatedSlot.jsx';
import React, { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { asset } from '../constants/assets.js';
import { DraggableDeco } from './DraggableDeco.jsx';
import { DraggablePhoto } from './DraggablePhoto.jsx';
import { DoodleCanvas } from './DoodleCanvas.jsx';

function PhotoResultComponent({
  frame,
  photos,
  filter,
  accent,
  decorations,
  setDecorations,
  activeDecoId,
  setActiveDecoId,
  doodlePaths,
  setDoodlePaths,
  doodleBrush,
  stripTab,
  zoom,
  rotation,
  vignette,
  fitSettings,
  timestamp,
  photoScales,
  setPhotoScales,
  stripBackground,
  stripElementRef,
  capturedAnimations,
  developing,
}) {
  const wrapperRef = useRef(null);
  const stripRef = useRef(null);
  const [scale, setScale] = useState(1);
  const [marginBottomVal, setMarginBottomVal] = useState(0);
  const [previewW, setPreviewW] = useState(380);

  const isCustom = frame.type === 'custom';

  // The observer follows geometry changes on the same strip. Re-reading
  // offsets synchronously on every template click forces a second layout.
  const layoutKey = typeof ResizeObserver === 'undefined' ? frame.id + ':' + photos.length : isCustom;
  useLayoutEffect(() => {
    if (!wrapperRef.current || !stripRef.current) return;
    const compute = () => {
      if (!wrapperRef.current || !stripRef.current) return;
      const wW = wrapperRef.current.clientWidth - 32;
      const wH = wrapperRef.current.clientHeight - 32;
      const sW = stripRef.current.offsetWidth || 380;
      const sH = stripRef.current.offsetHeight || 800;
      if (!sW || !sH || wW <= 0 || wH <= 0) return;
      const s = Math.min(wW / sW, wH / sH, 1);
      setScale(s);
      setMarginBottomVal(s < 1 ? -(sH * (1 - s)) : 0);

      setPreviewW(sW);
    };
    compute();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', compute);
      return () => window.removeEventListener('resize', compute);
    }
    const ro = new ResizeObserver(compute);
    ro.observe(wrapperRef.current);
    ro.observe(stripRef.current);
    return () => ro.disconnect();
  }, [layoutKey]);

  const onStripBackdropClick = useCallback((e) => {
    if (e.target === e.currentTarget) setActiveDecoId(null);
  }, [setActiveDecoId]);

  const setStripNode = useCallback((node) => {
    stripRef.current = node;
    if (stripElementRef) stripElementRef.current = node;
  }, [stripElementRef]);

  // ── Custom Template Overlay Rendering ──
  if (isCustom) {
    // frame.image is now the eagerly-imported URL; fall back to asset() for legacy string paths
    const templateImgSrc = frame.image?.startsWith?.('data:') || frame.image?.startsWith?.('blob:') || frame.image?.startsWith?.('/') || frame.image?.startsWith?.('http') ? frame.image : asset(frame.image || frame.imagePath);
    const slots = frame.photoSlots || [];
    // Use the template's native aspect ratio to set the preview height
    const stripWidth = 380;
    const stripHeight = stripWidth / frame.aspectRatio;

    return (
      <div ref={wrapperRef} className="strip-scale-wrapper">
        <div
          ref={setStripNode}
          className="photo-result photo-result-custom"
          role="group"
          aria-label={`Photo strip preview using the ${frame.name} custom template with ${photos.length} photos`}
          style={{
            '--accent': accent,
            width: `${stripWidth}px`,
            height: `${stripHeight}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top center',
            marginBottom: `${marginBottomVal}px`,
            position: 'relative',
            overflow: 'hidden',
          }}
          onClick={onStripBackdropClick}
        >
          {/* Photos positioned at slot coordinates behind the overlay */}
          {slots.map((slot, index) => {
            const photo = photos[index];
            if (!photo) return null;
            const pScale = photoScales?.[index] || { x: 1, y: 1 };
            const anim = capturedAnimations?.[index];
            const sharedStyle = {
              width: '100%',
              height: '100%',
              objectFit: fitSettings?.[index] === 'contain' ? 'contain' : 'cover',
              transform: `scale(${(pScale.x ?? 1) * zoom}, ${(pScale.y ?? 1) * zoom}) rotate(${rotation}deg)`,
              transformOrigin: 'center center',
            };
            return (
              <TemplateSlot key={index} slot={slot}>
                {anim ? (
                  <AnimatedSlot
                    filter={filter}
                    paused={Boolean(developing)}
                    frames={anim.frames}
                    index={index}
                    alt={`Animated photo ${index + 1} in the strip`}
                    tabIndex={0}
                    style={sharedStyle}
                  />
                ) : (
                  <GradedPhoto filter={filter} index={index}
                    src={photo}
                    alt={`Photo ${index + 1} in the strip`}
                    tabIndex={0}
                    style={sharedStyle}
                  />
                )}
              </TemplateSlot>
            );
          })}

          {/* Template overlay on top */}
          <img
            src={templateImgSrc}
            alt=""
            aria-hidden="true"
            className="custom-template-overlay"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
              zIndex: 10,
            }}
          />

          <DoodleCanvas stripTab={stripTab} doodlePaths={doodlePaths} setDoodlePaths={setDoodlePaths} doodleBrush={doodleBrush} previewWidth={previewW} />

          <div className="decorations-layer" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 22 }}>
            {decorations.map(deco => (
              <DraggableDeco previewScale={scale} key={`${deco.id}-${deco.dragKey || 0}`} deco={deco} setDecorations={setDecorations} isActive={activeDecoId === deco.id} setActiveDecoId={setActiveDecoId} />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Default Template Rendering (unchanged) ──
  return (
    <div ref={wrapperRef} className="strip-scale-wrapper">
      <div
        ref={setStripNode}
        className={`photo-result frame-${frame.id}`}
        role="group"
        aria-label={`Photo strip preview using the ${frame.name} template with ${photos.length} photos`}
        style={{
          '--accent': accent,
          '--vignette': `${vignette / 100}`,
          background: stripBackground?.type === 'gradient'
            ? `linear-gradient(180deg, ${stripBackground.from}, ${stripBackground.to})`
            : (stripBackground?.value || ''),
          transform: `scale(${scale})`,
          transformOrigin: 'top center',
          marginBottom: `${marginBottomVal}px`,
        }}
        onClick={onStripBackdropClick}
      >
        <div className="result-meta">{timestamp.time} / {timestamp.date}</div>
        {(!photos || photos.length === 0) && (
          <div role="status" style={{ padding: '32px 16px', textAlign: 'center', background: 'rgba(0,0,0,.06)', borderRadius: 12, fontSize: 13, fontWeight: 700, color: '#655d56' }}>
            No photos yet — your captures will appear here. Sample images are never added to your strip.
          </div>
        )}
        <div className="photo-slots">
        {(photos || []).map((photo, index) => {
          const anim = capturedAnimations?.[index];
          if (anim) {
            return (
              <div key={`photo-${index}`} className="photo-slot-frame" style={{ position: 'relative', overflow: 'hidden' }}>
                {/* Keep layout anchored to the actual source aspect while a graded frame is prepared. */}
                {(filter.pixel || (filter.css && filter.css !== 'none')) && (
                  <img src={photo} alt="" aria-hidden="true" data-clip-size="" style={{ display: 'block', width: '100%', visibility: 'hidden' }} />
                )}
                <AnimatedSlot
                  filter={filter}
                  paused={Boolean(developing)}
                  frames={anim.frames}
                  index={index}
                  alt={`Animated photo ${index + 1}`}
                  style={{
                    width: '100%',
                    height: '100%',
                    display: 'block',
                    objectFit: fitSettings?.[index] === 'contain' ? 'contain' : 'cover',
                    transform: `scale(${(photoScales?.[index]?.x ?? 1) * zoom}, ${(photoScales?.[index]?.y ?? 1) * zoom}) rotate(${rotation}deg)`,
                    transformOrigin: 'center center',
                  }}
                />
              </div>
            );
          }
          return (
            <DraggablePhoto
              key={`photo-${index}`}
              photo={photo}
              filter={filter}
              index={index}
              zoom={zoom}
              rotation={rotation}
              fitMode={fitSettings?.[index]}
              scale={photoScales?.[index]}
              setPhotoScales={setPhotoScales}
              isActive={activeDecoId === `photo-${index}`}
              setActiveDecoId={setActiveDecoId}
            />
          );
        })}
        </div>

        <DoodleCanvas stripTab={stripTab} doodlePaths={doodlePaths} setDoodlePaths={setDoodlePaths} doodleBrush={doodleBrush} previewWidth={previewW} />

        <div className="decorations-layer" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 22 }}>
          {decorations.map(deco => (
            <DraggableDeco previewScale={scale} key={`${deco.id}-${deco.dragKey || 0}`} deco={deco} setDecorations={setDecorations} isActive={activeDecoId === deco.id} setActiveDecoId={setActiveDecoId} />
          ))}
        </div>
        <div className="tape tape-a" />
        <div className="tape tape-b" />
        <div className="result-doodles">✧ ⋆ ˚｡⋆୨୧˚</div>
      </div>
    </div>
  );
}

export const PhotoResult = memo(PhotoResultComponent);
