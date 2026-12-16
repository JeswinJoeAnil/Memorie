/**
 * Timed work uses generated camera frames and the shipping segmentation
 * model. An untimed mask check uses the bundled Soft Flash sample. Timings cover JS calls, not GPU completion or the network.
 * Run from project root using node src/studio/performance/studioBench.mjs
 */
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-studio-bench',
  server: { host: '127.0.0.1', port: 0, hmr: false },
  optimizeDeps: { noDiscovery: true, include: ['@mediapipe/tasks-vision'] },
  plugins: [{
    name: 'bench',
    configureServer(vite) {
      vite.middlewares.use('/bench', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!DOCTYPE html><link rel="icon" href="data:,"><body></body>');
      });
    },
  }],
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome' });
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') console.error(msg.text());
  });
  await page.goto(server.resolvedUrls.local[0] + 'bench?studio-tier=balanced');
  const results = await page.evaluate(async ({ cpuOnly, portrait }) => {
    const { StudioCompositor } = await import('/src/studio/compositor/StudioCompositor.js');
    const { segmentationManager: manager } = await import('/src/studio/segmentation/segmentationManager.js');
    const canvas = document.createElement('canvas');
    const engine = new StudioCompositor(canvas);
    engine.setCompositeSize(960, 540);
    const src = document.createElement('canvas');
    src.width = 1280;
    src.height = 720;
    const ctx = src.getContext('2d');
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = src.captureStream(30);
    const draw = () => {
      ctx.fillStyle = '#fdc';
      ctx.fillRect(0, 0, 1280, 720);
      ctx.fillStyle = '#112';
      ctx.fillRect(640, 0, 640, 720);
      ctx.fillStyle = '#26f';
      ctx.fillRect(395, 460, 490, 260);
      ctx.fillStyle = '#f90';
      ctx.beginPath();
      ctx.ellipse(640, 290, 165, 203, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#211';
      ctx.fillRect(540, 240, 42, 34);
      ctx.fillRect(698, 240, 42, 34);
      ctx.fillRect(600, 380, 80, 22);
    };
    const ticker = setInterval(draw, 33);
    draw();
    await video.play();
    const background = { gradient: ['#f00', '#f00'] };
    const sceneParticipants = [0, 1, 2, 3].map(i => ({ peerId: String(i), video, mirror: i % 2 === 0 }));
    const args = { background, sceneParticipants, targetWidth: 1600, targetHeight: 900, split: true };
    const stats = (times) => {
      times.sort((a, b) => a - b);
      const p = q => Number(times[Math.ceil(times.length * q) - 1].toFixed(2));
      return { n: times.length, p50: p(0.5), p95: p(0.95), p99: p(0.99) };
    };
    const sync = [], total = [];
    for (let i = 0; i < 10; i++) {
      const start = performance.now();
      const url = engine.captureHD(args);
      sync.push(performance.now() - start);
      const image = await url;
      total.push(performance.now() - start);
      const decoded = await createImageBitmap(image instanceof Blob ? image : await (await fetch(image)).blob());
      if (decoded.width !== 1600 || decoded.height !== 900) throw Error('Output dimensions changed');
      decoded.close();
    }
    const result = { browser: navigator.userAgent, splitBlockingMs: stats(sync), splitTotalMs: stats(total) };
    const loading = performance.now();
    const ready = await Promise.race([manager.init(cpuOnly), new Promise(r => setTimeout(() => r(false), 30000))]);
    if (ready) {
      result.initMs = performance.now() - loading;
      const ai = [], rendering = [];
      manager.setTier('balanced');
      const native = manager._segmentMediapipe.bind(manager);
      manager._segmentMediapipe = (...inputs) => {
        const t = performance.now();
        const out = native(...inputs);
        if (out) out.then(() => ai.push(performance.now() - t), () => {});
        else ai.push(performance.now() - t);
        return out;
      };
      for (let i = 0; i < 120; i++) {
        await new Promise(r => setTimeout(r, 33));
        const start = performance.now();
        engine.renderFrame({ ...args, split: false });
        rendering.push(performance.now() - start);
      }
      await manager.pendingPreview;
      result.firstInferenceMs = ai[0];
      if (ai.length) result.segmentationIncludingMaskMs = stats(ai);
      result.compositeIncludingAiMs = stats(rendering);
      result.status = manager.getStats();
      result.cutoutStatus = manager.getStatus("0");
      result.worstSegmentationMs = ai.at(-1);
      if (portrait) {
        const img = new Image();
        img.src = '/assets/filters/soft%20flash.jpg';
        await img.decode();
        const source = document.createElement('canvas');
        source.width = img.naturalWidth;
        source.height = img.naturalHeight;
        source.getContext('2d').drawImage(img, 0, 0);
        const { cutout, bounds } = await manager.processHighQuality('portrait', source);
        const alpha = (x, y) => cutout.getContext('2d').getImageData(
          Math.floor((x - bounds.normX) / bounds.normWidth * cutout.width),
          Math.floor((y - bounds.normY) / bounds.normHeight * cutout.height), 1, 1).data[3];
        result.portrait = { face: alpha(.51, .39), shirt: alpha(.54, .62),
          corner: alpha(.05, .03), width: cutout.width, height: cutout.height };
        cutout.width = source.width = 0;
        if (result.portrait.face < 180 || result.portrait.shirt < 180 || result.portrait.corner > 50) {
          throw Error('Unexpected still alpha: ' + JSON.stringify(result.portrait));
        }
      }
    } else result.aiError = true;
    clearInterval(ticker);
    video.srcObject.getTracks().forEach(t => t.stop());
    manager.destroy();
    engine.destroy?.();
    return result;
  }, { cpuOnly: process.env.STUDIO_CPU === '1', portrait: Boolean(process.env.PORTRAIT) });
  console.log(JSON.stringify(results, null, 2));
  if (results.aiError || !results.segmentationIncludingMaskMs) process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}
