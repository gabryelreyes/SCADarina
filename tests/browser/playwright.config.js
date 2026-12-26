import { defineConfig, devices } from '@playwright/test';

// The app under test is started by tests/run.sh.
export default defineConfig({
  testDir: '.',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: process.env.SCADARINA_URL || 'http://127.0.0.1:5344',
    actionTimeout: 15_000, // a missing element fails the check quickly instead of waiting out the test timeout
    trace: 'retain-on-failure'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
