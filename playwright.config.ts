/**
 * @fileoverview Playwright E2E configuration running opaque-box browser tests
 * against a compiled production Next.js server across mobile and desktop
 * viewports.
 */

import { defineConfig } from '@playwright/test';

const SERVER_PORT = 3100;
const BASE_URL = `http://127.0.0.1:${SERVER_PORT}`;
const IS_CI = process.env.CI === 'true' || process.env.CI === '1';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: IS_CI,
  retries: IS_CI ? 1 : 0,
  workers: IS_CI ? 2 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'mobile',
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'desktop',
      use: {
        browserName: 'chromium',
        viewport: { width: 1280, height: 800 },
      },
    },
  ],
  webServer: {
    command: `sh -c "(test -f .next/BUILD_ID || npm run build) && exec npx next start -p ${SERVER_PORT} -H 127.0.0.1"`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: !IS_CI,
    timeout: 120_000,
  },
});
