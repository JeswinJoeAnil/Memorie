// Run with node tests/editor-benchmark.mjs. Uses a fresh browser profile and
// synthetic photos. No camera, signalling, fonts or other external requests.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import assert from 'node:assert/strict';
import react from '@vitejs/plugin-react';
import sharp from 'sharp';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const artifacts = process.env.EDITOR_ARTIFACTS;
async function comparePreview(page, id) {
  const output = await page.evaluate(options => window.renderCase(options), { id, useBlob: !!process.env.BLOB_INPUT });
  const exported = Buffer.from(output.split(',')[1], 'base64');
  const preview = await page.locator('.photo-result').screenshot();
  await page.evaluate(() => window.releaseCase());
  if (artifacts) {
    await mkdir(artifacts, { recursive: true });
    await writeFile(path.join(artifacts, id + '-export.png'), exported);
    await writeFile(path.join(artifacts, id + '-preview.png'), preview);
  }
  const { width, height } = await sharp(preview).metadata();
  // Ignore fully transparent corners where the page background shows through.
  const a = await sharp(preview).ensureAlpha().raw().toBuffer();
  const b = await sharp(exported).resize(width, height, { fit: 'fill' }).ensureAlpha().raw().toBuffer();
  let error = 0;
  let channels = 0;
  for (let i = 0; i < a.length; i += 4) if (b[i + 3] === 255) {
    for (let k = 0; k < 3; k++) error += Math.abs(a[i + k] - b[i + k]);
    channels += 3;
  }
  return Number((error / channels).toFixed(2));
}

const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: 0, hmr: false },
  cacheDir: 'node_modules/.vite-editor-benchmark',
  optimizeDeps: { entries: ['tests/editor-fixture.jsx'] },
  plugins: [react(), {
    name: 'editor-fixture',
    // Use the same fixture and dependencies when comparing a saved build.
    enforce: 'pre',
    load(id) {
      const file = id.split('?')[0];
      if (process.env.EDITOR_SOURCE && file.startsWith(process.cwd().replaceAll('\\', '/') + '/src/') &&
          /\.(jsx?|css)$/.test(file)) {
        return readFile(path.join(process.env.EDITOR_SOURCE, path.relative(process.cwd(), file)), 'utf8');
      }
    },
    transformIndexHtml: {
      order: 'pre',
      handler: () => '<!doctype html><div id="root"></div><script type="module" src="/tests/editor-fixture.jsx"></script>',
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error' || msg.type() === 'debug') console.error(msg.text().slice(0, 180)); });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.exerciseStrip);
  console.log('Browser', browser.version());
  const previews = {};
  for (const id of ['korean', 'scrap', 'magazine', 'doodle', 'custom-gingham-wave', 'custom-ribbon']) {
    previews[id] = await comparePreview(page, id);
  }
  console.log('Mean absolute RGB error vs preview (0–255)', previews);
  const result = process.env.VISUAL_ONLY ? { failures: [] }
    : await page.evaluate(runs => Promise.race([
        window.exerciseStrip(runs),
        new Promise((_, reject) => setTimeout(() => reject(Error('Export benchmark stalled')), 180000)),
      ]), Number(process.env.RUNS || 3));
  console.log(JSON.stringify(result, null, 2));
  assert.deepEqual(errors, []);
  if (!process.env.EDITOR_SOURCE) assert.deepEqual(result.failures, []);
  if (!process.env.EDITOR_SOURCE) for (const [name, error] of Object.entries(previews)) assert.ok(error < 10, name + ' visual mismatch');
} finally {
  await browser?.close();
  await server.close();
}
