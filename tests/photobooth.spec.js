import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { syntheticCamera } from './synthetic.mjs';

const errors = new WeakMap();
async function preparePage(page) {
  errors.set(page, []);
  page.on('pageerror', err => errors.get(page).push(err.message));
  await page.route(/^https?:\/\//, route => new URL(route.request().url()).hostname === '127.0.0.1'
    ? route.continue() : route.abort());
  await page.addInitScript(syntheticCamera);
}
test.beforeEach(async ({ page }) => preparePage(page));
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
  await expect(page.locator('.return-to-studio-btn')).toHaveCount(0);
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

// Keep PeerJS signaling in this browser context. Data and video transport
// use real RTCPeerConnections between the pages with generated camera inputs.
async function localStudio(page) {
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = (url, ...args) => String(url).includes('peerjs.com')
      ? Promise.resolve(new Response(crypto.randomUUID())) : fetch(url, ...args);
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config) { super({ ...config, iceServers: [] }); }
    };
    window.WebSocket = class LocalSignal {
      constructor(url) {
        this.id = new URL(url).searchParams.get('id');
        this.channel = new BroadcastChannel('local-studio');
        this.channel.onmessage = ({ data }) => {
          if (data.dst === this.id) this.onmessage?.({ data: JSON.stringify(data) });
        };
        setTimeout(() => {
          this.readyState = 1;
          this.onopen?.();
          this.onmessage?.({ data: JSON.stringify({ type: 'OPEN' }) });
        }, 20);
      }
      send(data) {
        const packet = JSON.parse(data);
        if (packet.dst) this.channel.postMessage({ ...packet, src: this.id });
      }
      close() {
        this.readyState = 3;
        this.channel.close();
      }
    };
  });
}

async function setSingleShot(page) {
  for (const [name, target] of [['Timer', 'off'], ['Shots', '1']]) {
    const button = page.locator('.studio-controls button').filter({ hasText: name });
    for (let i = 0; i < 5 && !(await button.textContent()).endsWith(target); i++) await button.evaluate(el => el.click());
  }
}

test('local Studio model failure, split recovery and full group framing', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Separate room and MediaPipe harnesses target Chromium.');
  await localStudio(page);
  await start(page);
  await direct(page, '.hero-actions button.supporting-action');
  await direct(page, '.studio-action-create');
  await expect(page.locator('.studio-enter-btn')).toBeVisible();
  await direct(page, '.studio-enter-btn');
  await expect(page.locator('.studio-seg-status')).toContainText('Cutouts unavailable', { timeout: 36000 });
  await page.getByText(/Shared set .* Switch/).click();
  await expect(page.locator('.studio-seg-status')).toHaveCount(0);
  await setSingleShot(page);
  const track = await page.locator('.studio-room video').evaluateHandle(v => v.srcObject.getVideoTracks()[0]);
  await expect.poll(() => page.locator('.studio-room video').first().evaluate(v => v.readyState)).toBeGreaterThanOrEqual(2);
  await direct(page, '.studio-shutter-btn');
  await expect(page.locator(preview)).toHaveCount(1);
  expect((await pixel(page, preview, .5, .5)).slice(0, 2)).toEqual([1920, 1080]);
  await expect(page.locator(preview)).toHaveCSS('object-fit', 'cover');
  expect(await page.evaluate(() => tracks.every(t => t.readyState === 'ended'))).toBe(true);
  expect(await track.evaluate(t => [t.enabled, t.readyState])).toEqual([false, 'live']);
  await page.setViewportSize({ width: 320, height: 640 });
  const returnButton = page.getByRole('button', { name: 'Return to Studio' });
  await expect(returnButton).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.retake-btn')).toBeInViewport({ ratio: 1 });
  await page.locator('.back-to-booth-btn').click();
  await page.locator('.hero-actions').getByText('Return to Studio').click();
  await expect(page.locator('.studio-room')).toBeVisible();
  expect(await track.evaluate(t => t.enabled)).toBe(true);
  await page.locator('.studio-room-back').click();
  await expect(returnButton).toHaveCount(0);
  expect(await track.evaluate(t => t.readyState)).toBe('ended');
});

