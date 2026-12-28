# Defect DEF-01 — Event-detail LCP exceeds the 2.5 s budget (Lighthouse mobile)

| Field | Value |
| --- | --- |
| Id | DEF-01 |
| Title | Event-detail route LCP over the ≤ 2500 ms budget on Lighthouse mobile (opened at 2658 ms; final 760 ms) |
| Severity | Medium — NFR miss; Performance score stayed 96 (≥ 90), Accessibility 100, CLS 0 |
| Requirement / threat item | `specs/001/spec.md` NFR table — Frontend performance: "Lighthouse mobile (production build): Performance ≥ 90, Accessibility ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1; initial route JS ≤ 250 KB gzipped"; threat-model V17 |
| Status | **FIXED / CLOSED** — event-detail mobile LCP 760 ms on the final build, all budgets pass, Lighthouse summary `pass: true` |
| Owner agent | frontend-engineer (with frontend-performance measurement, styling-accessibility for fonts) |
| Attempts used | **2 of 2** |
| Environment | Windows 11, Node v24.21.0; production build served by Express (`NODE_ENV=production`) on a temp port with a seeded temp SQLite DB; Lighthouse 13.9.1, mobile preset, simulated throttling (Lantern), 1 run per route |
| Found by | test-engineer, Stage 6 verify (2026-12-28); first evidence 2026-12-28T13:25:54Z (C4 round 2) |
| Closed by | test-engineer, Stage 6 verify fix-round re-verification (2026-12-28), based on frontend-performance's re-measurement on the final tree |

## Steps to reproduce

1. Build the web app and serve the production bundle with the API on a temp port with a seeded temp DB (the `npm run perf:lighthouse` harness does this).
2. Run Lighthouse (mobile preset, simulated throttling) against the event-detail route `/events/4bf0011e-27e0-467d-9c1e-dc4beec8cd1e` (first seeded event).
3. Compare `metrics.lcpMs` with the 2500 ms threshold.

## Expected vs actual

- Expected: LCP ≤ 2500 ms, Performance ≥ 90, Accessibility ≥ 95, CLS ≤ 0.1 → route `pass: true`.
- Original actual (C4 round 2, 2026-12-28T13:25:54Z): LCP 2658 ms (+158 ms, 6.3% over budget). Performance 96, Accessibility 100, CLS 0, TBT 87 ms, FCP 761 ms. Route `pass: false`; overall Lighthouse summary `pass: false`. Other routes passed: home LCP 1587 ms, login 1576 ms, register 761 ms.
- Final actual (attempt 2, 2026-12-28T15:33:43.643Z): **LCP 760 ms** (30.4% of budget; -1898 ms vs the opening measurement), Performance 100, Accessibility 100, CLS 0, TBT 14 ms, FCP 760 ms. All four routes pass; overall Lighthouse summary `pass: true`.

## Attempt history

| Attempt | Change | Build | Lighthouse summary (UTC) | Event-detail LCP | Result |
| --- | --- | --- | --- | --- | --- |
| 0 (opening, C4 round 2) | — | `index-BLfvNKzz.js` / `index-D9BESBxJ.css` | 2026-12-28T13:25:54Z | 2658 ms | FAIL — DEF-01 opened, carried to Stage 6 verify |
| 1 | `tokens.css` `@font-face` unicode-range narrowing only (latin faces narrowed; no JS/HTML change) | `index-DxTMNL1Z.js` / `index-DUNEBTwm.css` | 2026-12-28T15:02:49.471Z | 2592 ms | NOT FIXED (still > 2500 ms; Perf 97). Network evidence: `/events/<id>` still fetched `Vazirmatn-latin.woff2` (triggered by SeatMap `<kbd>Enter</kbd>/<kbd>Space</kbd>` after the event JSON landed), `GET /api/events/<id>` 2,175 B and `/favicon.ico` (SPA fallback) |
| 2 | Inlined event JSON (`#event-preload` in `GET/HEAD /events/<uuid>` HTML, injected before the module script, same JSON as `GET /api/events/:id`) + client react-query seeding at boot (`src/web/src/api/preload.ts`, `App.tsx`) so event detail renders without `GET /api/events/:id`; SeatMap kbd hints changed to Persian «اینتر»/«فاصله» (no Latin, so `Vazirmatn-latin.woff2` is not requested on `/events/<id>`); `<link rel="icon" href="/favicon.svg">` + `public/favicon.svg` (no `/favicon.ico`); Arabic woff2 re-subset (`Lalezar-arabic.woff2` 36,000 B, `Vazirmatn-arabic.woff2` 41,964 B) and Arabic `unicode-range` updated to drop U+FB50–FDFF/U+FE70–FEFC | `index-C_SSPj1Z.js` / `index-7zm5p0nQ.css` | 2026-12-28T15:33:43.643Z | **760 ms** | **FIXED** — Perf 100, A11y 100, CLS 0, TBT 14 ms; all budgets pass; summary `pass: true` |

