import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { syntheticCamera } from './synthetic.mjs';

const errors = new WeakMap();
test.beforeEach(async ({ page }) => {
  errors.set(page, []);
  page.on('pageerror', err => errors.get(page).push(err.message));
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.addInitScript(syntheticCamera);
});
test.afterEach(async ({ page }) => expect(errors.get(page)).toEqual([]));

const primary = '.capture-btn-row .shutter-large:not(.burst-button)';
const preview = '.photo-result [data-photo-index]';
const direct = (page, sel) => page.locator(sel).first().evaluate(el => el.click());

async function start(page) {
  test.skip(!(await page.evaluate(() => typeof HTMLCanvasElement.prototype.captureStream === 'function')),
    'This engine has no canvas MediaStream source. Run camera checks on a device.');
  await page.goto('./');
  await page.locator('.start-button').click();
  await expect(page.locator('.accessible-status')).toHaveText('Camera ready.');
}
async function timerOff(page) {
  const timer = page.locator('.camera-options button').filter({ hasText: 'Timer' });
  for (let i = 0; i < 5 && !/off/i.test(await timer.textContent()); i++) await timer.evaluate(el => el.click());
  await expect(timer).toContainText('off');
}
async function fixture() {
  return { name: 'test.png', mimeType: 'image/png', buffer: await sharp({
    create: { width: 2500, height: 1750, channels: 4, background: { r: 196, g: 40, b: 112, alpha: .5 } },
  }).png().toBuffer() };
}
async function pixel(page, selector, x, y) {
  return page.locator(selector).first().evaluate(async (img, [x, y]) => {
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, -Math.floor(x * img.naturalWidth), -Math.floor(y * img.naturalHeight));
    return [img.naturalWidth, img.naturalHeight, ...ctx.getImageData(0, 0, 1, 1).data];
  }, [x, y]);
}
async function download(page, format) {
  const saved = page.waitForEvent('download', { timeout: 25000 });
  await page.locator('.export-grid button').filter({ hasText: format }).first().evaluate(el => el.click());
  const file = await saved;
  const meta = await sharp(await file.path(), { animated: true }).metadata();
  await expect(page.locator('.mobile-result-overlay img')).toBeVisible();
  await direct(page, '.close-result');
  return meta;
}

test('mobile startup budget and intent-only loading', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests = [];
  page.on('request', r => requests.push(r.url()));
  await page.goto('./');
  await expect(page.locator('.start-button')).toBeEnabled();
  await page.waitForLoadState('networkidle');
  expect(await page.evaluate(() => inputs.length)).toBe(0);
  const local = requests.filter(url => url.startsWith('http://127.0.0.1'));
  expect(local.filter(url => /StudioMode|visionRuntime|EditorTools|gifExport|exportCanvas|\.wasm|\.mp3|\.wav|pixelFilters|thumb-|\.jpg/.test(url))).toEqual([]);
  expect(local.length).toBeLessThanOrEqual(10);
  await page.locator('a[href="#templates"]').filter({ hasText: 'Browse' }).click();
  await page.locator('.template-card-custom').first().scrollIntoViewIfNeeded();
  await expect(page.locator('.custom-template-thumb').first()).toHaveAttribute('src', /thumb-.*webp/);
  await expect.poll(() => page.locator('.custom-template-thumb').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
});

test('camera framing, burst, editing, export and recovery on reload', async ({ page }) => {
  await start(page);
  await expect.poll(() => page.evaluate(() => inputs)).toEqual([{ video: expect.any(Object), audio: false }]);
  await timerOff(page);
  await page.getByRole('radio').nth(1).click();
  await direct(page, '.burst-button');
  await expect(page.locator(preview)).toHaveCount(2);
  expect(await page.evaluate(() => tracks.map(t => t.readyState))).toEqual(['ended']);
  const [width, height, red, , blue] = await pixel(page, preview, .18, .5);
  expect([width, height]).toEqual([1920, 1080]);
  expect(blue - red).toBeGreaterThan(110);
  expect((await pixel(page, preview, .5, .05))[2]).toBeGreaterThan(230);
  await page.locator('.photo-slot').first().press('ArrowRight');
  await direct(page, '#strip-tab-stickers');
  await direct(page, '.image-sticker-chip');
  await expect(page.locator('.drag-sticker')).toHaveCount(1);
  await page.locator('.drag-sticker').first().press('ArrowDown');
  await direct(page, '.template-card-custom');
  await expect(page.locator('.custom-template-overlay')).toHaveAttribute('src', /\.png$/);
  await expect(page.locator(preview)).toHaveCount(2);
  const info = await download(page, 'PNG');
  expect(info.format).toBe('png');
  expect(info.width).toBe(900);
  expect(info.height).toBeGreaterThan(info.width);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.locator(preview)).toHaveCount(2);
  await expect(page.locator('.drag-sticker')).toHaveCount(1);
  expect((await pixel(page, preview, .18, .5)).slice(0, 2)).toEqual([width, height]);
  await direct(page, '.back-to-booth-btn');
  // The booth scrolls into position while the editor exits. Exercise native keyboard activation.
  const clear = page.getByRole('button', { name: 'Clear roll' });
  await expect(clear).toBeEnabled();
  const confirmClear = page.waitForEvent('dialog', { timeout: 10000 }).then(async dialog => {
    expect(dialog.message()).toMatch(/clear all 2 photos/i);
    await dialog.accept();
  });
  await Promise.all([confirmClear, clear.press('Enter')]);
  await expect(page.locator('.go-to-editor-bar')).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.locator('.import-btn')).toBeEnabled();
  await expect(page.locator('.go-to-editor-bar')).toHaveCount(0);
});

