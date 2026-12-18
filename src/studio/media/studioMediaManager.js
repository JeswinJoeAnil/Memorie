/**
 * Studio Media Manager
 * Full Mesh WebRTC manager using PeerJS for 1–4 participants.
 * Handles reliable peer discovery, deterministic call initiation,
 * stream lifecycle, and data channels.
 */

import Peer from 'peerjs';
import { MAX_STUDIO_PARTICIPANTS } from '../room/roomState.js';
import { PROTOCOL_TYPES as T, createIdentityMessage, createPeerListMessage, createRoomStateSyncMessage } from '../room/roomProtocol.js';

function buildIceServers() {
  const stun = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];
  // Optional TURN for NAT-restricted networks (configure via env):
  // VITE_TURN_URLS=turn:turn.example.com:3478  VITE_TURN_USERNAME=user  VITE_TURN_CREDENTIAL=pass
  const turnUrls = import.meta.env.VITE_TURN_URLS;
  const turnUser = import.meta.env.VITE_TURN_USERNAME;
  const turnCred = import.meta.env.VITE_TURN_CREDENTIAL;
  if (turnUrls && turnUser && turnCred) {
    return [...stun, { urls: turnUrls.split(','), username: turnUser, credential: turnCred }];
  }
  if (import.meta.env.DEV) {
    console.warn('WebRTC: TURN not configured — symmetric NAT will fail. Set VITE_TURN_URLS/USERNAME/CREDENTIAL.');
  }
  return stun;
}

const PEER_CONFIG = {
  config: {
    iceServers: buildIceServers(),
  },
};

const MAX_REMOTES = MAX_STUDIO_PARTICIPANTS - 1;
const CONNECT_MS = 15000;
const REJOIN_MS = 8000;

export function hostPeerIdForCode(code) {
  return `memorie-studio-${(code || '').trim().toUpperCase()}`;
}

function close(connection) {
  try { connection?.close(); } catch { /* Already disposed */ }
}

// Each pair needs one bidirectional video call. Only guests and the host
// need a data channel. Never replace a healthy negotiation on a roster echo.
export class StudioMediaManager {
  constructor({
    onMessage, onStreamAdded, onStreamRemoved, onPeerGone, onControlOpen,
    onConnectionStateChange, onError,
  }) {
    this.onMessage = onMessage;
    this.onStreamAdded = onStreamAdded;
    this.onStreamRemoved = onStreamRemoved;
    this.onPeerGone = onPeerGone;
    this.onControlOpen = onControlOpen;
    this.onConnectionStateChange = onConnectionStateChange;
    this.onError = onError;
    this.connections = new Map();
    this.destroyed = false;
  }

  getStream(id) {
    return id === this.selfPeerId ? this.localStream : this.connections.get(id)?.stream;
  }

  _entry(id) {
    if (!this.connections.has(id)) this.connections.set(id, { id, timers: new Map() });
    return this.connections.get(id);
  }

  _clear(entry, key) {
    clearTimeout(entry.timers.get(key));
    entry.timers.delete(key);
  }

  _after(entry, key, ms, callback) {
    this._clear(entry, key);
    entry.timers.set(key, setTimeout(() => {
      entry.timers.delete(key);
      if (this.connections.get(entry.id) === entry) callback();
    }, ms));
  }

  _drop(entry) {
    this.connections.delete(entry.id);
    entry.timers.forEach(timer => clearTimeout(timer));
    close(entry.pendingCall);
    close(entry.mediaConn);
    close(entry.dataConn);
  }

