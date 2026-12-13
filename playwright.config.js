import { defineConfig } from '@playwright/test';

const publish = process.env.SPHERE_REPORT_TO_LANGFUSE === '1';
const baseURL = 'http://127.0.0.1:' + (process.env.SPHERE_TEST_PORT || 4315);

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  reporter: publish ? [['list'], ['./e2e/langfuse-reporter.js']] : 'list',
  use: {
    baseURL,
    channel: process.env.SPHERE_BROWSER_CHANNEL || undefined,
    viewport: { width: 1320, height: 850 },
    reducedMotion: 'reduce',
  },
  webServer: {
    command: 'npm run build && node e2e/fixture.js',
    url: baseURL + '/api/snapshot',
    timeout: 15_000,
  },
});
