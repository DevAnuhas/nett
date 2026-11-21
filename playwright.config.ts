import { defineConfig, devices } from '@playwright/test';

/**
 * Acceptance journeys (docs/ARCHITECTURE.md §11). Run against a local stack or the deployed app:
 *   E2E_BASE_URL=https://nett-ledger.vercel.app E2E_SUPABASE_URL=… E2E_SUPABASE_SECRET_KEY=… bun run e2e
 * Every journey creates its own users through the Admin API and deletes them afterwards.
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: 'e2e/journeys',
  fullyParallel: true,
  forbidOnly: true,
  retries: 0, // a journey that needs a retry has a bug
  workers: process.env.E2E_WORKERS === undefined ? 4 : Number(process.env.E2E_WORKERS),
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
  ],
});
