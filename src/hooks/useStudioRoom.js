import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { generateRoomCode } from '../utils/roomCode.js';
import {
  activeMembers, addOrUpdateMember, bumpRoomState, createInitialRoomState, createMember,
  MAX_STUDIO_PARTICIPANTS, mergeRoomState, removeMember, updateMember,
} from '../studio/room/roomState.js';
import {
  createParticipantUpdateMessage, createLeaveMessage, PROTOCOL_TYPES as T, validateIncomingMessage,
} from '../studio/room/roomProtocol.js';
import { hostPeerIdForCode, StudioMediaManager } from '../studio/media/studioMediaManager.js';
import { CaptureBarrier } from '../studio/room/captureBarrier.js';

export function useStudioRoom() {
  const [session, setSession] = useState(null);
  const [connectionState, setConnectionState] = useState('idle');
  const [roomState, setRoomState] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [streamVersion, setStreamVersion] = useState(0);

  // Transport events can arrive in one React batch. Maintain one synchronous
  // snapshot, and publish it for rendering without effects writing it back.
  const managerRef = useRef(null);
  const roomRef = useRef(null);
  const pending = useRef(null);
  const sequence = useRef(0);
  const barrier = useRef(null);
  const clock = useRef(null);
  const listeners = useRef(new Set());

  const onData = useCallback(handler => {
    listeners.current.add(handler);
    return () => listeners.current.delete(handler);
  }, []);

  const sendTo = useCallback((id, message) => managerRef.current?.sendTo(id, message), []);

  const broadcast = useCallback(message => {
    if (message.type === T.SHUTTER && managerRef.current?.isHost) {
      barrier.current?.release();
      const remotes = roomRef.current.members.filter(m => m.role !== 'host' && m.protocolVersion >= 2);
      barrier.current = new CaptureBarrier(message.timestamp, remotes.map(m => m.peerId), null);
    }
    managerRef.current?.broadcast(message);
  }, []);

  const waitForCapture = useCallback(async () => {
    const round = barrier.current;
    if (!round) return;
    const manager = managerRef.current;
    if (round.hostId) {
      manager?.sendTo(round.hostId, { type: T.CAPTURE_DONE, timestamp: round.timestamp });
    }
    await round.wait();
    if (round !== barrier.current) return;
    if (!round.hostId) manager?.broadcast({ type: T.CAPTURE_RELEASE, timestamp: round.timestamp });
    barrier.current = null;
  }, []);

  const publish = useCallback(state => {
    roomRef.current = state;
    setRoomState(state);
  }, []);

  const updateHostSettings = useCallback(patch => {
    const manager = managerRef.current;
    if (!manager?.isHost || manager.destroyed || !roomRef.current) return;
    const next = bumpRoomState(roomRef.current, patch);
    publish(next);
    if (patch.members) manager.reconcile(next.members);
    manager.sendState(next);
  }, [publish]);

  const updateSelfParticipant = useCallback(patch => {
    const manager = managerRef.current;
    const current = roomRef.current;
    if (!manager || manager.destroyed || !current) return;
    const id = manager.selfPeerId;
    if (manager.isHost) {
      updateHostSettings({ members: updateMember(current.members, id, patch) });
    } else {
      // Apply immediately and preserve newer local movement across older echoes.
      const message = createParticipantUpdateMessage(id, { ...pending.current?.patch, ...patch });
      if (current.protocolVersion >= 2) {
        message.updateId = ++sequence.current;
        pending.current = message;
      }
      manager.sendTo(current.hostPeerId, message);
      publish({ ...current, members: updateMember(current.members, id, patch) });
    }
  }, [publish, updateHostSettings]);

  const handleMessage = useCallback((message, from) => {
    const manager = managerRef.current;
    const current = roomRef.current;
    if (!current || !manager || manager.destroyed) return;
    const host = current.hostPeerId;
    if (!validateIncomingMessage(message, from, host).valid) return;
    const existing = current.members.find(m => m.peerId === from);
    if (manager.isHost && !existing && message.type !== T.IDENTITY) return;
    if (!manager.isHost && from !== host) return;
    switch (message.type) {
      case T.IDENTITY: {
        if (!manager.isHost) return;
        if (!existing && (current.members.length >= MAX_STUDIO_PARTICIPANTS || current.capturePhase === 'shooting')) {
          manager.sendTo(from, { type: T.REFUSED });
          manager.disconnect(from);
          return;
        }
        // Reconnecting must preserve join order, framing and camera controls.
        const member = existing ?? createMember({ peerId: from, displayName: message.displayName });
        updateHostSettings({ members: addOrUpdateMember(current.members, {
          ...member, protocolVersion: message.protocolVersion === 2 ? 2 : 1,
        }) });
        return;
      }
      case T.REFUSED:
        manager.fail?.('Studio full or taking photos. Try again when a place is available.');
        return;
      case T.ROOM_STATE_SYNC: {
        const incoming = message.roomState;
        if (manager.isHost || incoming.version <= current.version) return;
        const self = incoming.members.find(m => m.peerId === manager.selfPeerId && m.connectionState !== 'left');
        if (!self) {
          // Older hosts may send a provisional pre-admission snapshot.
          if (current.version) manager.disconnect(host);
          return;
        }
        const next = mergeRoomState(current, incoming);
        if (message.reuseBackground) next.customBgUrl = current.customBgUrl;
        if (pending.current) {
          if ((self.updateId ?? 0) >= pending.current.updateId) pending.current = null;
          else next.members = updateMember(next.members, self.peerId, pending.current.patch);
        }
        publish(next);
        manager.reconcile(activeMembers(next.members));
        if (!clock.current && next.protocolVersion >= 2) {
          clock.current = { timestamp: Date.now(), started: performance.now() };
          manager.sendTo(host, { type: T.CLOCK_REQUEST, timestamp: clock.current.timestamp });
        }
        return;
      }
      case T.PARTICIPANT_UPDATE:
        if (manager.isHost) {
          updateHostSettings({ members: updateMember(current.members, from, {
            ...message.patch, updateId: message.updateId ?? 0,
          }) });
        }
        return;
      case T.CLOCK_REQUEST:
        if (manager.isHost) manager.sendTo(from, {
          type: T.CLOCK_REPLY, timestamp: Date.now(), request: message.timestamp,
        });
        return;
      case T.CLOCK_REPLY: {
        const sample = clock.current;
        if (!sample || message.request !== sample.timestamp) return;
        const elapsed = performance.now() - sample.started;
        if (elapsed < 2000) sample.offset = message.timestamp - sample.timestamp - elapsed / 2;
        return;
      }
      case T.SHUTTER: {
        if (current.protocolVersion >= 2) {
          barrier.current?.release();
          barrier.current = new CaptureBarrier(message.timestamp, [host], host);
        }
        // StudioRoom converts relative offsets into local timestamps. Account
        // for estimated delivery time without assuming synchronized clocks.
        const age = Date.now() + clock.current?.offset - message.timestamp;
        if (age > 0 && age < 3000) message = { ...message, timestamp: message.timestamp + age };
        break;
      }
      case T.CAPTURE_DONE:
      case T.CAPTURE_RELEASE:
        if (barrier.current?.timestamp === message.timestamp &&
            manager.isHost === (message.type === T.CAPTURE_DONE)) barrier.current.acknowledge(from);
        return;
      case T.LEAVE:
        manager.disconnect(from);
        return;
    }
    listeners.current.forEach(handler => handler(message, from));
  }, [publish, updateHostSettings]);

  const start = useCallback(async (code, stream, name, isHost) => {
    if (managerRef.current) return false;
    setErrorMessage('');
    const displayName = name || (isHost ? 'Host' : 'Guest');
    const hostPeerId = hostPeerIdForCode(code);
    roomRef.current = isHost ? createInitialRoomState({ hostPeerId, hostName: displayName })
      : { hostPeerId, version: 0, members: [] };
    function mediaChanged(id, ready) {
      setStreamVersion(v => v + 1);
      if (isHost && roomRef.current?.members.some(m => m.peerId === id)) {
        updateHostSettings({ members: updateMember(roomRef.current.members, id, {
          mediaState: ready ? 'ready' : 'loading',
          connectionState: ready ? 'connected' : 'reconnecting',
        }) });
      }
    }
    const manager = new StudioMediaManager({
      onMessage: handleMessage,
      onControlOpen: () => {
        clock.current = null;
        if (pending.current) manager.sendTo(hostPeerId, pending.current);
      },
      onStreamAdded: id => mediaChanged(id, true),
      onStreamRemoved: id => mediaChanged(id, false),
      onPeerGone: id => {
        barrier.current?.acknowledge(id);
        updateHostSettings({ members: removeMember(roomRef.current.members, id) });
      },
      onConnectionStateChange: state => {
        setConnectionState(state);
        if (state === 'error') {
          barrier.current?.release();
          stream.getTracks().forEach(track => track.stop());
          setStreamVersion(v => v + 1);
        }
      },
      onError: setErrorMessage,
    });
    managerRef.current = manager;
    try {
      const selfPeerId = await manager.start(code, stream, displayName, isHost);
      if (managerRef.current !== manager || manager.destroyed) return false;
      setSession({ roomCode: code, selfPeerId, displayName, localStream: stream, isHost });
      setRoomState(roomRef.current);
      return true;
    } catch (err) {
      if (managerRef.current === manager) {
        managerRef.current = null;
        setConnectionState('error');
        setErrorMessage(err.message || 'Could not connect. Please try again.');
      }
      return false;
    }
  }, [handleMessage, updateHostSettings]);

  const createRoom = useCallback(async (stream, name) => {
    const code = generateRoomCode();
    return await start(code, stream, name, true) ? code : null;
  }, [start]);
  const joinRoom = useCallback((code, stream, name) =>
    start(code.trim().toUpperCase(), stream, name, false), [start]);

  const dispose = useCallback(() => {
    const manager = managerRef.current;
    managerRef.current = null;
    if (manager?.selfPeerId) manager.broadcast(createLeaveMessage(manager.selfPeerId));
    manager?.destroy();
    barrier.current?.release();
    barrier.current = roomRef.current = pending.current = clock.current = null;
    listeners.current.clear();
  }, []);
  const leaveRoom = useCallback(() => {
    dispose();
    setSession(null);
    setRoomState(null);
    setConnectionState('idle');
    setErrorMessage('');
  }, [dispose]);
  useEffect(() => dispose, [dispose]);

  const participants = useMemo(() => activeMembers(roomState?.members)
    .filter(m => m.peerId !== session?.selfPeerId)
    .map(m => ({
      ...m, name: m.displayName, isHost: m.role === 'host',
      stream: managerRef.current?.getStream(m.peerId) ?? null,
    })), [roomState, session, streamVersion]);
  const getStreamForPeer = useCallback(id => managerRef.current?.getStream(id) ?? null, []);

  return {
    ...session, connectionState, roomState, participants, errorMessage, setErrorMessage,
    createRoom, joinRoom, leaveRoom, broadcast, sendTo, onData, waitForCapture,
    updateSelfParticipant, updateHostSettings, getStreamForPeer,
  };
}
