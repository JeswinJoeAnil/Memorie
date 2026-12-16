/**
 * Studio Room Protocol
 * Typed messaging constants, payload schemas, and centralized message validation
 * for WebRTC data connections.
 */
import { MAX_STUDIO_PARTICIPANTS } from './roomState.js';

export const PROTOCOL_TYPES = {
  ROOM_STATE_SYNC: 'ROOM_STATE_SYNC',
  IDENTITY: 'IDENTITY',
  PEER_LIST: 'PEER_LIST',
  PARTICIPANT_UPDATE: 'PARTICIPANT_UPDATE',
  PRINT_REQUEST: 'PRINT_REQUEST',
  PRINT_PART: 'PRINT_PART',
  SHUTTER: 'SHUTTER',
  FLASH_FIRE: 'FLASH_FIRE',
  LEAVE: 'LEAVE',
  REFUSED: 'REFUSED',
  CLOCK_REQUEST: 'CLOCK_REQUEST',
  CLOCK_REPLY: 'CLOCK_REPLY',
  CAPTURE_DONE: 'CAPTURE_DONE',
  CAPTURE_RELEASE: 'CAPTURE_RELEASE',
};

const VALID_TYPES = new Set(Object.values(PROTOCOL_TYPES));

/**
 * Host-only message types: only the host peer may send these.
 */
const HOST_ONLY_TYPES = new Set([
  PROTOCOL_TYPES.ROOM_STATE_SYNC,
  PROTOCOL_TYPES.SHUTTER,
  PROTOCOL_TYPES.FLASH_FIRE,
  PROTOCOL_TYPES.PRINT_PART,
  PROTOCOL_TYPES.PEER_LIST,
  PROTOCOL_TYPES.REFUSED,
  PROTOCOL_TYPES.CLOCK_REPLY,
  PROTOCOL_TYPES.CAPTURE_RELEASE,
]);

/**
 * Maximum serialized message size (bytes). Prevents oversized payloads
 * (e.g., multi-MB custom background data URLs sent as room state).
 */
const MAX_MESSAGE_SIZE = 300 * 1024; // 300 KB

const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 128;
const inRange = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const booleanFields = new Set(['mirror', 'flash', 'ready', 'paused']);
function validTransform(t) {
  return t && inRange(t.x, 0, 1) && inRange(t.baselineY, 0.5, 1.08) &&
    inRange(t.scale, 0.7, 1.4) && t.rotation === 0 && typeof t.isManual === 'boolean' &&
    Number.isInteger(t.zIndex) && inRange(t.zIndex, 1, MAX_STUDIO_PARTICIPANTS);
}

// Participants can change their own framing and controls only. Identity,
// membership, order and transport status remain owned by the host.
function validPatch(patch) {
  return patch && typeof patch === 'object' && !Array.isArray(patch) &&
    Object.entries(patch).every(([key, value]) => key === 'transform'
      ? validTransform(value)
      : booleanFields.has(key) && typeof value === 'boolean');
}

function validRoom(state, host) {
  if (!state || state.hostPeerId !== host || !Number.isSafeInteger(state.version) ||
      state.version < 1 || !Array.isArray(state.members) ||
      !Number.isInteger(state.shots) || !inRange(state.shots, 1, 10) ||
      !Number.isInteger(state.timer) || !inRange(state.timer, 0, 30)) return false;
  if (state.customBgUrl != null && (typeof state.customBgUrl !== 'string' ||
      !state.customBgUrl.startsWith('data:image/jpeg;base64,'))) return false;
  const active = state.members.filter(m => m?.connectionState !== 'left');
  if (!active.length || active.length > MAX_STUDIO_PARTICIPANTS ||
      new Set(active.map(m => m?.peerId)).size !== active.length ||
      !active.some(m => m?.peerId === host)) return false;
  return state.members.every(m => validId(m?.peerId) &&
    typeof m.displayName === 'string' && m.displayName.length <= 50 &&
    m.role === (m.peerId === host ? 'host' : 'guest') && Number.isFinite(m.joinedAt) &&
    (m.transform == null || validTransform(m.transform)));
}

