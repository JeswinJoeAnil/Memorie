// Repeated production workflow with synthetic camera. Run separately from timed benchmarks.
import { preview } from 'vite';
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { syntheticCamera } from './synthetic.mjs';

const [dir = 'dist', cycles = '5', shots = '20'] = process.argv.slice(2);
const server = await preview({
  base: '/Memorie/', build: { outDir: resolve(dir) },
  preview: { port: 8797, strictPort: true, host: '127.0.0.1' },
});
const browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.addInitScript(syntheticCamera, { width: 1280, height: 720 });
  await page.addInitScript(() => {
    const urls = new Map();
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    URL.createObjectURL = blob => {
      const url = create(blob);
      urls.set(url, blob.size);
      return url;
    };
    URL.revokeObjectURL = url => { urls.delete(url); revoke(url); };
    window.liveUrls = () => ({ count: urls.size, bytes: [...urls.values()].reduce((sum, n) => sum + n, 0) });
  });
  const cdp = await page.context().newCDPSession(page);
  await page.goto('http://127.0.0.1:8797/Memorie/');
  const click = selector => page.evaluate(sel => document.querySelector(sel).click(), selector);
  const wait = (selector, present = true) => page.waitForFunction(
    ([sel, state]) => !!document.querySelector(sel) === state, [selector, present]);
  const timer = page.locator('.camera-options button').filter({ hasText: 'Timer' });
  for (let i = 0; i < 5 && !/off/i.test(await timer.textContent()); i++) await timer.evaluate(el => el.click());
  const samples = [];
  for (let i = 1; i <= Number(cycles); i++) {
    await wait('.start-button');
    await click('.start-button');
    await page.waitForFunction(() => document.querySelector('video.live-video')?.videoWidth >= 1280 && !document.querySelector('.fallback-video') && !document.querySelector('.camera-status-bar'));
    for (let j = 1; j <= Number(shots); j++) {
      await click('.shutter-large:not(.burst-button)');
      await wait('.go-to-editor-bar');
      if (j < Number(shots)) {
        await click('.camera-options button:last-child');
        await wait('.go-to-editor-bar', false);
      }
    }
    await click('.editor-bar-btn');
    await wait('.photo-result');
    await page.locator('.gallery-filters button', { hasText: 'Classic' }).click();
    for (let j = 0; j < 3; j++) {
      await click('[data-template="scrap"]');
      await wait('.photo-result.frame-scrap');
      await click('[data-template="korean"]');
      await wait('.photo-result.frame-korean');
    }
    await click('.export-grid button');
    await wait('.mobile-result-overlay img');
    await page.evaluate(() => document.querySelector('.mobile-result-overlay img').decode());
    const beforeGC = (await cdp.send('Runtime.getHeapUsage')).usedSize;
    await click('.close-result');
    await click('.back-to-booth-btn');
    await wait('.secondary-actions button');
    await click('.secondary-actions button');
    await wait('.go-to-editor-bar', false);
    await page.waitForTimeout(1100);
    // Playwright selector diagnostics can pin nodes via DevTools' console.
    // Release inspector references in both builds before measuring the app.
    await cdp.send('Runtime.discardConsoleEntries');
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters');
    const live = await page.evaluate(() => ({
      ...liveUrls(), active: tracks.filter(t => t.readyState === 'live').length,
    }));
    const sample = { cycle: i, beforeGC, heap: heap.usedSize, nodes, jsEventListeners, ...live };
    console.log(JSON.stringify(sample));
    samples.push(sample);
  }
  if (process.env.SNAPSHOT) {
    const { appendFileSync, writeFileSync } = await import('node:fs');
    writeFileSync(process.env.SNAPSHOT, '');
    cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => appendFileSync(process.env.SNAPSHOT, chunk));
    await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  }
  assert.deepEqual(errors, []);
  if (!process.env.BASELINE) {
    const first = samples[0], last = samples.at(-1);
    assert(samples.every(s => !s.active), 'Booth camera still active after leaving the editor');
    assert(last.count <= first.count && last.bytes <= first.bytes + 100000, 'Unexpected photo URL retention');
    assert(last.heap < first.heap * 1.35, 'Review post-GC heap growth');
  }
} finally {
  await browser.close();
  await server.close();
}
