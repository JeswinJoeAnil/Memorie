import { useDialogFocus } from '../../hooks/useDialogFocus.js';
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { useStudioRoom } from '../../hooks/useStudioRoom.js';
import { segmentationManager } from '../../studio/segmentation/segmentationManager.js';
import { StudioEntry } from './StudioEntry.jsx';
import { StudioLobby } from './StudioLobby.jsx';
import { StudioRoom } from './StudioRoom.jsx';

const IDLE_MODEL_TIMEOUT_MS = 60_000;

/**
 * StudioMode — Top-level orchestrator for the multiplayer Studio feature.
 */
function StudioModeComponent({ isOpen, onClose, onSessionEnded, onCaptureComplete, existingStream, existingPhotoCount, onStreamBorrowed }) {
  const [phase, setPhase] = useState('entry');
  const [permissionError, setPermissionError] = useState('');
  const localStreamRef = useRef(null);

  const studio = useStudioRoom();

  const generation = useRef(0);
  const entering = useRef(false);
  const [selectedResolution, setSelectedResolution] = useState('720p');
  const [waitingForPeers, setWaitingForPeers] = useState(false);
  const releaseCamera = useCallback(() => {
    localStreamRef.current?.getTracks().forEach(track => track.stop());
    localStreamRef.current = null;
  }, []);

  const enterStudio = async (name, code = '') => {
    if (entering.current) return;
    if (existingPhotoCount && !window.confirm('Your completed Studio strip will replace the photos currently in your editor. Continue?')) return;
    entering.current = true;
    const attempt = ++generation.current;
    setPermissionError('');
    studio.setErrorMessage('');
    setPhase('permission');
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) {
      setPermissionError('Studio needs camera access and WebRTC. Open the secure site in a supported browser, or try the solo booth.');
      return;
    }
    try {
      const video = existingStream?.getVideoTracks().find(track => track.readyState === 'live');
      // Own only our video clone. Pause and leave must never affect the booth
      // camera or accidentally share any other tracks in a borrowed stream.
      const stream = video
        ? new MediaStream([video.clone()])
        : await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      if (generation.current !== attempt) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      if (video) onStreamBorrowed?.();
      localStreamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (generation.current === attempt) studio.setErrorMessage('Camera disconnected. Reconnect it and rejoin the studio.');
      }, { once: true });
      setPhase('connecting');
      const success = code ? await studio.joinRoom(code, stream, name) : await studio.createRoom(stream, name);
      if (generation.current !== attempt) return;
      if (success) setPhase(code ? 'room' : 'lobby');
      else {
        releaseCamera();
        setPermissionError('The studio could not connect. Check the room code and try again.');
      }
    } catch (err) {
      if (generation.current !== attempt) return;
      releaseCamera();
      const errors = {
        NotAllowedError: 'Camera permission denied. Allow camera access and try again.',
        NotFoundError: 'No camera found. Connect a camera and try again.',
        NotReadableError: 'Camera unavailable. Close other apps using the camera and try again.',
      };
      setPermissionError(errors[err?.name] || 'Could not start the studio. Check camera access and try again.');
    }
  };

  const handleEnterStudio = useCallback(() => setPhase('room'), []);
  const handleLeave = useCallback(() => {
    generation.current++;
    entering.current = false;
    studio.leaveRoom();
    segmentationManager.destroy();
    releaseCamera();
    setWaitingForPeers(false);
    setPermissionError('');
    setPhase('entry');
  }, [studio.leaveRoom, releaseCamera]);

  const handleClose = useCallback(() => {
    handleLeave();
    onClose();
  }, [handleLeave, onClose]);

  const finishCapture = useCallback(async (photos, shots) => {
    const attempt = generation.current;
    const status = setTimeout(() => setWaitingForPeers(true), 350);
    try {
      await studio.waitForCapture();
    } finally {
      clearTimeout(status);
    }
    if (generation.current === attempt) {
      setWaitingForPeers(false);
      // All cameras must stay live through the last peer's frame.
      studio.updateHostSettings({ capturePhase: 'idle' });
      onCaptureComplete(photos, shots, { code: studio.roomCode, isHost: studio.isHost });
    }
  }, [studio.waitForCapture, studio.updateHostSettings, studio.roomCode, studio.isHost, onCaptureComplete]);

  // Hide the renderer while editing. Keep the existing peer connections and
  // disable outgoing video before paint, including on a trip to the solo booth.
  useLayoutEffect(() => {
    if (phase !== 'room') return;
    const track = studio.localStream?.getVideoTracks()[0];
    if (!track || track.readyState !== 'live' || track.enabled === isOpen) return;
    track.enabled = isOpen;
    if (!isOpen) studio.updateSelfParticipant({ paused: true, ready: false });
  }, [isOpen, phase, studio.localStream, studio.updateSelfParticipant]);

  // Quick retakes reuse the loaded model without keeping any preview frames.
  // An idle editor can give that memory back without ending the room.
  useEffect(() => {
    if (isOpen || phase !== 'room') return;
    const timeout = setTimeout(() => segmentationManager.destroy(), IDLE_MODEL_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [isOpen, phase]);

  useEffect(() => {
    if (phase === 'room' && studio.connectionState === 'error') onSessionEnded();
  }, [phase, studio.connectionState, onSessionEnded]);

  useEffect(() => {
    window.addEventListener('pagehide', handleClose);
    return () => {
      generation.current++;
      window.removeEventListener('pagehide', handleClose);
      segmentationManager.destroy();
      releaseCamera();
    };
  }, [handleClose, releaseCamera]);
  const selfMember = studio.roomState?.members?.find((m) => m.peerId === studio.selfPeerId);

  const dialog = useDialogFocus(isOpen, handleClose);
  if (!isOpen) return null;

  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Memorie Studio">
      {phase === 'entry' && (
        <StudioEntry
          key="studio-entry"
          isOpen
          onClose={handleClose}
          onCreateRoom={name => enterStudio(name)}
          onJoinRoom={(code, name) => enterStudio(name, code)}
        />
      )}

      {(phase === 'permission' || phase === 'connecting') && (
        <motion.div
          key="studio-connecting"
          className="studio-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
        >
          <div className="studio-overlay-backdrop" />
          <div className="studio-modal studio-permission-modal">
            <div className="studio-permission-content">
              {(studio.errorMessage || permissionError) ? (
                <p role="alert" className="studio-permission-error">{studio.errorMessage || permissionError}</p>
              ) : (
                <>
                  <motion.div className="studio-loading-spinner"
                    animate={{ rotate: 360 }}
                    transition={{ duration: 1, repeat: Infinity, ease: 'linear' }}
                  />
                  <p role="status" className="studio-permission-text">
                    {phase === 'permission' ? 'Preparing your camera...' : 'Finding your studio...'}
                  </p>
                </>
              )}
              <button type="button" className="studio-join-btn" onClick={handleLeave}>
                {studio.errorMessage || permissionError ? 'Go Back' : 'Cancel'}
              </button>
            </div>
          </div>
        </motion.div>
      )}
      {phase === 'lobby' && (
        <motion.div
          key="studio-lobby"
          className="studio-fullscreen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <StudioLobby
            roomCode={studio.roomCode}
            roomState={studio.roomState}
            participants={studio.participants}
            localStream={studio.localStream}
            displayName={studio.displayName}
            selfPeerId={studio.selfPeerId}
            onEnterStudio={handleEnterStudio}
            connectionError={studio.errorMessage}
            onLeave={handleClose}
            mirrorOn={selfMember?.mirror ?? true}
          />
        </motion.div>
      )}

      {phase === 'room' && (
        <motion.div
          key="studio-room"
          className="studio-fullscreen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          {waitingForPeers && (
            <p role="status" className="studio-session-error" style={{ position: 'absolute', top: '5%' }}>
              Finishing the group photo…
            </p>
          )}
          <StudioRoom
            isHost={studio.isHost}
            roomCode={studio.roomCode}
            connectionError={studio.errorMessage}
            roomState={studio.roomState}
            selfPeerId={studio.selfPeerId}
            participants={studio.participants}
            localStream={studio.localStream}
            displayName={studio.displayName}
            broadcast={studio.broadcast}
            onData={studio.onData}
            onLeave={handleClose}
            onCaptureComplete={finishCapture}
            selectedResolution={selectedResolution}
            setSelectedResolution={setSelectedResolution}
            updateSelfParticipant={studio.updateSelfParticipant}
            updateHostSettings={studio.updateHostSettings}
            getStreamForPeer={studio.getStreamForPeer}
          />
        </motion.div>
      )}
    </div>
  );
}

export const StudioMode = memo(StudioModeComponent);