test('denied camera, corrupt file, original alpha, offline editor retry and JPG', async ({ page }) => {
  await page.addInitScript(() => {
    if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
  });
  await page.goto('./');
  await page.locator('.start-button').click();
  await expect(page.locator('.camera-status-bar')).toContainText('permission denied');
  await page.locator('#booth-file-upload').setInputFiles({ name: 'bad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('broken') });
  await expect(page.locator('.import-btn')).toBeEnabled();
  await expect(page.locator('.go-to-editor-bar')).toHaveCount(0);
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  await page.route(/EditorTools-.*\.js/, r => r.abort());
  await page.locator('.editor-bar-btn').click();
  await expect(page.locator('.feature-loading')).toContainText('retry');
  await page.unroute(/EditorTools-.*\.js/);
  await page.locator('.feature-loading').getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator(preview)).toHaveCount(1);
  const p = await pixel(page, preview, .5, .5);
  expect(p.slice(0, 2)).toEqual([2500, 1750]);
  expect(p[5]).toBeCloseTo(128, -1);
  const info = await download(page, 'JPG');
  expect(info.format).toBe('jpeg');
  expect(info.width).toBe(900);
});

test('cancelled GIF, double click, countdown interruption and camera loss', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const shot = document.querySelector('.capture-btn-wrapper:last-child button');
    shot.click(); shot.click();
  });
  await expect(page.locator('.countdown')).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.stop-button')).toHaveCount(0);
  expect(await page.evaluate(() => tracks[0].readyState)).toBe('ended');
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.accessible-status')).toHaveText('Camera ready.');
  await timerOff(page);
  await direct(page, '.gif-mode-btn');
  await direct(page, primary);
  await expect(page.locator('.gif-recording-overlay')).toBeVisible();
  await direct(page, '.stop-button');
  await expect(page.locator('.gif-recording-overlay')).toHaveCount(0);
  await page.evaluate(() => {
    const [current] = document.querySelector('video.live-video').srcObject.getVideoTracks();
    current.stop();
    current.dispatchEvent(new Event('ended'));
    // A manually stopped CanvasCaptureMediaStreamTrack can suppress ended
    // in Firefox. Also signal device removal, as a camera unplug would.
    navigator.mediaDevices.dispatchEvent?.(new Event('devicechange'));
  });
  await expect(page.locator('.camera-status-bar')).toContainText('disconnected');
  await page.getByText('Retry', { exact: true }).click();
  await expect(page.locator('.accessible-status')).toHaveText('Camera ready.');
  await page.waitForTimeout(1600);
  await expect(page.locator('.go-to-editor-bar')).toHaveCount(0);
  expect(await page.evaluate(() => inputs.length)).toBe(3);
});

test('GIF export and animated-to-still burst replacement', async ({ page }) => {
  await start(page);
  await timerOff(page);
  await page.getByRole('radio').first().click();
  await direct(page, '.gif-mode-btn');
  await direct(page, primary);
  await expect(page.locator('.gif-export-btn')).toBeVisible({ timeout: 15000 });
  const gif = await download(page, 'GIF');
  expect(gif.pages).toBe(16);
  expect(gif.width).toBe(600);
  await direct(page, '.back-to-booth-btn');
  await page.locator('.start-button').click();
  await expect(page.locator('.accessible-status')).toHaveText('Camera ready.');
  await direct(page, '.gif-mode-btn');
  await direct(page, '.gif-mode-btn');
  page.once('dialog', d => d.accept());
  await direct(page, '.burst-button');
  await expect(page.locator(preview)).toHaveCount(1);
  await expect(page.locator('.gif-export-btn')).toHaveCount(0);
});

test('Studio invitation, modal keyboard return and local-only landing', async ({ page }) => {
  await page.goto('./?studio=ABC123');
  await expect(page.locator('.studio-code-input')).toHaveValue('ABC123');
  await expect(page.locator('.studio-modal-close')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.studio-modal')).toHaveCount(0);
  await expect(page).not.toHaveURL(/studio/);
  await page.getByRole('button', { name: 'Feedback' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => inputs.length)).toBe(0);
});

test('unavailable camera leaves import, editing and local draft controls usable', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => Object.defineProperty(navigator, 'mediaDevices', { value: undefined }));
  await page.locator('.start-button').click();
  await expect(page.locator('.camera-status-bar')).toContainText('unavailable');
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  await expect(page.locator('.go-to-editor-bar')).toBeVisible();
  page.once('dialog', d => d.accept());
  await page.locator('.draft-choice input').uncheck();
  await page.locator('.editor-bar-btn').click();
  await expect(page.locator(preview)).toHaveCount(1);
  await page.waitForTimeout(500);
  expect(await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const r = indexedDB.open('memorie-db');
      r.onsuccess = () => resolve(r.result);
    });
    const count = db.transaction('draft').objectStore('draft').count();
    db.close();
    return new Promise(resolve => { count.onsuccess = () => resolve(count.result); });
  })).toBe(0);
});

