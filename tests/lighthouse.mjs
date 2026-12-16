// Run a copy from a separate directory with Lighthouse installed. The current
// working directory must be the application root so both builds use Vite.
import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';

const { preview } = await import(pathToFileURL(resolve('node_modules/vite/dist/node/index.js')));
const [dir = 'dist', out = 'audit.json'] = process.argv.slice(2);
const server = await preview({
  base: '/Memorie/', build: { outDir: resolve(dir) },
  preview: { host: '127.0.0.1', port: 8859, strictPort: true },
});
let chrome;
try {
  chrome = await launch({
    chromePath: process.env.CHROME_PATH,
    chromeFlags: ['--headless', '--no-first-run', '--no-default-browser-check'],
  });
  const { lhr } = await lighthouse('http://127.0.0.1:8859/Memorie/', {
    port: chrome.port, logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices'],
  });
  if (lhr.runtimeError) throw Error(lhr.runtimeError.message);
  const summary = {
    version: lhr.lighthouseVersion, userAgent: lhr.environment.hostUserAgent, warnings: lhr.runWarnings,
    categories: Object.fromEntries(Object.entries(lhr.categories).map(([id, audit]) => [id, audit.score])),
    audits: {},
  };
  for (const [id, audit] of Object.entries(lhr.audits)) {
    if (audit.numericValue != null || (audit.score != null && audit.score < 1)) {
      summary.audits[id] = [audit.score, audit.numericValue, audit.displayValue,
        audit.details?.items?.map(item => item.node?.selector).filter(Boolean).slice(0, 8)];
    }
  }
  writeFileSync(out, JSON.stringify(summary, null, 2));
  console.log(summary.categories);
} finally {
  await chrome?.kill();
  await server.close();
}
