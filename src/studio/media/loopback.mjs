// Run from the project root with node src/studio/media/loopback.mjs.
// Browser WebRTC and PeerJS run unmodified. Signaling stays in this tab,
// no STUN/TURN or external requests, no camera permissions, no real photos.
import { build } from 'vite';
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const source = process.env.STUDIO_SOURCE;
const runs = Math.max(1, Number(process.env.RUNS || 1));
const result = await build({
  configFile: false, logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    lib: { entry: 'studio-test', name: 'StudioTest', formats: ['iife'] },
  },
  plugins: [{
    name: 'studio-test',
    resolveId: id => id.endsWith('studio-test') ? 'studio-test' : null,
    load(id) {
      const relative = path.relative(process.cwd(), id);
      if (source && relative.startsWith('src' + path.sep)) {
        return readFileSync(path.join(source, relative), 'utf8');
      }
      if (id !== 'studio-test') return null;
      return `
      import { createElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import { useStudioRoom } from '/src/hooks/useStudioRoom.js';
      export function mount(sessions, index) {
        const root = createRoot(document.body.appendChild(document.createElement('div')));
        function Participant() {
          sessions[index] = useStudioRoom();
          return null;
        }
        root.render(createElement(Participant));
        return () => root.unmount();
      }`;
    },
  }],
});
const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') console.error(msg.text()); });
  await page.route('**/*', route => route.request().url() === 'http://localhost/'
    ? route.fulfill({ contentType: 'text/html', body: '<body></body>' }) : route.abort());
  await page.goto('http://localhost/');
  await page.evaluate(() => {
    const sockets = new Map();
    let nextId = 0;
    window.fetch = async () => new Response('guest-' + (++nextId));
    window.WebSocket = class LocalSignal {
      constructor(url) {
        this.id = new URL(url).searchParams.get('id');
        sockets.set(this.id, this);
        setTimeout(() => {
          this.readyState = 1;
          this.onopen?.();
          this.deliver({ type: 'OPEN' });
        });
      }
      send(data) {
        const packet = JSON.parse(data);
        if (packet.type === 'HEARTBEAT') return;
        if (packet.type === 'OFFER') window.offers++;
        const destination = sockets.get(packet.dst);
        if (destination) destination.deliver({ ...packet, src: this.id });
        else this.deliver({ type: 'EXPIRE', src: packet.dst });
      }
      deliver(data) {
        setTimeout(() => this.onmessage?.({ data: JSON.stringify(data) }), window.delay);
      }
      close() {
        this.readyState = 3;
        sockets.delete(this.id);
        for (const socket of sockets.values()) socket.deliver({ type: 'LEAVE', src: this.id });
      }
    };
    window.pcs = [];
    window.RTCPeerConnection = class Loopback extends RTCPeerConnection {
      constructor(config) {
        super({ ...config, iceServers: [] });
        window.pcs.push(this);
      }
      createDataChannel(...args) {
        return this.control = super.createDataChannel(...args);
      }
    };
  });
  await page.addScriptTag({ content: result[0].output[0].code });
  console.log('Chromium', browser.version());
  for (const size of Array.from({ length: runs }, () => [2, 3, 4]).flat()) {
    const report = await page.evaluate(async ({ size, delay, extended }) => {
      window.delay = delay;
      window.offers = 0;
      window.pcs = [];
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      async function waitFor(predicate, ms = 10000) {
        const until = performance.now() + ms;
        while (!predicate() && performance.now() < until) await sleep(25);
        return !!predicate();
      }
      const sessions = [];
      const stops = [];
      const streams = Array.from({ length: size }, (_, index) => {
        stops.push(window.StudioTest.mount(sessions, index));
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const ticker = setInterval(() => {
          ctx.fillStyle = 'hsl(' + index * 60 + ', 100%, 50%)';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = '#fff';
          ctx.fillText(String(performance.now()), 10, 20);
        }, 66);
        const stream = canvas.captureStream(15);
        stops.push(() => { clearInterval(ticker); stream.getTracks().forEach(t => t.stop()); });
        return stream;
      });
      await waitFor(() => sessions.filter(Boolean).length === size);
      const code = await sessions[0].createRoom(streams[0], 'Host');
      const start = performance.now();
      await Promise.all(streams.slice(1).map((stream, i) => sessions[i + 1].joinRoom(code, stream, 'Guest ' + i)));
      const full = () => sessions.every(s => s.participants.length === size - 1 &&
        s.participants.every(p => p.stream?.active));
      const connected = await waitFor(full);
      if (!connected) throw new Error('Room failed to connect: ' + JSON.stringify(sessions.map(s =>
        [s.connectionState, s.errorMessage, s.participants.length])));
      const connectMs = Math.round(performance.now() - start);
      const offers = window.offers;
      const totals = async () => {
        let dataBytes = 0, decoded = 0;
        await Promise.all(window.pcs.map(async pc => {
          if (pc.connectionState !== 'connected') return;
          (await pc.getStats()).forEach(row => {
            if (row.type === 'data-channel') dataBytes += row.bytesSent;
            if (row.type === 'inbound-rtp') {
              if (row.framesDecoded > 0) decoded++;
            }
          });
        }));
        return { dataBytes, decoded };
      };
      // Large synthetic custom background. No decoding needed at the hook boundary.
      const bg = 'data:image/jpeg;base64,' + 'A'.repeat(200000);
      sessions[0].updateHostSettings({ customBgUrl: bg, layout: 'windows' });
      await waitFor(() => sessions.every(s => s.roomState?.customBgUrl === bg), 3000);
      const before = await totals();
      for (let i = 0; i < 10; i++) {
        sessions[1].updateSelfParticipant({ transform: {
          ...sessions[1].roomState.members[1].transform, x: 0.4 + i * 0.01, isManual: true,
        } });
        await sleep(50);
      }
      const aligned = await waitFor(() => sessions.every(s => s.roomState?.layout === 'windows' &&
        s.roomState?.customBgUrl === bg && s.roomState?.members.find(m => m.peerId === sessions[1].selfPeerId)?.transform.x === 0.49 &&
        JSON.stringify(s.roomState.members) === JSON.stringify(sessions[0].roomState.members)), 4000);
      const after = await totals();
      const members = sessions.map(s => s.participants.filter(p => p.stream?.active).length);
      const checks = {};
      if (extended) {
        // Close one real SCTP channel without closing that member's video.
        // A renewed control connection must receive the latest full scene.
        const control = window.pcs.find(pc => pc.control?.readyState === 'open');
        const previousOffers = window.offers;
        control.control.close();
        await sleep(120);
        sessions[0].updateHostSettings({ timer: 10, customBgUrl: bg + 'AAAA' });
        checks.reconnected = await waitFor(() => window.offers > previousOffers && full() &&
          sessions.every(s => s.roomState.customBgUrl === bg + 'AAAA' && s.roomState.timer === 10 &&
            s.roomState.members.find(m => m.peerId === sessions[1].selfPeerId)?.transform.x === 0.49));
        sessions[1].updateSelfParticipant({ paused: true, ready: true });
        checks.paused = await waitFor(() => sessions.every(s =>
          s.roomState.members.some(m => m.peerId === sessions[1].selfPeerId && m.paused && m.ready)));
        sessions[1].updateSelfParticipant({ paused: false });
        let received = 0;
        for (const s of sessions.slice(1)) {
          stops.push(s.onData(m => { if (m.type === 'SHUTTER') received++; }));
        }
        const timestamp = Date.now();
        sessions[0].broadcast({ type: 'SHUTTER', timestamp, totalShots: 1,
          timerSec: 2, captureTimestamps: [timestamp + 2000] });
        checks.shutter = await waitFor(() => received === size - 1, 2500);
        let hostDone = false;
        const done = sessions[0].waitForCapture().then(() => { hostDone = true; });
        await sleep(100);
        checks.waited = !hostDone;
        const ackStart = performance.now();
        await Promise.all([done, ...sessions.slice(1).map(s => s.waitForCapture())]);
        checks.released = performance.now() - ackStart < 2500;
        if (size === 4) {
          const overflow = [];
          stops.push(window.StudioTest.mount(overflow, 0));
          await waitFor(() => overflow[0]);
          const refused = await overflow[0].joinRoom(code, streams[0].clone(), 'Extra');
          checks.full = !refused && full();
          overflow[0].leaveRoom();
        }
      }
      sessions.at(-1).leaveRoom();
      const departed = await waitFor(() => sessions.slice(0, -1).every(s => s.participants.length === size - 2), 1500);
      if (extended) {
        const joined = await sessions.at(-1).joinRoom(code, streams.at(-1), 'New guest');
        checks.rejoined = joined && await waitFor(full);
        sessions[0].leaveRoom();
        checks.hostExit = await waitFor(() => sessions.slice(1).every(s =>
          s.connectionState === 'error' && !s.localStream.active));
      }
      sessions.forEach(s => s.leaveRoom());
      stops.forEach(stop => stop());
      await sleep(80);
      return { size, delay, connected, connectMs, offers, aligned, members,
        updateBytes: after.dataBytes - before.dataBytes, decoded: after.decoded,
        departed, checks, remaining: window.pcs.filter(pc => pc.connectionState !== 'closed').length };
    }, { size, delay: Number(process.env.SIGNAL_DELAY || 0), extended: process.env.EXTENDED === '1' });
    console.log(JSON.stringify(report));
    if (!report.connected || !report.aligned || report.decoded !== size * (size - 1) ||
        !report.departed || report.remaining || report.updateBytes > 250000 ||
        Object.values(report.checks).includes(false)) {
      process.exitCode = 1;
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
