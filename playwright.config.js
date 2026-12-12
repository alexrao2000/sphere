import { defineConfig } from '@playwright/test';

const publish = process.env.SPHERE_REPORT_TO_LANGFUSE === '1';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  reporter: publish ? [['list'], ['./e2e/langfuse-reporter.js']] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4315',
    viewport: { width: 1320, height: 850 },
    reducedMotion: 'reduce',
  },
  webServer: {
    command: 'node e2e/fixture.js',
    url: 'http://127.0.0.1:4315/api/snapshot',
    timeout: 15_000,
  },
});
