import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '../src/styles.css';
import { PhotoResult } from '../src/components/PhotoResult.jsx';
import { frames, customTemplates, filters, BACKGROUNDS, stickerCategories } from '../src/constants/assets.js';
import { renderExport } from '../src/utils/exportCanvas.js';
import { exportStripAsGif } from '../src/utils/gifExport.js';

function syntheticPhoto(color) {
  const c = document.createElement('canvas');
  c.width = 1600;
  c.height = 1200;
  const ctx = c.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(200, 100, 200, 200);
  ctx.fillRect(1200, 900, 200, 200);
  return c.toDataURL();
}

const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
const root = createRoot(document.querySelector('#root'));
const element = { current: null };
const clean = { id: 'normal', css: '' };
const colors = ['#f02020', '#20f020', '#2020f0', '#f0f020'];
const photos = colors.map(syntheticPhoto);
const animations = { 0: { frames: photos, boomerang: false } };
const noop = () => {};

async function mount(frame, filter, capturedAnimations, edits = {}) {
  const props = {
    frame, filter, capturedAnimations, photos: photos.slice(0, frame.slots || 3),
    accent: '#ee5588', decorations: [], setDecorations: noop, setActiveDecoId: noop,
    doodlePaths: [], doodleBrush: { color: '#123456', size: 6 },
    zoom: 1, rotation: 0, vignette: 16, timestamp: { time: '01.00', date: '02.02' },
    stripElementRef: element, ...edits,
  };
  flushSync(() => root.render(<div className="editor-strip-canvas" style={{ width: 700, height: 850 }}><PhotoResult {...props} /></div>));
  const images = Array.from(element.current.querySelectorAll('img'));
  await Promise.all(images.map(async image => {
    if (capturedAnimations || (filter !== clean && image.hasAttribute('data-photo-index'))) return;
    try { await image.decode(); }
    catch { throw new Error('Could not decode ' + frame.id + ' ' + image.src.slice(0, 80)); }
  }));
  await raf();
  await raf();
  return { photos: props.photos, filter, stripElement: element.current, type: 'png' };
}

window.renderCase = async ({ id, useBlob }) => {
  const frame = [...frames, ...customTemplates].find(f => f.id === id);
  const urls = await Promise.all(photos.map(async src =>
    useBlob ? URL.createObjectURL(await (await fetch(src)).blob()) : src));
  const sticker = stickerCategories.flatMap(c => c.items).find(s => s.endsWith('.png'));
  const args = await mount(frame, clean, null, {
    photos: urls.slice(0, frame.slots || 3),
    stripBackground: BACKGROUNDS[0],
    decorations: [
      { id: 'a', x: 65, y: 23, type: 'text', color: '#fff', content: 'MEMORIE+', rotation: 11, font: 'Arial' },
      { id: 'b', x: 32, y: 70, type: 'sticker', content: sticker, isImage: true, showBg: false, scaleX: -0.7, scaleY: 0.6, rotation: -12 },
    ],
    doodlePaths: [{ color: '#ee2288', size: 6, previewWidth: 380, points: [{ x: 0.12, y: 0.14 }, { x: 0.28, y: 0.42 }, { x: 0.71, y: 0.55 }] }],
    rotation: 5, zoom: 1.12, fitSettings: { 1: 'contain' },
    photoScales: { 0: { x: 0.95, y: 0.94, dx: 6, dy: -12 } },
  });
  // Let CSS transitions and the React preview settle for the reference.
  await new Promise(resolve => setTimeout(resolve, 300));
  const canvas = await renderExport(args);
  const url = canvas.toDataURL();
  canvas.width = 0;
  window.releaseCase = () => { if (useBlob) urls.forEach(src => URL.revokeObjectURL(src)); };
  return url;
};

window.exerciseStrip = async runs => {
  const failures = [];
  const times = {};
  const hashes = {};
  let count = 0;
  async function time(name, task) {
    const start = performance.now();
    const out = await task();
    (times[name] ||= []).push(Math.round(performance.now() - start));
    return out;
  }
  for (const frame of [...frames, ...customTemplates]) {
    console.debug('clean', frame.id);
    const args = await mount(frame, clean);
    const canvas = await time('clean', () => renderExport(args));
    const { width, height } = canvas;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const hash = await crypto.subtle.digest('SHA-256', pixels);
    hashes[frame.id] = [width, height, Array.from(new Uint8Array(hash).slice(0, 6)).map(x => x.toString(16).padStart(2, '0')).join('')];
    if (width !== 900) failures.push([frame.id, 'width', width]);
    frame.photoSlots?.forEach(({ x, y, w, h }, i) => {
      const index = 4 * (Math.round((x + w / 2) * width) + Math.round((y + h / 2) * height) * width);
      const rgba = Array.from(pixels.slice(index, index + 4));
      const expected = colors[i].match(/[0-9a-f]{2}/g).map(value => parseInt(value, 16));
      if (expected.some((value, channel) => Math.abs(rgba[channel] - value) > 25) || rgba[3] !== 255) {
        failures.push([frame.id, i, rgba]);
      }
      count++;
    });
    canvas.width = 0;
  }
  for (const frame of [frames[0], customTemplates[1]]) {
    console.debug('still', frame.id);
    const args = await mount(frame, filters[1]);
    for (let i = 0; i < runs; i++) {
      const canvas = await time(frame.id + '-still', () => renderExport(args));
      canvas.width = 0;
    }
    console.debug('gif', frame.id);
    const gifArgs = await mount(frame, filters[1], animations);
    for (let i = 0; i < runs; i++) {
      const gif = await time(frame.id + '-gif', () => exportStripAsGif({ ...gifArgs, animations }));
      if (gif.type !== 'image/gif' || gif.size < 1024) failures.push([frame.id, gif.size]);
    }
  }
  root.unmount();
  return { count, failures, times, hashes };
};
