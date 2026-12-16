import { encodeStill } from '../utils/encodeStill.js';
import { useDialogFocus } from '../hooks/useDialogFocus.js';
import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Download,
  Film,
  Grid2X2,
  Image as ImageIcon,
} from 'lucide-react';
import { DevelopingOverlay } from './DevelopingOverlay.jsx';

function MemoryLabComponent(props) {
  const { photos, filter, frame, developing, setDeveloping, mode,
    resultImage, setResultImage, stripElementRef, capturedAnimations } = props;
  const operation = useRef(null);
  const mounted = useRef(false);
  const resultUrl = useRef(null);
  const [exportStatus, setExportStatus] = useState('');
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      operation.current?.abort();
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
      setResultImage(null);
    };
  }, [setResultImage]);

  const exportStrip = useCallback(async (type) => {
    if (operation.current || !photos.length) return;
    const controller = new AbortController();
    operation.current = controller;
    const label = type.toUpperCase();
    const options = { photos, filter, type, stripElement: stripElementRef?.current, signal: controller.signal };
    setDeveloping(type);
    setExportStatus(`Preparing ${label} download...`);
    let canvas;
    try {
      let blob;
      if (type === 'gif') {
        const { exportStripAsGif } = await import('../utils/gifExport.js');
        blob = await exportStripAsGif({
          ...options, animations: capturedAnimations || {},
          onProgress: p => setExportStatus(`Encoding GIF... ${Math.round(p * 100)}%`),
        });
      } else {
        const { renderExport } = await import('../utils/exportCanvas.js');
        canvas = await renderExport(options);
        blob = await encodeStill(canvas, type === 'png' ? 'image/png' : 'image/jpeg', 0.92);
      }
      if (!mounted.current || controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
      resultUrl.current = url;
      setResultImage(url);
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T-]/g, '');
      const link = document.createElement('a');
      link.download = `memorie-${stamp}-${frame.id}.${type}`;
      link.href = url;
      document.body.appendChild(link);
      try { link.click(); }
      finally { link.remove(); }
      setExportStatus(`${label} ready — download started. Tap preview to save on mobile.`);
    } catch (err) {
      if (!controller.signal.aborted) {
        console.error('Export failed:', err);
        setExportStatus(`${label} export failed. Check that all photos and artwork loaded, then try again.`);
      }
    } finally {
      if (canvas) canvas.width = 0;
      operation.current = null;
      setDeveloping(null);
    }
  }, [photos, capturedAnimations, filter, frame.id, setDeveloping, setResultImage, stripElementRef]);

  const closeResult = useCallback(() => {
    if (resultUrl.current) URL.revokeObjectURL(resultUrl.current);
    resultUrl.current = null;
    setResultImage(null);
  }, [setResultImage]);

  const dialog = useDialogFocus(Boolean(resultImage), closeResult);
  const photoCount = Array.isArray(photos) ? photos.length : 0;
  const hasPhotos = photoCount > 0;
  const incomplete = hasPhotos && typeof mode === 'number' && photoCount < mode;
  const hasAnimations = Object.keys(capturedAnimations || {}).length > 0;
  return (
    <>
      <div className="export-grid">
        <button type="button" onClick={() => exportStrip('png')} disabled={!hasPhotos || Boolean(developing)} title={hasPhotos ? 'Download full strip as PNG (best quality)' : 'Capture photos first'}><ImageIcon size={18} /> Download <span>PNG · best</span><Download size={16} /></button>
        <button type="button" onClick={() => exportStrip('jpg')} disabled={!hasPhotos || Boolean(developing)} title={hasPhotos ? 'Download full strip as JPG (smaller file)' : 'Capture photos first'}><Grid2X2 size={18} /> Download <span>JPG · small</span><Download size={16} /></button>
        {hasAnimations && (
          <button type="button" className="gif-export-btn" onClick={() => exportStrip('gif')} disabled={!hasPhotos || Boolean(developing)} title="Download full strip as animated GIF"><Film size={18} /> Download <span>GIF · animated</span><Download size={16} /></button>
        )}
      </div>
      {!hasPhotos && <p className="export-status" role="status">Capture photos first — we never export sample photos.</p>}
      {incomplete && <p className="export-status" role="status">Incomplete strip ({photoCount}/{mode}) — download includes only your photos.</p>}
      {exportStatus && <p className="export-status" role="status" aria-live="polite">{exportStatus}</p>}
      <AnimatePresence>
        {resultImage && (
          <motion.div
            className="mobile-result-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={closeResult}
          >
            <div ref={dialog} role="dialog" aria-modal="true" aria-label="Save your Memory" className="mobile-result-content" onClick={e => e.stopPropagation()}>
              <div className="mobile-result-header">
                <h3>Save your Memory</h3>
                <p>Long press the image to save it to your photos</p>
              </div>
              <div className="result-img-container">
                <img src={resultImage} alt="Your photobooth strip" />
              </div>
              <button
                type="button"
                className="close-result"
                onClick={closeResult}
              >
                Done
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>{developing && <DevelopingOverlay type={developing} />}</AnimatePresence>
    </>
  );
}

export const MemoryLab = memo(MemoryLabComponent);
