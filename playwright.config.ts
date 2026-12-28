// Playwright E2E configuration for the campus-event app (C1).
//   - Chromium is the primary project and runs the full suite.
//   - Firefox and WebKit are smoke projects: only tests tagged @smoke.
//   - Global setup builds src/web/dist once, seeds two temp databases and starts two production
//     API servers (default profile on :4311 and short-timeout profile on :4312) serving the SPA.
//   - Evidence goes to reports/e2e/ (run-summary.json/md, axe-summary.json, invariants.json);
//     Playwright's own playwright-report/ and test-results/ stay git-ignored.
import { defineConfig } from '@playwright/test';

import { DEFAULT_BASE_URL } from './tests/e2e/support/state';

const SMOKE_GREP = /@smoke/;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  fullyParallel: false,
  // Tests share seeded databases; one worker keeps seat/DB bookkeeping deterministic.
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['line'], ['./tests/e2e/support/evidence-reporter.ts']],
  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',
  use: {
    baseURL: DEFAULT_BASE_URL,
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    viewport: { width: 1280, height: 900 },
    locale: 'fa-IR',
    timezoneId: 'Asia/Tehran',
    trace: 'off',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
    {
      name: 'firefox-smoke',
      grep: SMOKE_GREP,
      use: { browserName: 'firefox' },
    },
    {
      name: 'webkit-smoke',
      grep: SMOKE_GREP,
      use: { browserName: 'webkit' },
    },
  ],
});