async function joinStudioPair(host) {
  const guest = await host.context().newPage();
  await preparePage(guest);
  const group = [host, guest];
  for (const page of group) await localStudio(page);
  await host.goto('./');
  await direct(host, '.hero-actions button.supporting-action');
  await host.locator('.studio-action-create').click();
  await host.locator('.studio-enter-btn').click();
  await host.getByText(/Shared set .* Switch/).click();
  await setSingleShot(host);
  const code = await host.locator('.studio-room-code-badge').first().innerText();
  await guest.goto('./?studio=' + code);
  await guest.locator('.studio-join-btn').click();
  await expect(guest.locator('.studio-room')).toBeVisible();
  return { guest, code };
}

async function waitForCameras(page, count) {
  await expect(page.locator('.studio-room-participant-count')).toHaveText(String(count));
  await expect.poll(() => page.locator('.studio-room video').evaluateAll(videos =>
    videos.filter(v => !v.paused && v.readyState >= 2).length)).toBe(count);
}

test('Studio keeps the same host and guest through two takes until the host ends it', async ({ page: host, browserName }) => {
  test.skip(browserName !== 'chromium', 'Local WebRTC harness targets Chromium.');
  test.setTimeout(90000);
  const { guest, code } = await joinStudioPair(host);
  const group = [host, guest];
  const shutter = host.locator('.studio-shutter-btn');
  const lastPhoto = new Map();
  for (let take = 1; take <= 2; take++) {
    for (const page of group) {
      await expect(page.locator('.studio-room-code-badge').first()).toHaveText(code);
      await waitForCameras(page, 2);
      expect(await page.evaluate(() => inputs.length)).toBe(1);
    }
    await expect(shutter).toBeEnabled();
    await shutter.click();
    for (const page of group) {
      await expect(page.locator('.studio-room')).toHaveCount(0);
      await expect(page.locator('.studio-session-strip')).toContainText(code);
      await expect(page.locator(preview)).toHaveCount(1);
      const src = await page.locator(preview).getAttribute('src');
      expect(src).not.toBe(lastPhoto.get(page));
      lastPhoto.set(page, src);
      // The mirrored red halves of both feeds must be visible, including
      // the remote camera that sent black frames while its owner edited.
      for (const x of [.38, .88]) {
        const [, , red, green] = await pixel(page, preview, x, .5);
        expect(red - green).toBeGreaterThan(100);
      }
      expect(await page.evaluate(() => [tracks[0].enabled, tracks[0].readyState])).toEqual([false, 'live']);
    }
    if (take === 1) {
      await host.getByRole('button', { name: 'Return to Studio' }).click();
      await expect(shutter).toBeDisabled();
      await expect(host.locator('.studio-ready-count')).toContainText('Waiting for Guest');
      await guest.getByRole('button', { name: 'Return to Studio' }).click();
    }
  }
  await host.getByRole('button', { name: 'End Studio for everyone' }).click();
  await expect(guest.locator('.studio-session-strip')).toContainText('session has ended', { timeout: 15000 });
  for (const page of group) {
    await expect(page.getByRole('button', { name: 'Return to Studio' })).toHaveCount(0);
    await expect(page.locator(preview)).toHaveAttribute('src', lastPhoto.get(page));
    expect(await page.evaluate(() => tracks[0].readyState)).toBe('ended');
    expect(errors.get(page)).toEqual([]);
  }
});

test('Studio guest can leave the editor independently while the host keeps the room', async ({ page: host, browserName }) => {
  test.skip(browserName !== 'chromium', 'Local WebRTC harness targets Chromium.');
  const { guest, code } = await joinStudioPair(host);
  await Promise.all([host, guest].map(page => waitForCameras(page, 2)));
  await host.locator('.studio-shutter-btn').click();
  await guest.locator('.studio-session-strip').getByRole('button', { name: 'Leave Studio' }).click();
  await expect(guest.locator('.return-to-studio-btn')).toHaveCount(0);
  await expect(guest.locator(preview)).toHaveCount(1);
  expect(await guest.evaluate(() => tracks[0].readyState)).toBe('ended');
  await host.getByRole('button', { name: 'Return to Studio' }).click();
  await expect(host.locator('.studio-room-code-badge').first()).toHaveText(code);
  await waitForCameras(host, 1);
  await expect(host.locator('.studio-shutter-btn')).toBeEnabled();
  await host.locator('.studio-room-back').click();
  await expect(host.locator('.return-to-studio-btn')).toHaveCount(0);
  expect(errors.get(guest)).toEqual([]);
});

