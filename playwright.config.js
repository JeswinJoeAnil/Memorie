import { defineConfig } from '@playwright/test';

const port = Number(process.env.TEST_PORT || 8898);
const base = process.env.PAGES_BASE || '/Memorie/';
const baseURL = 'http://127.0.0.1:' + port + base;
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.js',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: { baseURL, reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } },
  projects: [
    { name: 'chrome', use: { browserName: 'chromium', channel: 'chrome' } },
    { name: 'edge', use: { browserName: 'chromium', channel: 'msedge' } },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: 'node server.mjs', env: { PORT: String(port) }, url: baseURL,
    reuseExistingServer: false,
  },
});
