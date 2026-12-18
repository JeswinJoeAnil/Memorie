import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioMediaManager } from './studioMediaManager.js';
import { createInitialRoomState, createMember } from '../room/roomState.js';

vi.mock('peerjs', () => ({ default: class {} }));

function connection(peer) {
  return Object.assign(new EventEmitter(), {
    peer, open: true, answer: vi.fn(), send: vi.fn(), close: vi.fn(), dataChannel: { bufferedAmount: 0 },
  });
}

describe('Studio connections', () => {
  let manager;
  const host = createInitialRoomState({ hostPeerId: 'host' });
  const members = [...host.members, { ...createMember({ peerId: 'guest' }), protocolVersion: 2 }];
  beforeEach(() => {
    vi.useFakeTimers();
    manager = new StudioMediaManager({
      onMessage: vi.fn(), onStreamAdded: vi.fn(), onStreamRemoved: vi.fn(), onPeerGone: vi.fn(),
    });
    manager.isHost = true;
    manager.hostId = manager.selfPeerId = 'host';
    manager.localStream = {};
  });
  afterEach(() => {
    manager.destroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('withholds video and room data until identity and admission', () => {
    const call = connection('guest');
    const control = connection('guest');
    manager._receiveCall(call);
    manager._receiveControl(control);
    control.emit('open');
    control.emit('data', { type: 'PRINT_REQUEST' });
    manager.sendState(host);
    manager.broadcast({ type: 'SHUTTER' });
    expect(control.send).not.toHaveBeenCalled();
    expect(manager.onMessage).not.toHaveBeenCalled();
    expect(call.answer).not.toHaveBeenCalled();
    manager.reconcile(members);
    expect(call.answer).toHaveBeenCalledWith(manager.localStream);
    manager.reconcile(host.members);
    expect(call.close).toHaveBeenCalledOnce();
    expect(control.close).toHaveBeenCalledOnce();
    expect(manager.connections.size).toBe(0);
  });

  it('ignores stale callbacks from superseded media connections', () => {
    manager.reconcile(members);
    const first = connection('guest');
    const second = connection('guest');
    manager._receiveCall(first);
    manager._receiveCall(second);
    const stream = { getVideoTracks: () => [] };
    second.emit('stream', stream);
    first.emit('close');
    first.emit('stream', { getVideoTracks: () => [] });
    expect(manager.getStream('guest')).toBe(stream);
    expect(manager.onStreamRemoved).not.toHaveBeenCalled();
    second.emit('close');
    vi.advanceTimersByTime(8100);
    expect(manager.onPeerGone).toHaveBeenCalledWith('guest');
  });

  it('coalesces snapshots under pressure and sends a full background after reconnect', () => {
    const control = connection('guest');
    manager._receiveControl(control);
    manager.reconcile(members);
    const state = { ...host, members, customBgUrl: 'data:image/jpeg;base64,AAAA' };
    manager.sendState(state);
    control.dataChannel.bufferedAmount = 250000;
    for (let i = 2; i <= 15; i++) manager.sendState({ ...state, version: i });
    expect(control.send).toHaveBeenCalledTimes(1);
    control.dataChannel.bufferedAmount = 0;
    vi.advanceTimersByTime(100);
    expect(control.send).toHaveBeenCalledTimes(2);
    expect(control.send.mock.calls[1][0]).toMatchObject({
      reuseBackground: true, roomState: { version: 15, customBgUrl: null },
    });
    const next = connection('guest');
    manager._receiveControl(next);
    manager.sendState(state);
    expect(next.send.mock.calls[0][0].roomState.customBgUrl).toBe(state.customBgUrl);
  });

  it('expires unapproved calls, limits pending slots and cancels teardown callbacks', () => {
    const calls = ['a', 'b', 'c', 'd'].map(connection);
    calls.forEach(call => manager._receiveCall(call));
    expect(manager.connections.size).toBe(3);
    expect(calls[3].close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(15000);
    expect(manager.connections.size).toBe(0);
    expect(calls.every(call => !call.answer.mock.calls.length)).toBe(true);
    manager.destroy();
    manager._receiveCall(connection('later'));
    expect(manager.connections.size).toBe(0);
  });

  it('rejects fresh simultaneous guest glare but accepts a fallback call when outgoing offer stalls', () => {
    const guestMgr = new StudioMediaManager({
      onMessage: vi.fn(), onStreamAdded: vi.fn(), onStreamRemoved: vi.fn(), onPeerGone: vi.fn(),
    });
    guestMgr.isHost = false;
    guestMgr.hostId = 'host';
    guestMgr.selfPeerId = 'aaa';
    guestMgr.localStream = {};
    guestMgr.peer = { disconnected: false, destroyed: true, call: vi.fn() };
    guestMgr.reconcile([
      { peerId: 'host', protocolVersion: 2 },
      { peerId: 'aaa', protocolVersion: 2 },
      { peerId: 'bbb', protocolVersion: 2 },
    ]);
    const outgoing = connection('bbb');
    guestMgr._bindMedia(guestMgr._entry('bbb'), outgoing, false);
    const earlyGlare = connection('bbb');
    guestMgr._receiveCall(earlyGlare);
    expect(earlyGlare.close).toHaveBeenCalledOnce();
    expect(earlyGlare.answer).not.toHaveBeenCalled();

    vi.advanceTimersByTime(4500);
    const fallback = connection('bbb');
    guestMgr._receiveCall(fallback);
    expect(fallback.answer).toHaveBeenCalledWith(guestMgr.localStream);
    expect(outgoing.close).toHaveBeenCalledOnce();
    guestMgr.destroy();
  });
});