/**
 * Centralized incoming message validation pipeline.
 *
 * Validates:
 * 1. Structure — non-null object with a `type` field
 * 2. Type — must be a known PROTOCOL_TYPES value
 * 3. Sender — fromPeerId must be a non-empty string
 * 4. Authorization — host-only commands rejected if sender !== hostPeerId;
 *    PARTICIPANT_UPDATE and LEAVE must target self (targetId === fromPeerId)
 * 5. Payload bounds — string lengths, numeric ranges, array sizes
 * 6. Size limiting — reject messages whose serialized size exceeds MAX_MESSAGE_SIZE
 *
 * @param {*} data - The raw deserialized message from the data channel
 * @param {string} fromPeerId - The verified PeerJS connection peer ID
 * @param {string} hostPeerId - The current room's host peer ID
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateIncomingMessage(data, fromPeerId, hostPeerId) {
  // 1. Structure validation
  if (!data || typeof data !== 'object' || !data.type) {
    return { valid: false, reason: 'invalid_structure' };
  }

  // 2. Type whitelist
  if (!VALID_TYPES.has(data.type)) {
    return { valid: false, reason: 'unknown_type' };
  }

  // 3. Sender validation
  if (!validId(fromPeerId)) {
    return { valid: false, reason: 'invalid_sender' };
  }

  // 4. Authorization
  if (HOST_ONLY_TYPES.has(data.type) && fromPeerId !== hostPeerId) {
    return { valid: false, reason: 'unauthorized_host_only' };
  }

  if (data.type === PROTOCOL_TYPES.PARTICIPANT_UPDATE) {
    if (data.peerId !== fromPeerId) {
      return { valid: false, reason: 'participant_update_impersonation' };
    }
    if (!validPatch(data.patch) || (data.updateId != null && !Number.isSafeInteger(data.updateId))) {
      return { valid: false, reason: 'invalid_participant_patch' };
    }
  }

  if (data.type === PROTOCOL_TYPES.LEAVE) {
    // LEAVE must only target sender's own peerId
    if (data.peerId && data.peerId !== fromPeerId) {
      return { valid: false, reason: 'leave_spoofing' };
    }
  }

  if ([PROTOCOL_TYPES.PRINT_REQUEST, PROTOCOL_TYPES.PRINT_PART].includes(data.type)) {
    if (typeof data.id !== 'string' || data.id.length > 64 ||
        !Number.isInteger(data.index) || data.index < 0 || data.index >= 256) {
      return { valid: false, reason: 'invalid_print_reference' };
    }
    if (data.type === PROTOCOL_TYPES.PRINT_PART &&
        (typeof data.chunk !== 'string' || !data.chunk.length || data.chunk.length > 32768 ||
         !Number.isInteger(data.count) || data.count <= data.index || data.count > 256)) {
      return { valid: false, reason: 'invalid_print_part' };
    }
  }

  // 5. Payload bounds
  if (data.type === PROTOCOL_TYPES.IDENTITY) {
    if (typeof data.displayName !== 'string' || (data.peerId && data.peerId !== fromPeerId)) {
      return { valid: false, reason: 'invalid_identity' };
    }
    if (typeof data.displayName === 'string' && data.displayName.length > 50) {
      return { valid: false, reason: 'display_name_too_long' };
    }
  }

  if (data.type === PROTOCOL_TYPES.SHUTTER) {
    if (data.captureTimestamps !== undefined && (!Array.isArray(data.captureTimestamps) ||
        data.captureTimestamps.length !== data.totalShots || !Number.isFinite(data.timestamp) ||
        data.captureTimestamps.some(time => !Number.isFinite(time) || Math.abs(time - data.timestamp) > 360000))) {
      return { valid: false, reason: 'invalid_capture_schedule' };
    }
    if (!Number.isInteger(data.totalShots) || !inRange(data.totalShots, 1, 10)) {
      return { valid: false, reason: 'invalid_shot_count' };
    }
    if (!Number.isInteger(data.timerSec) || !inRange(data.timerSec, 0, 30)) {
      return { valid: false, reason: 'invalid_timer' };
    }
  }

  if (data.type === PROTOCOL_TYPES.ROOM_STATE_SYNC) {
    // Reject room state with oversized customBgUrl (>250KB data URL)
    if (typeof data.roomState?.customBgUrl === 'string' && data.roomState.customBgUrl.length > 250 * 1024) {
      return { valid: false, reason: 'custom_bg_too_large' };
    }
    if (!validRoom(data.roomState, hostPeerId)) return { valid: false, reason: 'invalid_room' };
  }

  if ([PROTOCOL_TYPES.CLOCK_REQUEST, PROTOCOL_TYPES.CLOCK_REPLY,
       PROTOCOL_TYPES.CAPTURE_DONE, PROTOCOL_TYPES.CAPTURE_RELEASE].includes(data.type) &&
      !Number.isSafeInteger(data.timestamp)) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  // 6. Size limiting (rough estimate using JSON serialization)
  try {
    const approxSize = JSON.stringify(data).length;
    if (approxSize > MAX_MESSAGE_SIZE) {
      return { valid: false, reason: 'message_too_large' };
    }
  } catch {
    return { valid: false, reason: 'unserializable' };
  }

  return { valid: true };
}

/**
 * Creates an IDENTITY message payload.
 */
export function createIdentityMessage(peerId, displayName, role = 'guest') {
  return {
    type: PROTOCOL_TYPES.IDENTITY,
    protocolVersion: 2,
    peerId,
    displayName: displayName || (role === 'host' ? 'Host' : 'Guest'),
    role,
    timestamp: Date.now(),
  };
}

/**
 * Creates a PEER_LIST message payload.
 */
export function createPeerListMessage(peers) {
  return {
    type: PROTOCOL_TYPES.PEER_LIST,
    peers: peers.map((p) => ({
      peerId: p.peerId,
      displayName: p.displayName || 'Guest',
    })),
    timestamp: Date.now(),
  };
}

/**
 * Creates a ROOM_STATE_SYNC message payload.
 */
export function createRoomStateSyncMessage(roomState) {
  return {
    type: PROTOCOL_TYPES.ROOM_STATE_SYNC,
    roomState,
    timestamp: Date.now(),
  };
}

/**
 * Creates a PARTICIPANT_UPDATE message payload.
 */
export function createParticipantUpdateMessage(peerId, patch) {
  return {
    type: PROTOCOL_TYPES.PARTICIPANT_UPDATE,
    peerId,
    patch,
    timestamp: Date.now(),
  };
}

/**
 * Creates a SHUTTER message payload.
 */
export function createShutterMessage({ totalShots, timerSec, captureTimestamps }) {
  return {
    type: PROTOCOL_TYPES.SHUTTER,
    totalShots,
    timerSec,
    captureTimestamps,
    timestamp: Date.now(),
  };
}

/**
 * Creates a FLASH_FIRE message payload.
 */
export function createFlashFireMessage() {
  return {
    type: PROTOCOL_TYPES.FLASH_FIRE,
    timestamp: Date.now(),
  };
}

/**
 * Creates a LEAVE message payload.
 */
export function createLeaveMessage(peerId) {
  return {
    type: PROTOCOL_TYPES.LEAVE,
    peerId,
    timestamp: Date.now(),
  };
}
