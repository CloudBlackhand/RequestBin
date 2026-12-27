import { defineConfig } from '@playwright/test';

const API_PORT = 3101;
const WEB_PORT = 3100;
const API_URL = `http://127.0.0.1:${API_PORT}`;
const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: WEB_URL,
    channel: process.env.PW_CHANNEL || undefined,
    trace: 'retain-on-failure',
    permissions: ['clipboard-read', 'clipboard-write'],
  },
  metadata: { apiUrl: API_URL },
  webServer: [
    {
      command: 'pnpm exec tsx src/server.ts',
      cwd: '../api',
      url: `${API_URL}/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        PORT: String(API_PORT),
        HOST: '127.0.0.1',
        API_BASE_URL: API_URL,
        PUBLIC_BASE_URL: WEB_URL,
        CLEANUP_INTERVAL_SECONDS: '3600',
        // The team features run next to the anonymous flow; the anonymous spec keeps working.
        AUTH_MODE: 'optional',
        RATE_LIMIT_ENABLED: 'false',
      },
    },
    {
      command: `pnpm exec next ${process.env.E2E_PROD ? 'start' : 'dev'} -p ${WEB_PORT}`,
      url: WEB_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { NEXT_PUBLIC_API_BASE_URL: API_URL },
    },
  ],
});
