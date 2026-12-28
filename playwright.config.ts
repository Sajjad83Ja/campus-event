// Playwright E2E configuration for the campus-event app (C1).
//   - Chromium is the primary project and runs the full suite.
//   - Firefox and WebKit are smoke projects: only tests tagged @smoke. They are OPT-IN and are
//     only registered when E2E_SMOKE=1, so a bare `npx playwright test` stays green on a machine
//     where only Chromium is installed. To run them, install the browsers once with
//     `npx playwright install firefox webkit`, then run (POSIX shell) `E2E_SMOKE=1 npx playwright test`
//     or `E2E_SMOKE=1 npx playwright test --project=firefox-smoke --project=webkit-smoke`.
//     The committed evidence under reports/e2e/ is the Chromium run; CI (C5) can opt in by
//     setting E2E_SMOKE=1 after installing the browsers.
//   - Global setup builds src/web/dist once, seeds two temp databases and starts two production
//     API servers (default profile on :4311 and short-timeout profile on :4312) serving the SPA.
//   - Evidence goes to reports/e2e/ (run-summary.json/md, axe-summary.json, invariants.json);
//     Playwright's own playwright-report/ and test-results/ stay git-ignored.
import { defineConfig } from '@playwright/test';

import { DEFAULT_BASE_URL } from './tests/e2e/support/state';

const SMOKE_GREP = /@smoke/;
const SMOKE_ENABLED = process.env.E2E_SMOKE === '1';

const smokeProjects = SMOKE_ENABLED
  ? [
      {
        name: 'firefox-smoke',
        grep: SMOKE_GREP,
        use: { browserName: 'firefox' as const },
      },
      {
        name: 'webkit-smoke',
        grep: SMOKE_GREP,
        use: { browserName: 'webkit' as const },
      },
    ]
  : [];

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
    ...smokeProjects,
  ],
});