Earlier superseded baseline for context: perf-fix round 1 LCP 2948 ms; C2 baseline 4734 ms (see `reports/perf/summary.md` §3).

## Evidence (screenshot/log/test)

- `reports/perf/summary.md` §2 (DEF-01 status FIXED, attempt 2 of max 2) and §1.2 (per-route Lighthouse table) — final-tree narrative.
- `reports/perf/lighthouse/summary.json` — generated **2026-12-28T15:33:43.643Z** (audit fetchTime 15:33:38.681Z); event-detail `metrics.lcpMs: 760`, `pass: true`; overall `pass: true`.
- `reports/perf/lighthouse/event-detail.report.json` and `event-detail.report.html` — network requests on `/events/<id>`: no `GET /api/events/<id>`, no `Vazirmatn-latin.woff2`, no `/favicon.ico`; `/favicon.svg` 200; `Lalezar-arabic.woff2` 36,000 B and `Vazirmatn-arabic.woff2` 41,964 B.
- Build measured: `assets/index-C_SSPj1Z.js` (433,883 B raw, 132,221 B gzip level 9 = 129.1 KB gz, 51.6% of the 250 KB budget) and `assets/index-7zm5p0nQ.css` (59,525 B raw, 10,670 B gz). `reports/perf/size.json` (2026-12-28T15:34:26.041Z) and `reports/perf/latency.json` / `latency.md` (2026-12-28T15:35:31.217Z) were regenerated on the same build: size PASS, secret scan 0 findings, API p95 read ≤ 36.4 ms / write ≤ 123.0 ms.
- Regression tests for the fix (test-engineer + implementers): `tests/integration/api/spa-preload.test.ts` (6 tests: same JSON as the API before the module script, unchanged shell for unknown/draft/cancelled/non-UUID, escaping, fallback insertion, 304/ETag, no-loader base chain) and `tests/unit/web/eventPreload.test.tsx` (17 tests: parse/seed/render without `GET /api/events/:id`, fallback fetch, id mismatch, invalidation, no Latin kbd text) — all PASS in both full Vitest runs (54 files / 699 tests).
- E2E adaptation caused by the fix: `tests/e2e/offline-resilience.spec.ts` seat-map section previously expected the detail error alert after a direct `page.goto('/events/<id>')` with `**/api/events**` aborted. With `#event-preload` the direct load renders the seat map without an API call (verified: no error alert, full seat map rendered), so the test now asserts (a) direct load with API aborted renders the seat map with no error (no blank screen), and (b) the Persian error alert + retry still appear on the client-side navigation path from the event list, then recovers after retry. Final Chromium E2E: 29 passed, 0 failed, 0 flaky (`reports/e2e/run-summary.md`, 2026-12-28T15:50:59Z).

## Retest result

PASS. Re-measured by frontend-performance on the final tree: `npm run perf:lighthouse` (exit 0) → event-detail LCP 760 ms ≤ 2500 ms, all four routes PASS, summary `pass: true`. Attempts used 2/2 → defect closed.

## Notes

- Single Lighthouse run per route with simulated throttling (`perf-budgets.json` `numberOfRuns: 1`); run-to-run variance in earlier rounds was ~±80 ms on event-detail LCP, so 760 ms is far inside budget.
- The real-device CDP-throttled check (1988 ms at C4 round 2, before attempt 2) was **not repeated on the final build**; it remains an optional human check (open `/` and `/events/<id>` on a mid-range phone over mobile data before G4).
- LCP element on event detail remains the event title `<h1 class="playbill__title">` inside `section.playbill`; it now paints on the first React render from the seeded cache (FCP = LCP = 760 ms simulated).
- `/login` and `/register` still request `Vazirmatn-latin.woff2` (~35 KB transfer) — informational only, both routes pass at ~759/756 ms.
- `/favicon.ico` still answers with SPA fallback HTML if requested directly; the browser uses `/favicon.svg`.
