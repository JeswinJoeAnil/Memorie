// Opt-in integration check. Only the public model is requested off origin.
import { chromium, expect } from '@playwright/test';
import { preview } from 'vite';
import { syntheticCamera } from './synthetic.mjs';

const base = process.env.PAGES_BASE || '/Memorie/';
const server = await preview({ base, build: { outDir: process.argv[2] || 'dist' }, preview: { host: '127.0.0.1', port: 8860, strictPort: true } });
let browser;
try {
  browser = await chromium.launch({ channel: process.env.CHANNEL || 'chrome' });
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const workers = [], wasm = [], errors = [];
  page.on('requestfailed', req => console.warn(req.url().slice(0,110), req.failure()?.errorText));
  page.on('worker', worker => workers.push(worker.url()));
  page.on('response', response => {
    if (response.url().endsWith('.wasm') && response.ok()) wasm.push(response.url());
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => {
    if (msg.type() === 'error') console.error(msg.text().slice(0, 220));
  });
  await page.context().route(/^https?:/, route => {
    const u = new URL(route.request().url());
    return u.hostname === '127.0.0.1' ||
      (u.origin === 'https://storage.googleapis.com' && u.pathname.endsWith('/selfie_segmenter.tflite'))
      ? route.continue() : route.abort();
  });
  await page.addInitScript(syntheticCamera);
  await page.addInitScript(() => {
    window.WebSocket = class {
      constructor() {
        setTimeout(() => {
          this.readyState = 1;
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: 'OPEN' }) });
        }, 20);
      }
      send() {}
      close() { this.readyState = 3; }
    };
  });
  await page.goto(server.resolvedUrls.local[0]);
  const click = selector => page.locator(selector).first().evaluate(el => el.click());
  await click('.start-button');
  await expect(page.locator('.accessible-status')).toHaveText('Camera ready.');
  await click('.hero-actions button.supporting-action');
  await click('.studio-action-create');
  await click('.studio-enter-btn');
  await page.locator('.studio-shutter-btn').waitFor();
  await expect.poll(() => wasm.length, { timeout: 35000 }).toBeGreaterThan(0);
  await expect(page.locator('.studio-seg-status')).toHaveCount(0, { timeout: 30000 });
  console.log({ workers, wasm, errors });
  expect(errors).toEqual([]);
  expect(wasm.some(url => url.includes('vision_wasm_module_internal'))).toBe(true);
  expect(page.workers().some(w => w.url().includes('vision.worker'))).toBe(true);
  await page.getByText(/Shared set .* Switch/).click();
  await expect(page.locator('.studio-seg-status')).toHaveCount(0);
  await click('.studio-room-back');
  await expect.poll(() => page.workers().some(w => w.url().includes('vision.worker')), { timeout: 10000 }).toBe(false);
  console.log('Shared set initialized and released its production worker.');
} finally {
  await browser?.close();
  await server.close();
}
