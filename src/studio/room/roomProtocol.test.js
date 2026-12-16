import { describe, it, expect } from 'vitest';
import { validateIncomingMessage, PROTOCOL_TYPES } from './roomProtocol.js';
import { createInitialRoomState, createMember } from './roomState.js';

const HOST = 'host-1';
const GUEST = 'guest-1';

describe('validateIncomingMessage', () => {
  it('rejects invalid structure', () => {
    expect(validateIncomingMessage(null, GUEST, HOST).valid).toBe(false);
    expect(validateIncomingMessage({}, GUEST, HOST).reason).toBe('invalid_structure');
  });
  it('rejects unknown type', () => {
    expect(validateIncomingMessage({ type: 'EVIL' }, GUEST, HOST).reason).toBe('unknown_type');
  });
  it('rejects invalid sender', () => {
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.IDENTITY }, '', HOST).reason).toBe('invalid_sender');
  });
  it('rejects host-only from guest', () => {
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.SHUTTER, totalShots: 2, timerSec: 3 }, GUEST, HOST).reason).toBe('unauthorized_host_only');
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.SHUTTER, totalShots: 2, timerSec: 3 }, HOST, HOST).valid).toBe(true);
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.ROOM_STATE_SYNC, roomState: {} }, GUEST, HOST).reason).toBe('unauthorized_host_only');
  });
  it('rejects impersonation', () => {
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.PARTICIPANT_UPDATE, peerId: 'other', patch: {} }, GUEST, HOST).reason).toBe('participant_update_impersonation');
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.LEAVE, peerId: 'other' }, GUEST, HOST).reason).toBe('leave_spoofing');
    // self-target is ok
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.PARTICIPANT_UPDATE, peerId: GUEST, patch: {} }, GUEST, HOST).valid).toBe(true);
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.LEAVE, peerId: GUEST }, GUEST, HOST).valid).toBe(true);
  });
  it('rejects payload bounds', () => {
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.IDENTITY, displayName: 'x'.repeat(51) }, GUEST, HOST).reason).toBe('display_name_too_long');
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.SHUTTER, totalShots: 0, timerSec: 3 }, HOST, HOST).reason).toBe('invalid_shot_count');
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.SHUTTER, totalShots: 11, timerSec: 3 }, HOST, HOST).reason).toBe('invalid_shot_count');
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.SHUTTER, totalShots: 2, timerSec: 31 }, HOST, HOST).reason).toBe('invalid_timer');
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.ROOM_STATE_SYNC, roomState: { customBgUrl: 'x'.repeat(260*1024) } }, HOST, HOST).reason).toBe('custom_bg_too_large');
  });
  it('accepts bounded print requests and restricts print data to the host', () => {
    const request = { type: PROTOCOL_TYPES.PRINT_REQUEST, id: 'round', index: 0 };
    const part = { ...request, type: PROTOCOL_TYPES.PRINT_PART, chunk: 'abc', count: 1 };
    expect(validateIncomingMessage(request, GUEST, HOST).valid).toBe(true);
    expect(validateIncomingMessage(part, HOST, HOST).valid).toBe(true);
    expect(validateIncomingMessage(part, GUEST, HOST).valid).toBe(false);
    expect(validateIncomingMessage({ ...part, index: 1 }, HOST, HOST).valid).toBe(false);
    expect(validateIncomingMessage({ ...part, chunk: 'a'.repeat(32769) }, HOST, HOST).valid).toBe(false);
  });
  it('rejects oversized message', () => {
    const big = { type: PROTOCOL_TYPES.IDENTITY, displayName: 'a', extra: 'x'.repeat(310*1024) };
    expect(validateIncomingMessage(big, GUEST, HOST).reason).toBe('message_too_large');
  });
  it('allows minimal valid LEAVE without peerId (fromPeerId only)', () => {
    expect(validateIncomingMessage({ type: PROTOCOL_TYPES.LEAVE }, GUEST, HOST).valid).toBe(true);
  });
  it('allows local controls and rejects invalid camera framing or room ownership changes', () => {
    const check = patch => validateIncomingMessage({
      type: PROTOCOL_TYPES.PARTICIPANT_UPDATE, peerId: GUEST, patch,
    }, GUEST, HOST).valid;
    const transform = createInitialRoomState({ hostPeerId: HOST }).members[0].transform;
    expect(check({ ready: true, mirror: false, flash: true, paused: false, transform })).toBe(true);
    for (const patch of [null, { role: 'host' }, { peerId: HOST }, { joinedAt: 0 },
      { paused: 'false' }, { transform: { ...transform, x: NaN } }, { transform: { ...transform, scale: -1 } }]) {
      expect(check(patch)).toBe(false);
    }
  });
  it('validates host identity, roster integrity and self-contained custom backgrounds', () => {
    const state = createInitialRoomState({ hostPeerId: HOST });
    const check = patch => validateIncomingMessage({
      type: PROTOCOL_TYPES.ROOM_STATE_SYNC, roomState: { ...state, ...patch },
    }, HOST, HOST).valid;
    expect(check({ customBgUrl: 'data:image/jpeg;base64,AAAA' })).toBe(true);
    expect(check({ customBgUrl: 'https://example.invalid/photo' })).toBe(false);
    expect(check({ hostPeerId: GUEST })).toBe(false);
    expect(check({ members: [null] })).toBe(false);
    expect(check({ members: [...state.members, ...state.members] })).toBe(false);
    expect(check({ members: [...state.members, ...[1, 2, 3, 4].map(i => createMember({ peerId: 'g' + i }))] })).toBe(false);
    expect(check({ shots: Infinity })).toBe(false);
  });
  it('restricts capture and clock responses to the host', () => {
    for (const type of [PROTOCOL_TYPES.CAPTURE_RELEASE, PROTOCOL_TYPES.CLOCK_REPLY]) {
      expect(validateIncomingMessage({ type, timestamp: 1234 }, GUEST, HOST).valid).toBe(false);
      expect(validateIncomingMessage({ type, timestamp: Infinity }, HOST, HOST).valid).toBe(false);
      expect(validateIncomingMessage({ type, timestamp: 1234 }, HOST, HOST).valid).toBe(true);
    }
  });
});