test('responsive booth controls in portrait and landscape', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.import-btn')).toBeEnabled();
  for (const width of [320,360,375,390,412,430,768,1024,1280,1440,1920,2560]) {
    for (const height of [Math.round(width * 1.65), Math.round(width * .62)]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const overflow = await page.evaluate(() => {
        const booth = document.querySelector('#booth').getBoundingClientRect();
        const gallery = document.querySelector('#templates').getBoundingClientRect();
        if (Math.abs(booth.left - gallery.left) > 1 || Math.abs(booth.right - gallery.right) > 1) {
          return ['Gallery edges do not align with the booth'];
        }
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

test('gallery previews compatible frames and Surprise me preserves handmade edits', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('radio').nth(1).click();
  const photo = await fixture();
  await page.locator('#booth-file-upload').setInputFiles([photo, photo]);
  const gallery = page.locator('.editor-page #templates');
  const selected = gallery.locator('.template-card[aria-pressed=true]');
  await expect(gallery.locator('.template-card')).toHaveCount(6);
  await expect(gallery.locator('.template-card').first()).toHaveText('Cherry Vinyl');
  await gallery.getByRole('button', { name: 'Use Cherry Vinyl template' }).click();
  await expect(page.locator(preview)).toHaveCount(2);
  await expect(gallery.locator('.gallery-side .gallery-print')).toHaveAttribute('data-ready', 'true');
  await gallery.getByText('All', { exact: true }).click();
  await expect(gallery.locator('.template-card-custom')).toHaveCount(7);
  for (const card of await gallery.locator('.template-card-custom').all()) {
    await expect(card.locator('.custom-template-slot img')).toHaveCount(2);
  }
  await gallery.getByText('Retro', { exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await gallery.scrollIntoViewIfNeeded();
  await expect(gallery.locator('.gallery-next')).toBeInViewport();
  await gallery.locator('.gallery-next').click();
  await expect(page.locator('.photo-result')).toBeInViewport();
  await direct(page, '#strip-tab-stickers');
  await direct(page, '.image-sticker-chip');
  const sticker = page.locator('.drag-sticker');
  await expect(sticker).toHaveCount(1);
  await sticker.press('ArrowDown');
  const placement = await sticker.evaluate(el => [el.style.left, el.style.top, el.querySelector('img').src]);
  await page.locator('.gallery-tools a').click();
  await gallery.locator('.gallery-surprise').click();
  await expect(selected).not.toHaveText('Cherry Vinyl');
  await gallery.getByRole('button', { name: 'Undo surprise' }).click();
  await expect(selected).toHaveText('Cherry Vinyl');
  for (const control of ['.gallery-surprise', '.gallery-tools .gallery-surprise', '.strip-shuffle-wand']) {
    const previous = await selected.textContent();
    await direct(page, control);
    await expect(selected).not.toHaveText(previous);
    await expect(sticker).toHaveCount(1);
    expect(await sticker.evaluate(el => [el.style.left, el.style.top, el.querySelector('img').src])).toEqual(placement);
    await expect(page.locator(preview)).toHaveCount(2);
  }
});

test('Live Effects stays compact and retains selections across collapse and editing', async ({ page }) => {
  await page.goto('./');
  const card = page.locator('.camera-editor-card');
  await expect(card).toBeVisible();
  const camera = page.locator('.capture-card');
  for (const width of [1241, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await camera.scrollIntoViewIfNeeded();
    await expect(camera).toHaveCSS('opacity', '1');
    await expect(card.locator('.filter-grid img')).toHaveCount(9);
    const booth = await camera.boundingBox();
    const effects = await card.boundingBox();
    await expect.poll(async () => (await camera.boundingBox()).y).toBeCloseTo(effects.y, 0);
    expect(effects.height).toBeCloseTo(booth.height, 0);
    expect((await card.locator('.filter-grid button').first().boundingBox()).height).toBeGreaterThan(150);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const toggle = card.getByRole('button', { name: 'Live Effects' });
  const filter = card.getByRole('button', { name: 'Gold 200' });
  await expect(card.locator('.filter-grid button')).toHaveCount(9);
  expect((await card.boundingBox()).height).toBeLessThan(300);
  await filter.click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(card.locator('.effects-current')).toHaveText('Gold 200');
  await expect.poll(async () => (await card.boundingBox()).height).toBeLessThan(75);
  await toggle.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await card.getByText('Adjust').click();
  await card.getByLabel('Grain').fill('64');
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  await direct(page, '.editor-bar-btn');
  await expect(page.locator('.editor-page .camera-editor-card')).toBeVisible();
  await expect(card.getByLabel('Grain')).toHaveValue('64');
  await card.getByText('Filters').click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  for (const width of [320, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect((await card.boundingBox()).height).toBeLessThan(300);
    expect(await card.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test('custom stickers lead the picker and styled captions survive export and reload', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('radio').first().click();
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  await direct(page, '#strip-tab-stickers');
  const categories = page.locator('.sticker-category h3');
  await expect(categories.first()).toHaveText('Custom');
  await expect(categories).toHaveText(['Custom', 'Y2K Pop', 'Cute Cutouts', 'Aesthetic Mix', 'Retro Booth']);
  await expect(page.locator('.sticker-chip img[src*="premium_"]')).toHaveCount(0);
  await direct(page, '#strip-tab-text');
  await direct(page, '.add-text-btn');
  await page.getByLabel('Caption', { exact: true }).fill('Best day');
  const caption = page.locator('.photo-result .caption-art');
  const controls = page.locator('.caption-controls');
  for (const name of ['Neon', 'Tape', 'Echo', 'Stamp', 'Pop', 'Arcade']) {
    await controls.getByRole('button', { name, exact: true }).click();
    await expect(caption).toHaveAttribute('data-design', name);
  }
  await controls.getByRole('button', { name: 'Orbitron' }).click();
  await expect(caption).toHaveCSS('font-family', 'Orbitron');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('700 30px Orbitron'))).toBe(true);
  expect((await download(page, 'PNG')).format).toBe('png');
  await page.reload();
  await expect(caption).toHaveText('Best day');
  await expect(caption).toHaveAttribute('data-design', 'Arcade');
  await expect(caption).toHaveCSS('font-family', 'Orbitron');
});

test('mobile selection tools stay outside the print for captions and stickers', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto('./');
  await page.getByRole('radio').first().click();
  await page.locator('#booth-file-upload').setInputFiles(await fixture());
  const bar = page.locator('.selection-bar');
  for (const [type, selector] of [['text', '.add-text-btn'], ['sticker', '.image-sticker-chip']]) {
    await direct(page, '#strip-tab-' + (type === 'text' ? 'text' : 'stickers'));
    await direct(page, selector);
    if (type === 'text') {
      await expect(page.locator('.drag-sticker')).toHaveCount(0);
      await page.getByLabel('Caption', { exact: true }).fill('Hello');
    }
    const item = page.locator('.drag-sticker');
    await expect(item.locator('.selection-corner')).toHaveCount(4);
    await expect(item.locator('.selection-frame')).toHaveCSS('border-top-style', 'dashed');
    await expect(item).toHaveCSS('outline-style', 'none');
    await expect(item.locator('button')).toHaveCount(0);
    await expect(bar.locator('button')).toHaveCount(6);
    await bar.scrollIntoViewIfNeeded();
    const print = await page.locator('.photo-result').boundingBox();
    for (const button of await bar.locator('button').all()) {
      const rect = await button.boundingBox();
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.y).toBeGreaterThanOrEqual(print.y + print.height);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(320);
    }
    await item.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const handle = item.locator('.selection-rotate');
    const center = await item.boundingBox();
    const rotation = await handle.boundingBox();
    expect(rotation.width).toBeCloseTo(44, 0);
    const cx = center.x + center.width / 2;
    const cy = center.y + center.height / 2;
    const top = rotation.y + rotation.height / 2;
    await page.mouse.move(cx, top);
    await page.mouse.down();
    await page.mouse.move(cx + cy - top, cy, { steps: 5 });
    await expect.poll(() => item.evaluate(el => el.style.transform)).toContain('90deg');
    await page.mouse.move(cx, top, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => item.evaluate(el => el.style.transform)).not.toContain('90deg');
    for (const corner of await item.locator('.selection-corner').all()) {
      const before = await item.boundingBox();
      const rect = await corner.boundingBox();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + (x < before.x + before.width / 2 ? -5 : 5), y + (y < before.y + before.height / 2 ? -5 : 5));
      await page.mouse.up();
      await expect.poll(async () => (await item.boundingBox()).width).toBeGreaterThan(before.width);
    }
    await bar.getByLabel('Make larger').click();
    await bar.getByLabel('Rotate right').click();
    await expect.poll(() => item.evaluate(el => el.style.transform)).toContain('15deg');
    await bar.getByLabel('Done').click();
    await expect(bar).toHaveCount(0);
    await expect(item.locator('.selection-frame')).toHaveCount(0);
    await item.focus();
    await bar.getByLabel('Delete ' + type).click();
    await expect(item).toHaveCount(0);
  }
});