test('a disabled draft never reopens photos left in storage', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#booth-file-upload')).toBeEnabled();
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  await expect(page.locator('.go-to-editor-bar')).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const r = indexedDB.open('memorie-db');
      r.onsuccess = () => resolve(r.result);
    });
    const request = db.transaction('draft').objectStore('draft').get('v1');
    db.close();
    return new Promise(resolve => { request.onsuccess = () => resolve(request.result?.photoIds?.length); });
  })).toBe(1);
  await page.reload();
  await expect(page.locator('.go-to-editor-bar')).toBeVisible();
  await direct(page, '.editor-bar-btn');
  const restored = await pixel(page, preview, .5, .5);
  expect(restored.slice(0, 2)).toEqual([2500, 1750]);
  expect(restored[5]).toBeCloseTo(128, -1);
  await direct(page, '.back-to-booth-btn');
  await expect(page.locator('.go-to-editor-bar')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('memorie-draft-disabled', 'true'));
  await page.reload();
  await expect(page.locator('#booth-file-upload')).toBeEnabled();
  await expect(page.locator('.draft-choice input')).not.toBeChecked();
  await expect(page.locator('.go-to-editor-bar')).toHaveCount(0);
});

test('pointer can cancel a clear and then remove an imported roll', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#booth-file-upload')).toBeEnabled();
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  await expect(page.locator('.go-to-editor-bar')).toBeVisible();
  await direct(page, '.editor-bar-btn');
  await expect(page.locator(preview)).toHaveCount(1);
  await direct(page, '.back-to-booth-btn');
  const clear = page.getByRole('button', { name: 'Clear roll' });
  await expect(clear).toBeEnabled();
  // Keep the target clear of the sticky editor bar as it enters the viewport.
  await clear.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await expect(page.locator('.go-to-editor-bar')).toHaveCSS('opacity', '1');
  for (const accept of [false, true]) {
    const confirm = page.waitForEvent('dialog', { timeout: 10000 }).then(async dialog => {
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    });
    await Promise.all([confirm, clear.click()]);
    await expect(page.locator('.go-to-editor-bar')).toHaveCount(accept ? 0 : 1);
  }
});

test('local Studio model failure, split recovery and full group framing', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Separate room and MediaPipe harnesses target Chromium.');
  // PeerJS signaling stays within this single-host page. Block model download.
  await page.addInitScript(() => {
    window.WebSocket = class LocalSignal {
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
  await start(page);
  await direct(page, '.hero-actions button.supporting-action');
  await direct(page, '.studio-action-create');
  await expect(page.locator('.studio-enter-btn')).toBeVisible();
  await direct(page, '.studio-enter-btn');
  await expect(page.locator('.studio-seg-status')).toContainText('Cutouts unavailable', { timeout: 36000 });
  await page.getByText(/Shared set .* Switch/).click();
  await expect(page.locator('.studio-seg-status')).toHaveCount(0);
  for (const [name, target] of [['Timer', 'off'], ['Shots', '1']]) {
    const button = page.locator('.studio-controls button').filter({ hasText: name });
    for (let i = 0; i < 5 && !(await button.textContent()).endsWith(target); i++) await button.evaluate(el => el.click());
  }
  await expect.poll(() => page.locator('.studio-room video').first().evaluate(v => v.readyState)).toBeGreaterThanOrEqual(2);
  await direct(page, '.studio-shutter-btn');
  await expect(page.locator(preview)).toHaveCount(1);
  expect((await pixel(page, preview, .5, .5)).slice(0, 2)).toEqual([1920, 1080]);
  await expect(page.locator(preview)).toHaveCSS('object-fit', 'contain');
  expect(await page.evaluate(() => tracks.every(t => t.readyState === 'ended'))).toBe(true);
});

test('responsive booth controls in portrait and landscape', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.import-btn')).toBeEnabled();
  for (const width of [320,360,375,390,412,430,768,1024,1280,1440,1920,2560]) {
    for (const height of [Math.round(width * 1.65), Math.round(width * .62)]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const overflow = await page.evaluate(() => {
        const selectors = '.start-button, .shutter-large, .mode-stack button, .camera-options button, .import-btn, .camera-stage';
        return [...document.querySelectorAll(selectors)].filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.width < 32 || rect.left < -1 || rect.right > innerWidth + 1;
        }).map(node => node.className);
      });
      expect(overflow, width + '×' + height).toEqual([]);
    }
  }
});