  async start(code, stream, name, isHost) {
    this.isHost = isHost;
    this.hostId = hostPeerIdForCode(code);
    this.localStream = stream;
    this.name = name;
    this.onConnectionStateChange(isHost ? 'creating' : 'connecting');
    try {
      const peer = new Peer(isHost ? this.hostId : undefined, PEER_CONFIG);
      this.peer = peer;
      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => this.fail?.('Connection timed out. Check the room code and try again.'), CONNECT_MS);
        this.fail = reason => reject(new Error(reason));
        this.connected = () => {
          clearTimeout(timeout);
          this.connected = null;
          this.fail = null;
          this.onConnectionStateChange(isHost ? 'waiting' : 'connected');
          resolve(this.selfPeerId);
        };
        this.startTimeout = timeout;
        peer.on('connection', conn => this._receiveControl(conn));
        peer.on('call', call => this._receiveCall(call));
        peer.on('error', err => {
          if (this.destroyed) return;
          if (this.fail) {
            if (err.type === 'peer-unavailable' && !err.message?.includes(this.hostId)) return;
            this.fail(err.type === 'unavailable-id' ? 'This code is taken. Create another studio.'
              : 'Could not connect. Check your network and the room code, then try again.');
          } else if (err.type !== 'peer-unavailable') {
            this.onError('Connection interrupted. Check your network or rejoin the studio.');
          }
        });
        peer.on('disconnected', () => this._reconnectSignal());
        peer.on('open', id => {
          if (this.destroyed) return;
          clearTimeout(this.reconnectTimer);
          this.reconnectAttempts = 0;
          this.onError('');
          if (this.selfPeerId) {
            for (const entry of this.connections.values()) {
              if (!isHost && entry.id === this.hostId && !entry.dataConn) this._connectControl(entry);
              if (entry.admitted && !entry.mediaConn) this._connectMedia(entry);
            }
            return;
          }
          this.selfPeerId = id;
          if (isHost) this.connected();
          else {
            const host = this._entry(this.hostId);
            this._connectControl(host);
            this._connectMedia(host);
          }
        });
      });
    } catch (err) {
      this.destroy();
      throw err;
    }
  }

  _reconnectSignal() {
    if (this.destroyed || this.peer.destroyed) return;
    if (this.fail) return this.fail('Connection interrupted. Please try again.');
    if (this.reconnectAttempts >= 5) {
      this.onError('Could not restore signaling. Rejoin to connect to new participants.');
      return;
    }
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.destroyed || !this.peer.disconnected) return;
      try { this.peer.reconnect(); } catch { this._reconnectSignal(); }
    }, 1000 * 2 ** this.reconnectAttempts++);
  }

  _receiveControl(conn) {
    const id = conn.peer;
    if (this.destroyed || !this.isHost || !id || id === this.selfPeerId) return close(conn);
    if (!this.connections.has(id) && this.connections.size >= MAX_REMOTES) {
      // Send a bounded refusal without allocating another roster slot.
      if (this.refusing) return close(conn);
      this.refusing = conn;
      const dispose = () => {
        if (this.refusing !== conn) return;
        this.refusing = null;
        clearTimeout(this.refusalTimer);
        close(conn);
      };
      this.refusalTimer = setTimeout(dispose, 4000);
      conn.on('open', () => {
        if (this.refusing === conn) {
          try { conn.send({ type: T.REFUSED }); } finally { dispose(); }
        }
      });
      conn.on('error', dispose);
      conn.on('close', dispose);
      return;
    }
    this._bindControl(this._entry(id), conn);
  }

  _connectControl(entry) {
    if (this.destroyed || entry.dataConn || this.peer.disconnected) return;
    const conn = this.peer.connect(entry.id, { reliable: true });
    if (conn) this._bindControl(entry, conn);
  }

  _bindControl(entry, conn) {
    const previous = entry.dataConn;
    entry.dataConn = conn;
    entry.lastBackground = undefined;
    this._clear(entry, 'state');
    this._clear(entry, 'controlIce');
    close(previous);
    const current = () => this.connections.get(entry.id) === entry && entry.dataConn === conn;
    if (!entry.admitted) {
      this._after(entry, 'admission', CONNECT_MS, () => this._drop(entry));
    }
    const lost = () => {
      if (!current()) return;
      entry.dataConn = null;
      close(conn);
      if (!entry.timers.has('grace')) {
        this._after(entry, 'grace', REJOIN_MS, () => this.disconnect(entry.id));
      }
      if (!this.isHost) {
        this._after(entry, 'control', 500, () => this._connectControl(entry));
      }
    };
    conn.on('open', () => {
      if (!current()) return;
      if (!this.isHost) {
        this.sendTo(entry.id, createIdentityMessage(this.selfPeerId, this.name));
        this.onControlOpen();
      }
    });
    conn.on('data', message => {
      if (!current()) return;
      if (!entry.admitted && this.isHost && message?.type !== T.IDENTITY) return;
      this.onMessage(message, entry.id);
    });
    conn.on('close', lost);
    conn.on('error', lost);
    this._watchIce(entry, conn, 'controlIce', current, lost);
  }

  _watchIce(entry, conn, key, current, lost) {
    conn.on('iceStateChanged', state => {
      if (!current()) return;
      if (state === 'failed' || state === 'closed') lost();
      else if (state === 'disconnected') this._after(entry, key, 4000, () => current() && lost());
      else if (state === 'connected' || state === 'completed') this._clear(entry, key);
    });
  }

  // An offer may beat the host's authoritative roster over a different
  // transport. Park it briefly without sharing the local camera.
  _receiveCall(call) {
    const id = call.peer;
    if (this.destroyed || !id || id === this.selfPeerId ||
        (!this.connections.has(id) && this.connections.size >= MAX_REMOTES)) return close(call);
    const entry = this._entry(id);
    if (!entry.admitted) {
      close(entry.pendingCall);
      entry.pendingCall = call;
      this._after(entry, 'admission', CONNECT_MS, () => this._drop(entry));
      return;
    }
    if (!this.isHost && id === this.hostId) return close(call);
    if (!this.isHost && entry.mediaConn && this.selfPeerId < id) {
      // Only reject simultaneous glare while our own outgoing call is still
      // fresh or already streaming. If our offer dropped, accept the 5s fallback.
      const pendingAge = Date.now() - (entry.mediaStartedAt ?? 0);
      if (entry.stream || pendingAge < 4000) return close(call);
    }
    this._bindMedia(entry, call, true);
  }

  _connectMedia(entry, force = false) {
    if (this.destroyed || this.isHost || entry.mediaConn || this.peer.disconnected) return;
    if (entry.id !== this.hostId && this.selfPeerId > entry.id && !force) {
      if (!entry.timers.has('fallback')) {
        this._after(entry, 'fallback', 5000, () => this._connectMedia(entry, true));
      }
      return;
    }
    const call = this.peer.call(entry.id, this.localStream);
    if (call) this._bindMedia(entry, call, false);
  }

  _bindMedia(entry, call, answer) {
    const previous = entry.mediaConn;
    entry.mediaConn = call;
    entry.mediaStartedAt = Date.now();
    close(previous);
    this._clear(entry, 'fallback');
    this._clear(entry, 'retry');
    this._clear(entry, 'mediaIce');
    this._clear(entry, 'mediaGrace');
    const current = () => this.connections.get(entry.id) === entry && entry.mediaConn === call;
    const lost = () => {
      if (!current()) return;
      entry.mediaConn = null;
      this._clear(entry, 'negotiation');
      close(call);
      if (entry.stream) {
        entry.stream = null;
        this.onStreamRemoved(entry.id);
      }
      if (!this.isHost && entry.attempts < 3) {
        this._after(entry, 'retry', 600 * 2 ** entry.attempts++, () => this._connectMedia(entry));
      } else if (this.isHost) {
        this._after(entry, 'mediaGrace', REJOIN_MS, () => this.disconnect(entry.id));
      } else {
        this.onError('A camera could not reconnect. Check the network or rejoin the studio.');
      }
    };
    entry.attempts ??= 0;
    this._after(entry, 'negotiation', CONNECT_MS, lost);
    call.on('stream', stream => {
      if (!current() || entry.stream === stream) return;
      this._clear(entry, 'negotiation');
      this._clear(entry, 'mediaGrace');
      entry.stream = stream;
      entry.attempts = 0;
      stream.getVideoTracks().forEach(track => track.addEventListener('ended', lost, { once: true }));
      this.onStreamAdded(entry.id, stream);
      if (!this.isHost && entry.id === this.hostId && entry.admitted) this.connected?.();
    });
    call.on('close', lost);
    call.on('error', lost);
    this._watchIce(entry, call, 'mediaIce', current, lost);
    if (answer) {
      try { call.answer(this.localStream); } catch { lost(); }
    }
  }

  // Replace the whitelist only from a valid, increasing host snapshot.
  // Local stream events never create or reorder participants.
  reconcile(members) {
    const ids = new Set(members.map(m => m.peerId));
    for (const entry of this.connections.values()) {
      if (entry.admitted && !ids.has(entry.id)) this._drop(entry);
    }
    for (const member of members) {
      if (member.peerId === this.selfPeerId) continue;
      const entry = this._entry(member.peerId);
      const fresh = !entry.admitted;
      entry.admitted = true;
      entry.modern = member.protocolVersion >= 2;
      this._clear(entry, 'admission');
      if (entry.dataConn?.open) this._clear(entry, 'grace');
      if (entry.pendingCall) {
        const call = entry.pendingCall;
        entry.pendingCall = null;
        this._receiveCall(call);
      } else if (fresh && !this.isHost) {
        this._connectMedia(entry);
      } else if (fresh && !entry.mediaConn) {
        this._after(entry, 'mediaGrace', CONNECT_MS, () => this.disconnect(entry.id));
      }
      if (!this.isHost && entry.id === this.hostId && entry.stream) this.connected?.();
    }
  }

  disconnect(id) {
    const entry = this.connections.get(id);
    if (!entry) return;
    this._drop(entry);
    if (entry.admitted && this.isHost) this.onPeerGone(id);
    if (id === this.hostId) {
      this.onError('The studio session has ended. Leave to start or join another studio.');
      this.onConnectionStateChange('error');
      this.destroy();
    }
  }

  sendState(state) {
    for (const entry of this.connections.values()) {
      if (entry.admitted) this._sendSnapshot(entry, state);
    }
  }

  _sendSnapshot(entry, state) {
    this._clear(entry, 'state');
    const conn = entry.dataConn;
    if (!conn?.open) return;
    // Coalesce queued gestures per receiver. Always order the final scene
    // before the shutter, even when this participant's network is lagging.
    if (state.capturePhase !== 'shooting' && conn.dataChannel?.bufferedAmount > 128 * 1024) {
      this._after(entry, 'state', 100, () => this._sendSnapshot(entry, state));
      return;
    }
    // Ordered reliable channel. A new/reconnected peer always gets the
    // image first. Drag packets reference it instead of resending 250KB.
    const reuse = entry.modern && state.customBgUrl && entry.lastBackground === state.customBgUrl;
    const message = createRoomStateSyncMessage(reuse ? { ...state, customBgUrl: null } : state);
    if (reuse) message.reuseBackground = true;
    if (this.sendTo(entry.id, message)) entry.lastBackground = state.customBgUrl;
    if (!entry.modern) this.sendTo(entry.id, createPeerListMessage(state.members));
  }

  broadcast(message) {
    for (const entry of this.connections.values()) {
      if (entry.admitted) this.sendTo(entry.id, message);
    }
  }

  sendTo(id, message) {
    const conn = this.connections.get(id)?.dataConn;
    if (!conn?.open) return false;
    try {
      conn.send(message);
      return true;
    } catch {
      return false;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.startTimeout);
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.refusalTimer);
    close(this.refusing);
    this.refusing = null;
    this.fail?.('Connection cancelled.');
    this.fail = this.connected = null;
    for (const entry of this.connections.values()) this._drop(entry);
    if (this.peer && !this.peer.destroyed) this.peer.destroy();
    this.localStream = null;
  }
}
