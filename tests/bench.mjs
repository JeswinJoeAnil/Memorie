// Production-build comparison. No real cameras, user profiles or Internet services.
import { chromium } from '@playwright/test';
import { syntheticCamera } from './synthetic.mjs';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';

const [dir = 'dist', output = 'benchmark.json', runs = '5', rate = '1'] = process.argv.slice(2);
const port = 8799;
const server = await preview({
  base: '/Memorie/', build: { outDir: resolve(dir) },
  preview: { port, strictPort: true, host: '127.0.0.1', headers: { 'Cache-Control': 'max-age=300' } },
});
const browser = await chromium.launch({
  channel: process.env.CHANNEL || 'chrome',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--no-proxy-server'],
});
const data = { version: browser.version(), cpu: cpus()[0].model, os: [platform(), release()], rate, samples: [] };
const url = 'http://127.0.0.1:' + port + '/Memorie/';
const stats = async cdp => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
const heap = async cdp => {
  await cdp.send('Runtime.discardConsoleEntries');
  await cdp.send('HeapProfiler.collectGarbage');
  return (await cdp.send('Runtime.getHeapUsage')).usedSize;
};

function observe() {
  const timings = window.timings = { cls: 0, blocking: 0, longTasks: 0, lcp: null };
  for (const type of ['largest-contentful-paint', 'layout-shift', 'longtask']) {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (type === 'largest-contentful-paint') timings.lcp = e.startTime;
        if (type === 'layout-shift' && !e.hadRecentInput) timings.cls += e.value;
        if (type === 'longtask') {
          timings.blocking += Math.max(0, e.duration - 50);
          timings.longTasks++;
        }
      }
    }).observe({ type, buffered: true });
  }
  const watch = new MutationObserver(() => {
    if (!document.querySelector('.start-button')) return;
    timings.startControl = performance.now();
    watch.disconnect();
  });
  watch.observe(document, { subtree: true, childList: true });
  const acquire = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async constraints => {
    const start = performance.now();
    const stream = await acquire(constraints);
    window.track = stream.getVideoTracks()[0];
    timings.acquire = performance.now() - start;
    return stream;
  };
}

async function load(page, cdp, warm) {
  if (warm) await page.reload({ waitUntil: 'domcontentloaded' });
  else await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.start-button');
  await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1800);
  const result = await page.evaluate(() => {
    const entries = [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .filter(e => e.name.startsWith(location.origin + '/'));
    const sum = (key, re) => entries.filter(e => re.test(e.name)).reduce((n, e) => n + e[key], 0);
    return { ...timings, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
      requests: entries.length, network: entries.filter(e => e.transferSize > 0).length,
      transfer: sum('transferSize', /./), js: sum('decodedBodySize', /\.js$/), css: sum('decodedBodySize', /\.css$/),
      images: sum('decodedBodySize', /\.(png|webp|jpg)$/), dom: document.querySelectorAll('*').length };
  });
  const after = await stats(cdp);
  result.scriptMs = after.ScriptDuration * 1000;
  result.heap = await heap(cdp);
  return result;
}

async function workflow(page, cdp) {
  const sample = await page.evaluate(async () => {
    const q = s => document.querySelector(s);
    const start = performance.now();
    const v = q('.live-video');
    const frames = [];
    const ready = new Promise(resolve => {
      function record(now, meta) {
        frames.push([now - start, meta.presentedFrames]);
        if (frames.length >= 25) resolve();
        else v.requestVideoFrameCallback(record);
      }
      v.requestVideoFrameCallback(record);
    });
    q('.start-button').click();
    await Promise.race([ready, new Promise((_, fail) => setTimeout(() => fail(Error('Camera timeout')), 15000))]);
    const intervals = frames.slice(1).map(([t], i) => t - frames[i][0]).sort((a,b) => a-b);
    const { videoWidth, videoHeight } = v;
    return { acquire: timings.acquire, firstFrame: frames[0][0], videoWidth, videoHeight,
      fps: 24000 / (frames[24][0] - frames[0][0]), frameMedian: intervals[12], frame95: intervals[22],
      dropped: v.getVideoPlaybackQuality().droppedVideoFrames,
      missedCallbacks: frames[24][1] - frames[0][1] - 24 };
  });
  const timer = page.locator('.camera-options button').filter({ hasText: 'Timer' });
  for (let n = 0; n < 5 && !/off/i.test(await timer.innerText()); n++) await timer.evaluate(el => el.click());
  await page.waitForFunction(() => /off/i.test([...document.querySelectorAll('.camera-options button')].find(e => /timer/i.test(e.textContent)).textContent));
  const action = (sel, target) => page.evaluate(async ([sel, target]) => {
    const start = performance.now();
    document.querySelector(sel).click();
    while (!document.querySelector(target)) {
      if (performance.now() - start > 15000) throw Error('Timeout ' + target);
      await new Promise(requestAnimationFrame);
    }
    await new Promise(requestAnimationFrame);
    return performance.now() - start;
  }, [sel, target]);
  sample.shot = await action('.shutter-large:not(.burst-button)', '.go-to-editor-bar');
  sample.editor = await action('.editor-bar-btn', '.photo-result');
  sample.liveInEditor = await page.evaluate(() => Number(track.readyState === 'live'));
  await page.locator('.gallery-filters button', { hasText: "Classic" }).click();
  sample.switch = await action('[data-template="scrap"]', '.photo-result.frame-scrap');
  await action('[data-template="korean"]', '.photo-result.frame-korean');
  await page.waitForTimeout(350);
  sample.export = await action('.export-grid button', '.mobile-result-overlay img');
  const img = page.locator('.mobile-result-overlay img');
  [sample.width, sample.height] = await img.evaluate(async i => { await i.decode(); return [i.naturalWidth,i.naturalHeight]; });
  sample.afterExport = (await stats(cdp)).JSHeapUsedSize;
  await page.locator('.close-result').evaluate(el => el.click());
  await action('.back-to-booth-btn', '.start-button');
  page.once('dialog', d => d.accept());
  await page.getByText('Clear roll', { exact: true }).evaluate(el => el.click());
  await page.waitForTimeout(1100);
  sample.afterClear = await heap(cdp);
  return sample;
}

try {
  for (let i = 0; i < Number(runs); i++) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    page.on('pageerror', e => console.error(e.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rate) });
    await page.addInitScript(syntheticCamera);
    await page.addInitScript(observe);
    const cold = await load(page, cdp, false);
    const warm = await load(page, cdp, true);
    const flow = await workflow(page, cdp);
    data.samples.push({ cold, warm, flow });
    writeFileSync(output, JSON.stringify(data, null, 2) + '\n');
    console.log(i+1, { cold, warm, flow });
    await page.context().close();
  }
} finally {
  await browser.close();
  await server.close();
}

