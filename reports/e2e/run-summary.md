# E2E run summary

- Generated: 2026-12-28T08:00:03.253Z
- Runner status: passed
- Duration: 121.1 s
- Totals: 29 tests, 29 passed, 0 failed, 0 skipped, 0 flaky
- Smoke projects (firefox, webkit) are opt-in via E2E_SMOKE=1 and require `npx playwright install firefox webkit`; the committed evidence is the Chromium run.

## Projects and browsers

| Project | Browser | Total | Passed | Failed | Timed out | Skipped | Flaky |
| --- | --- | --- | --- | --- | --- | --- | --- |
| chromium | chromium | 29 | 29 | 0 | 0 | 0 | 0 |
| firefox-smoke | firefox | skipped (opt-in) | — | — | — | — | — |
| webkit-smoke | webkit | skipped (opt-in) | — | — | — | — | — |

## Axe (WCAG 2.2 AA)

- Scans: 25; serious/critical violations: 0; moderate/minor findings for triage: 0
- Details: `reports/e2e/axe-summary.json`

## Test files

- tests/e2e/admin-authz.spec.ts
- tests/e2e/admin-cancel-refund.spec.ts
- tests/e2e/admin.spec.ts
- tests/e2e/auth-redirects.spec.ts
- tests/e2e/axe.spec.ts
- tests/e2e/forms-validation.spec.ts
- tests/e2e/guest-browse.spec.ts
- tests/e2e/happy-path.spec.ts
- tests/e2e/hold-expiry.spec.ts
- tests/e2e/keyboard-journey.spec.ts
- tests/e2e/offline-resilience.spec.ts
- tests/e2e/payment-outcomes.spec.ts
- tests/e2e/persian-rtl.spec.ts
- tests/e2e/reduced-motion.spec.ts
- tests/e2e/seat-map-keyboard.spec.ts
- tests/e2e/timeout-card.spec.ts

## Failed or timed-out tests

None.
