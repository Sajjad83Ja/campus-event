# Verification Test Matrix — Campus Event (specs/001)

Stage 6 (verify) **fix-round re-verification** — test-engineer, 2026-12-28. Target: `campus-event` working tree on top of the build-stage tip `b13ce7a` (fix round: DEF-01 attempt 2 = server-inlined `#event-preload` + client cache seeding, Persian SeatMap kbd hints, favicon, Arabic font re-subset; api-engineer `Vary` on 304/compressible responses + `cardholderName` log redaction; CI action pinning / audit job / check-size step). Environment: Windows 11, Node v24.21.0, SQLite via `node:sqlite`, Playwright Chromium, Vitest 5.1.2. Measured build: `assets/index-C_SSPj1Z.js` / `assets/index-7zm5p0nQ.css`.

Test-engineer changes this round (no product code edited): `tests/e2e/offline-resilience.spec.ts` seat-map offline section adapted to the inlined preload (see §1.1); `reports/traceability.md`, `reports/test-matrix.md`; `specs/001/test-strategy.md` §5 item 6 wording; `specs/001/defects/DEF-01-event-detail-lcp.md`. No git/gh command was run.

Inputs: `specs/001/spec.md` (R1–R58 in scope; R59–R61 are Could / out of MVP), `specs/001/threat-model.md` §6 (V1–V18), `specs/001/test-strategy.md` §5–§9, `specs/001/tasks.md`, `specs/001/permission-matrix.md`, `api/openapi.yaml`.

## 1. Runs executed in this pass

| # | Check | Exact command | Time (UTC, 2026-12-28) | Result |
| --- | --- | --- | --- | --- |
| 1 | Typecheck | `npm run typecheck` | 15:37Z | EXIT 0 — api `tsc --noEmit` + web `tsc --noEmit` clean |
| 2 | Unit + integration + a11y (Vitest), **run 1** | `npx vitest run` | 15:38:26Z → 15:38:55Z | EXIT 0 — **Test Files 54 passed (54), Tests 699 passed (699)**, 0 failed, 0 skipped; Duration 26.98 s |
| 2b | Vitest, **run 2** (sequential, JSON output) | `npx vitest run --reporter=default --reporter=json --outputFile.json=<temp>/vitest2.json` | 15:39:01Z → 15:39:31Z | EXIT 0 — **Test Files 54 passed (54), Tests 699 passed (699)**, 0 failed, 0 skipped; Duration 26.30 s. `paymentPage.test.tsx` 17/17 in both runs — the earlier one-off failure was **not reproduced** in two full sequential runs (not reproducible here; watch in CI) |
| 3 | Concurrency, 3 sequential runs (p95 captured with `--reporter=verbose`; the default reporter hides `console.log`) | `npx vitest run tests/integration/api/concurrency.test.ts` (×3) | 15:40:37Z, 15:40:44Z, 15:40:51Z | EXIT 0 each — **6/6 tests pass each run** (18/18). Batch p95 **1113.6 / 1392.5 / 1019.2 ms** (max 1115.8 / 1396.9 / 1021.7; per-seat 110-request p95 1044.9–1115.7 / 1314.8–1396.6 / 956.4–1021.6). 0 invariant violations. Three earlier default-reporter runs (15:39:37/43/50Z) and one verbose probe (p95 1008.9 ms) were also 6/6 → **7 sequential runs, 42/42 cases, 0 failures** |
| 4 | Invariants CLI | `npm run invariants` | 15:56:33Z | EXIT 0 — `invariants: no database at db/data/app.db yet — treating as clean` (**vacuous**: no DB at the default path). Non-vacuous run: seeded temp DB via `scripts/perf/server.mjs` `seedTempDatabase` + `DATABASE_PATH=<temp>/app.db npx tsx --tsconfig src/api/tsconfig.json src/api/db/invariants.ts` → EXIT 0, `invariants: OK — 0 violations (I1–I5)`; temp DB removed |
| 5 | Traceability | `npm run traceability` | 15:56:34Z | EXIT 0 — `traceability: 71 test file(s) scanned, 804 tags found, 0 requirements pending, 58/58 covered (source: specs/001/tasks.md)`; `reports/traceability.md` updated |
| 6 | Size/secret self-tests | `node --test scripts/perf/check-size.test.mjs` | 15:56:35Z | EXIT 0 — 6/6 pass (all `@R47`); the CI workflow now runs this step |
| 7 | Visual QA re-capture (Playwright library, not the test runner) | `node reports/visual-qa/capture.mjs` | 15:42:14Z → 15:42:49Z | EXIT 0 — 24 pages (12 desktop 1440×900 + 12 mobile 360×800); `reports/visual-qa/diagnostics.json` generated 2026-12-28T15:42:44.436Z; see §5 |
| 8 | **Full E2E, Chromium (last Playwright test-runner invocation)** | `npx playwright test --project=chromium` | 15:48:57Z → 15:50:59Z (run-summary 15:49:11.712Z → 15:50:59.680Z) | EXIT 0 — **29 passed, 0 failed, 0 skipped, 0 flaky**; Duration 118.9 s. `reports/e2e/run-summary.md`: Totals 29/29/0/0/0; chromium 29/29; firefox-smoke and webkit-smoke skipped (opt-in). Axe: 25 scans, 0 serious/critical, 0 moderate/minor; 26 "incomplete" needs-review items not adjudicated. Invariants: `allClean: true`, `totalViolations: 0` (default + short DBs) |

Not run by the test-engineer this pass (referenced as they stand; owned by others):

- `npm run size` / `npm run perf:lighthouse` / `npm run perf:latency` — re-measured by frontend-performance on the final tree; `reports/perf/summary.md`: **all budgets pass**, initial JS 132,221 B gzip (129.1 KB gz, 51.6% of 250 KB), secret scan 24 files / 0 findings; Lighthouse mobile summary generated 2026-12-28T15:33:43.643Z, home 100 / LCP 765 ms, login 100 / 759 ms, register 100 / 756 ms, **event-detail 100 / LCP 760 ms** (was 2658 ms), CLS 0, overall `pass: true`; API latency p95 reads ≤ 36.4 ms, writes ≤ 123.0 ms (register burst ~13.3 s informational).
- `npm audit --omit=dev --audit-level=high` — 0 vulnerabilities (build-stage run; CI now runs audit in its own job).

### 1.1 E2E adaptations caused by the DEF-01 preload

- **First full E2E run on the final tree (15:43:22Z → 15:45:41Z): 28 passed, 1 failed** — `tests/e2e/offline-resilience.spec.ts:11` (`@R56 @R49 unreachable API shows Persian error states…`). Cause: the seat-map section did `page.goto('/events/<id>')` with `**/api/events**` aborted and expected the detail error alert. With the inlined `#event-preload` the document itself carries the event JSON, so the detail view renders the full seat map with **no** `GET /api/events/:id` call and no error alert (failure screenshot showed the complete seat map, not a blank page). This is the intended DEF-01 behaviour, not a product defect — the test encoded the old implementation assumption.
- **Adaptation** (same requirement R56 still proven): (a) direct `page.goto('/events/<id>')` with `**/api/events**` aborted now asserts the seat map and Persian `h1` render and **no** error alert (no blank screen even when API calls fail); (b) the Persian error alert «اطلاعات رویداد دریافت نشد» + retry is exercised on the **client-side navigation** path: list loaded → API aborted → click the event link → detail alert visible, seat grid absent → unroute → retry → seat map and heading visible.
- Single-spec check after the edit: 2/2 passed (26.0 s). Final full run: 29/29 passed. No other E2E test needed changing; `tests/e2e/hold-expiry.spec.ts:61` (`waitForResponse` for `/api/events/<id>`) still passes unchanged because the response it waits for is triggered by the explicit «به‌روزرسانی نقشه» (`refreshMap`) click, not by the initial page load.

## 2. Threat-model §6 verification matrix (V1–V18)

Status legend: **COVERED** = the threat-model criterion is exercised by passing tests in this pass; **PARTIAL** = criterion exercised but at least one stated check fails or is unverified; **GAP** = not exercised.

| V | Requirement (short) | Covering test(s) — file :: test / tag | Level | Result | Evidence | Status |
| --- | --- | --- | --- | --- | --- | --- |
| V1 | Every protected route 401 without session, 403 for wrong role/owner (R21, R32, R35, R42, R46) | `tests/integration/api/permission-matrix.test.ts` :: "every row × caller column returns the documented status/code" (rows 17–23 = tickets + admin routes × guest/owner/other/admin) and "unknown resource ids: 401 before 404 for guests; authenticated callers get 404 after role/ownership checks"; `tests/integration/auth/authz.test.ts` :: 5 tests `@R46`; per-module rows 1–16: `holds.test.ts` `@R21`, `orders.test.ts` `@R35`, `payments.test.ts` `@R32` (incl. new **admin-caller test for rows 14–16**: "POST payment-attempts -> 201, POST payment-confirm -> 200, POST payment-cancel -> 200 on a student-owned order"), `tickets.test.ts` `@R35`, `admin.test.ts`; **new** `holds.test.ts` `@R15` "admin caller (permission-matrix row 8): POST /api/holds creates a 201 hold owned by the admin"; `tests/e2e/admin-authz.spec.ts` :: 3 tests `@R42` | integration, E2E | PASS (699 vitest, 29 E2E) | vitest JSON; `reports/e2e/run-summary.json` | COVERED — admin-caller rows 8/14/15/16 now covered by explicit tests (previously 8/14/15/16 were the matrix rows without a per-module caller test); `permission-matrix.md:55` test-path drift corrected |
| V2 | IDOR matrix 100% (holds, orders, payments, tickets) (R21, R32, R35) | `holds.test.ts` `@R21`; `orders.test.ts` `@R35`; `payments.test.ts` `@R32` ("another student gets 403 FORBIDDEN on get/attempt/confirm/cancel and no state changes"; "an attempt from another order or unknown attempt is 409 PAYMENT_ATTEMPT_USED and leaks nothing"); `tickets.test.ts` `@R35`; `orders.test.ts` `@R29/@R35`; `permission-matrix.test.ts` rows 17–18 | integration | PASS | vitest JSON | COVERED |
| V3 | Concurrent claim: ≥100 parallel double-claims per seat across ≥10 seats → exactly one 201, rest 409 `SEAT_UNAVAILABLE`, 0 anomalies (R16, I1–I5) | `tests/integration/api/concurrency.test.ts` :: `@R16 @R17` "10 seats × 110 distinct users in one parallel batch: exactly one 201 per seat, 109 × 409, zero 5xx, invariants clean"; `@R17` "concurrent overlapping multi-seat requests are all-or-nothing: one winner, every loser holds nothing"; **new** `@R17` "overlapping multi-seat sets [A-1,A-2] vs [A-2,A-3] vs [A-3,A-4] fired in parallel: all-or-nothing per request, exactly one winner per overlapping seat, invariants clean" | concurrency | PASS ×3 runs (6/6 each, 18/18; 7 sequential runs total) | concurrency logs; vitest JSON; `reports/e2e/invariants.json` | COVERED — §5 items 5–8 now closed; see §3 |
| V4 | Direct SQL second active claim raises UNIQUE error (R16, I1) | `concurrency.test.ts` test 1: direct SQL insert of a second active claim raises error code `SEAT_UNAVAILABLE` with cause containing `UNIQUE constraint failed`; `tests/integration/db/schema.test.ts` `@R16`; `tests/integration/db/invariants.test.ts` `@R16` | concurrency, integration | PASS | vitest JSON | COVERED |
| V5 | Register with `role: admin` / extra fields rejected; role always student (R3, R44) | `tests/integration/auth/register.test.ts` `@R3`; `src/shared/tests/schemas.test.ts`; `tests/integration/api/security.test.ts` `@R44` | integration, unit | PASS | vitest JSON | COVERED |
| V6 | 5 failed logins → 429 even with correct password; 21st IP request → 429 + `Retry-After`; window reset works (R7) | `tests/integration/auth/rate-limit.test.ts` `@R7` (5 tests) | integration | PASS | vitest JSON | COVERED |
| V7 | CSRF: cross-origin Origin → 403 `CSRF_FAILED`, missing token → 403, valid token + origin → success (R8) | `tests/integration/auth/csrf.test.ts` `@R8` (6 tests); `permission-matrix.test.ts`; real-browser mutation flows in E2E | integration, E2E (implicit) | PASS | vitest JSON; E2E 29/29 | COVERED — no dedicated Playwright *failure* test for CSRF (`@R8` E2E tags = 0); the browser half is the valid-token path only |
| V8 | Session: cookie flags, new token after login, logout invalidates, idle/absolute expiry → 401 `SESSION_EXPIRED` (R5, R6, R9) | `login.test.ts` `@R4 @R5`, `@R6` logout tests; `register.test.ts` `@R5`; `session.test.ts` `@R9` | integration | PASS | vitest JSON | COVERED |
| V9 | Payment: replay same key returns same body; same key different payload → 422; terminal order → original outcome; amount mismatch → 422; expired hold → 409 `HOLD_EXPIRED` + order expired (R25–R31) | `tests/integration/api/payments.test.ts` `@R25` (5 tests incl. new-key-on-paid-order 200 current state), `@R26` atomicity, `@R27`–`@R31`; **new** `concurrency.test.ts` `@R25 @R26` "20 parallel payment-confirm requests with DISTINCT Idempotency-Keys: one paid order, one ticket per seat, 20 idempotency rows, invariants clean" and `@R25` "same Idempotency-Key posted 20 times in parallel: all 200 with identical body, one ticket set, one idempotency row, invariants clean"; `tests/unit/api/idempotency.test.ts`; `tests/unit/api/gateway.test.ts`; E2E `happy-path`, `payment-outcomes`, `timeout-card` | integration, unit, concurrency, E2E | PASS | vitest JSON; concurrency ×3; E2E 29/29 | COVERED — parallel confirm race and parallel same-key replay now tested; see §3 for the documented contract |
| V10 | Card data never stored/logged; bundle scan for secrets (R24, R47) | `payments.test.ts` `@R24` "never stores or logs PAN, expiry, CVV2 or **cardholder name** (only last4)" (extended for SEC-03); `security.test.ts` `@R47`; `unit/api/lib.test.ts` `@R47` redaction tests (recursive keys, embedded secrets, circular/odd values); `scripts/perf/check-size.test.mjs` 6/6; `reports/perf/size.json` secret scan 24 files, 0 findings | integration, unit, static | PASS | vitest JSON; check-size 6/6; `reports/perf/size.json` | COVERED |
| V11 | Headers on every API response (CSP `default-src 'self'`, nosniff, DENY, Referrer-Policy, HSTS in prod) (R48) | `security.test.ts` `@R48` (6 tests); `health.test.ts` `@R48`; `compression.test.ts` (9 tests `@R48` incl. "keeps weak ETag + conditional GET 304 working across compressed and identity requests" — SEC-01 `Vary: Accept-Encoding` on 304/compressible responses); **new** `spa-preload.test.ts` "inlines the same JSON … with CSP/Vary/compression", "keeps conditional GET 304 working and changes the ETag when the injected JSON changes" | integration | PASS | vitest JSON | COVERED |
| V12 | Error envelope 100%: unknown route JSON 404, forced 500 has no stack (R45) | `health.test.ts` `@R45` (4 tests); `security.test.ts` `@R44 @R45` | integration | PASS | vitest JSON | COVERED |
| V13 | Admin seed: idempotent, refuses missing/weak, no admin via API (R37) | `tests/integration/db/seed.test.ts` `@R37` (9 tests); `register.test.ts` `@R3`; `admin.test.ts` | integration | PASS | vitest JSON | COVERED |
| V14 | Event edit/cancel invariants: `SEAT_IN_USE`, refunds, tickets refunded, holds released (R39, R40) | `admin.test.ts` `@R39` (8 tests), `@R40`; `invariants.test.ts` `@R40 @R16`; `tickets.test.ts` `@R36`; E2E `admin-cancel-refund.spec.ts`, `admin.spec.ts` | integration, E2E | PASS | vitest JSON; E2E 29/29 | COVERED — `SEAT_IN_USE` remains unreachable via the frozen `EventUpdateRequest` (pre-existing B4 note) |
| V15 | Rate limits and TTLs work with env overrides (`PAYMENT_TIMEOUT_SECONDS=1`, `HOLD_TTL_SECONDS`, session hours) (R7, R19, R24, R29) | `rate-limit.test.ts`; `holds.test.ts` `@R15`, `@R19`; `payments.test.ts` `@R24`, `@R29`; `session.test.ts` `@R9`; E2E `timeout-card.spec.ts`, `hold-expiry.spec.ts` (short profile) | integration, E2E | PASS | vitest JSON; E2E 29/29 | COVERED |
| V16 | axe-core 0 critical/serious on all pages; keyboard-only full flow; seat map ARIA contract (R52–R55) | `tests/e2e/axe.spec.ts` (4 tests, 25 scans) → 0 serious/critical, 0 moderate/minor, 26 incomplete; `keyboard-journey.spec.ts`; `seat-map-keyboard.spec.ts`; `forms-validation.spec.ts`; `persian-rtl.spec.ts`; `tests/a11y/**` (axe 4, countdown 11, forms 19, seats 15, tokens 44 = 93 vitest tests); `tests/a11y/seats.test.tsx` kbd test updated to Persian key names (`@R49`) | E2E, axe, unit (a11y) | PASS | `reports/e2e/axe-summary.json`; E2E 29/29; vitest JSON | COVERED — 26 axe "incomplete" (needs-review) items across 24 of 25 scans were not adjudicated; manual screen-reader smoke pass NOT done (see §7) |
| V17 | Initial JS ≤ 250 KB gz; Lighthouse targets; `npm audit` 0 high/critical (NFR) | `reports/perf/size.json` (initial JS 132,221 B gz = 129.1 KB, 51.6% of budget — pass; 24 text files, 0 secret findings); `node --test scripts/perf/check-size.test.mjs` 6/6 (now in CI); `reports/perf/lighthouse/summary.json` (2026-12-28T15:33:43.643Z: **4/4 routes pass** — home LCP 765 ms, login 759 ms, register 756 ms, **event-detail LCP 760 ms**; Perf 100, A11y 100, CLS 0; overall `pass: true`); `npm audit --omit=dev --audit-level=high` → 0 vulnerabilities | static, perf (referenced), audit | **PASS** | `reports/perf/summary.md` §1–§2; `reports/perf/lighthouse/summary.json`; `reports/perf/size.json`; DEF-01 | **COVERED** — DEF-01 FIXED on attempt 2/2 (event-detail LCP 760 ms ≤ 2500 ms); real-device CDP-throttled check not repeated on the final build (optional) |
| V18 | Invariant SQL I1–I5 return zero violations after the full E2E and concurrency runs (I1–I5) | `reports/e2e/invariants.json` (`allClean: true`, `totalViolations: 0`, default + short DBs clean after the full Chromium run); `concurrency.test.ts` in-test `checkInvariants(db)` clean in all 6 tests × 7 runs; `tests/integration/db/invariants.test.ts` `@R16 @R26` (10 tests); CLI `npm run invariants` non-vacuous run on a seeded temp DB → `OK — 0 violations (I1–I5)` | concurrency, integration, E2E, CLI | PASS | `reports/e2e/invariants.json`; vitest JSON; CLI output | COVERED — the bare `npm run invariants` against the default path is vacuous (no `db/data/app.db`); non-vacuous evidence is E2E `invariants.json`, in-test assertions and the seeded-temp-DB CLI run |

**V1–V18 totals: 18 COVERED, 0 PARTIAL, 0 GAP** (V17 moved PARTIAL → COVERED: DEF-01 fixed, Lighthouse 760 ms). Note: the previous pass's summary line read "16 COVERED, 1 PARTIAL" for an 18-row table — an arithmetic slip; the table itself had 17 COVERED + 1 PARTIAL. Corrected here.

## 3. Concurrency coverage vs test-strategy §5

Suite: `tests/integration/api/concurrency.test.ts` (**6 tests**, run 3× sequentially this pass, 18/18 pass; 7 sequential runs total this pass, 42/42 cases, 0 failures). test-strategy §5 still names a different path (`src/api/tests/concurrency/double-claim.test.ts`) and an `npm run test:concurrency` script; neither exists (doc drift only, unchanged).

| §5 item | Required | Covered? | Notes |
| --- | --- | --- | --- |
| 1–2 | Fresh DB; 10 target seats × 110 distinct student sessions fired simultaneously | YES | Test 1: 10 seats × 110 distinct users, 1100 requests in one batch over pre-connected keep-alive sockets (single Node process) |
| 3 | Per seat: exactly one 201, 109 × 409 `SEAT_UNAVAILABLE`, no 5xx, winner hold active with 1 active hold_seat, losers hold nothing, seat `held`, active claims = 1 | YES | Asserted per seat; also 10 holds / 10 active hold_seats / 0 orders |
| 4 | Invariant SQL I1–I5 zero violations; active hold_seats = number of 201s; no seat both held and ticketed | YES | In-test `checkInvariants(db)` clean in all runs; also V18 |
| 5 | Multi-seat hold-vs-hold variant with *distinct overlapping sets* ([A-1,A-2] vs [A-2,A-3]) | **CLOSED** | `@R17` "overlapping multi-seat sets [A-1,A-2] vs [A-2,A-3] vs [A-3,A-4] fired in parallel: all-or-nothing per request, exactly one winner per overlapping seat, invariants clean" (12 users, 4 per set). Asserts only 201/409 (no 5xx), at most one winner per set, S2 wins alone **or** S1+S3 win (they are disjoint), every winner holds exactly its 2 seats with active claims, every loser has 0 holds / 0 active claims, no partial holds in the DB (every active hold has exactly 2 active claims), per-seat claim counts match the winners and untouched A-5 stays available, invariants clean. Passes in all runs. (The same-pair race test 3 remains.) |
| 6 | Confirm race: 20 parallel confirms (distinct Idempotency-Keys) on one pending order | **CLOSED** | `@R25 @R26` "20 parallel payment-confirm requests with DISTINCT Idempotency-Keys: one paid order, one ticket per seat, 20 idempotency rows, invariants clean". **Documented contract** (`api/openapi.yaml` `payment-confirm` description + R25/R27/R29/R30): a new Idempotency-Key on an already-paid/refunded order returns **200 with the current state** (same tickets; no second ticket, charge or seat change); on failed/cancelled → 409 `ORDER_NOT_PAYABLE`, on expired → 409 `HOLD_EXPIRED` (stored) with a valid single-use `created` attempt for that order and `ORDER_NOT_PAYABLE` otherwise (missing/foreign/non-created attempt); same key + same payload → replay. So the test asserts: all 20 responses are 200 with identical body `status:'paid'` and the same 2 tickets (not "one 200 + 19 × 409"); one paid transition (order `paid`, attempt `succeeded`, hold `converted`, 0 active hold_seats, 2 seats `sold`, 2 tickets total — one per seat with unique codes), 20 idempotency rows (one per key, each storing the same 200 body), invariants clean. Passes in all runs. |
| 7 | Same Idempotency-Key posted 20 times in parallel → all 200 identical body, one ticket set, one idempotency row | **CLOSED** | `@R25` "same Idempotency-Key posted 20 times in parallel: all 200 with identical body, one ticket set, one idempotency row, invariants clean". Asserts 20 × 200 identical body, 2 tickets total, exactly 1 idempotency row (key + order + status 200 + stored body), order paid, attempt succeeded, hold converted, 0 active hold_seats, 2 seats sold, invariants clean. Passes in all runs. |
| 8 | Record p95 latency of the 110-request batch (informational) | **CLOSED** (informational) | The test now measures per-response latency (nearest-rank p95) and prints: run 1 **p95 1113.6 ms** (max 1115.8; per-seat p95 1044.9–1115.7), run 2 **p95 1392.5 ms** (max 1396.9; 1314.8–1396.6), run 3 **p95 1019.2 ms** (max 1021.7; 956.4–1021.6). Informational only (no assertion on the value): this is 1100 concurrent requests queued in a single Node process (client-side queueing dominates), not the NFR latency scenario — the NFR is measured by `reports/perf/latency.md` (50 connections, write p95 123.0 ms ≤ 500 ms). |
| Optional | Worker-thread / multi-process variant (strategy item 2 alternative) | NOT DONE | Single-process run only (unchanged) |
| Pass criteria | 0 double-held, 0 double-sold, 0 lost holds, 0 5xx, I1–I5 zero, deterministic across 3 runs | YES | 3/3 runs (7 total) identical outcomes, 0 invariant violations |

Assessment: **all §5 concurrency items are now covered** (items 1–8 closed; only the optional worker-thread variant remains not done). No concurrency defect was observed.

## 4. Requirement coverage summary (R1–R58)

From `npm run traceability` (71 test files scanned, 804 tags, 0 pending, **58/58 covered**) cross-checked against the actual run results: 699/699 vitest (both runs), 29/29 E2E. Counts are `@R<n>`-tagged test cases per run (Vitest fullName incl. describe tags, deduped per test per requirement; E2E `tags`). Tag counts indicate presence, not depth; depth is assessed in §2 and in `reports/traceability.md`.

| Req | M/S | vitest tags | E2E tags | Levels | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | M | 15 | 2 | integration, unit, E2E | COVERED |
| R2 | M | 22 | 0 | unit, integration | COVERED |
| R3 | M | 17 | 1 | integration, unit, E2E | COVERED |
| R4 | M | 18 | 0 | integration, unit | COVERED |
| R5 | M | 25 | 0 | integration, unit | COVERED |
| R6 | M | 3 | 0 | integration | COVERED — integration only (3 tests); no E2E tag |
| R7 | M | 5 | 0 | integration | COVERED |
| R8 | M | 36 | 0 | integration, unit | COVERED |
| R9 | M | 7 | 1 | integration, E2E | COVERED |
| R10 | M | 5 | 3 | integration, unit, E2E | COVERED |
| R11 | M | 22 | 1 | integration, unit, E2E | COVERED |
| R12 | M | 7 | 0 | integration, unit | COVERED — preload tests (spa-preload/eventPreload) untagged, see note |
| R13 | M | 15 | 0 | integration, unit | COVERED — same note |
| R14 | S | 11 | 0 | integration, unit | COVERED |
| R15 | M | **21** | 3 | unit, integration, E2E | COVERED — +1 admin-caller row 8 test (`holds.test.ts`) |
| R16 | M | **39** | 0 | concurrency, integration | COVERED — +1 (new overlapping-sets test inherits `@R16` from its describe) |
| R17 | M | **5** | 0 | concurrency, integration | COVERED — +1 distinct overlapping sets test |
| R18 | M | 1 | 0 | integration | COVERED |
| R19 | M | **18** | 1 | unit, integration, concurrency, E2E | COVERED — +1 (overlapping-sets test inherits `@R19`) |
| R20 | M | 2 | 0 | integration | COVERED |
| R21 | M | 3 | 0 | integration | COVERED |
| R22 | S | 1 | 0 | integration | COVERED |
| R23 | M | 6 | 2 | integration, unit, E2E | COVERED |
| R24 | M | 37 | 2 | unit, integration, E2E | COVERED |
| R25 | M | **17** | 0 | integration, concurrency, unit | COVERED — +2 parallel confirm tests (distinct keys; same key) |
| R26 | M | **34** | 4 | unit, integration, concurrency, E2E | COVERED — +2 parallel confirm tests |
| R27 | M | 8 | 3 | integration, unit, E2E | COVERED |
| R28 | M | 6 | 1 | integration, unit, E2E | COVERED |
| R29 | M | 9 | 4 | integration, unit, E2E | COVERED |
| R30 | M | 5 | 0 | integration | COVERED |
| R31 | M | 9 | 0 | unit, integration | COVERED |
| R32 | M | **5** | 0 | unit, integration | COVERED — +1 admin-caller rows 14–16 test (`payments.test.ts`) |
| R33 | S | 3 | 0 | integration | COVERED |
| R34 | M | 2 | 3 | integration, E2E | COVERED |
| R35 | M | 8 | 0 | integration | COVERED |
| R36 | M | 1 | 1 | integration, E2E | COVERED |
| R37 | M | 9 | 0 | integration | COVERED |
| R38 | M | 45 | 6 | unit, integration, E2E | COVERED |
| R39 | M | 35 | 3 | integration, unit, E2E | COVERED |
| R40 | M | 14 | 4 | integration, unit, E2E | COVERED |
| R41 | M | 14 | 3 | integration, unit, E2E | COVERED |
| R42 | M | 0 | 4 | integration, E2E | COVERED — tag only in E2E; behavioural coverage also in untagged permission-matrix.test.ts |
| R43 | S | 3 | 0 | integration | COVERED |
| R44 | M | 16 | 0 | unit, integration | COVERED |
| R45 | M | 24 | 0 | unit, integration | COVERED |
| R46 | M | 5 | 0 | integration | COVERED — integration authz.test.ts + untagged permission-matrix.test.ts |
| R47 | M | 13 | 0 | integration, unit | COVERED — + check-size.test.mjs (6, now in CI) + build secret scan (0 findings) |
| R48 | M | 20 | 0 | integration | COVERED — compression (Vary/304) + security + spa-preload (CSP/Vary/ETag) |
| R49 | M | 1 | 10 | a11y, E2E | COVERED — a11y seats kbd test now asserts Persian key names |
| R50 | M | 78 | 11 | unit, E2E | COVERED — triage: gateway hint «12/34» Latin digits (documented, non-failing) |
| R51 | M | 44 | 7 | unit, E2E | COVERED |
| R52 | M | 20 | 8 | a11y, unit, E2E | COVERED |
| R53 | M | 80 | 6 | a11y, unit, E2E | COVERED |
| R54 | M | 12 | 3 | a11y, unit, E2E | COVERED |
| R55 | M | 14 | 1 | a11y, unit, E2E | COVERED |
| R56 | M | 73 | 6 | unit, E2E | COVERED — offline-resilience seat-map section adapted to the preload (§1.1) |
| R57 | S | 15 | 0 | a11y | COVERED — tokens.test.ts only; tests/a11y not in web tsconfig include |
| R58 | S | 11 | 2 | a11y, E2E | COVERED — tokens.test.ts + reduced-motion.spec.ts + axe.spec.ts |

Nominal-coverage notes (tags exist, but the evidence is thinner than the count suggests):

- **R42 / R46** — the tag-based count for R42 is 0 vitest because `tests/integration/api/permission-matrix.test.ts` carries no `@R` tags even though its 3 tests exercise the admin/ticket authorization rows 17–23 × 4 callers. Behaviour is covered; the tag is still missing.
- **R6** — 3 integration tests only (`login.test.ts`). No E2E carries `@R6`.
- **R18, R20, R22, R36** — 1–2 tagged tests each, but each is a multi-case test.
- **R47** — `check-size.test.mjs` (6 self-tests) is now wired into CI; build-time secret scan 0 findings.
- **R50** — the one triaged item is the gateway expiry hint «12/34».
- **R57** — only `tests/a11y/tokens.test.ts`; `tests/a11y` is not in `src/web/tsconfig.json` `include`, so these tests are not type-checked by `npm run typecheck`.
- **Untagged new files** — `tests/integration/api/spa-preload.test.ts` (6 tests) and `tests/unit/web/eventPreload.test.tsx` (17 tests) carry no `@R<n>` tags; they are DEF-01/preload support tests (R12/R13 behaviour already tagged). All new concurrency/holds/payments tests carry tags.
- **R59–R61** — Could, out of MVP, not in the 58 in-scope requirements; not implemented or tested (by design).

Vitest per-file counts (54 files, 699 tests — from the Vitest JSON, run 2; identical in run 1): `src/shared/tests` 3 files / 38 tests (error-codes 2, format 5, schemas 31); `tests/a11y` 5 / 93 (axe 4, countdown 11, forms 19, seats 15, tokens 44); `tests/integration/api` 13 / 145 (admin 20, compression 9, concurrency 6, events 13, health 8, holds 21, invariants 3, orders 12, payments 33, permission-matrix 3, security 6, **spa-preload 6**, tickets 5); `tests/integration/auth` 6 / 38 (authz 5, csrf 6, login 7, rate-limit 5, register 8, session 7); `tests/integration/db` 4 / 39 (connection 9, invariants 10, schema 11, seed 9); `tests/unit/api` 3 / 40 (gateway 14, idempotency 6, lib 20); `tests/unit/web` 20 / 306 (client 32, countdown 6, digits 6, **eventPreload 17**, admin: edit 12 / new 11 / events 17 / reservations 13 / schedule 20, auth pages 30, event detail 23 / events 14, checkout 8 / payment 17 / result 11 / tickets 11, format 13, jalali 14, queries 11, routes 20). 38 + 93 + 145 + 38 + 39 + 40 + 306 = 699. New since the previous pass: 2 files / +26 tests (spa-preload 6, eventPreload 17, concurrency +3, holds +1, payments +1; a11y seats assertion updated in place).

## 5. Visual QA (re-captured on the final tree)

24 screenshots (12 pages × desktop 1440×900 / mobile 360×800) against the production build `index-C_SSPj1Z.js` / `index-7zm5p0nQ.css` served by Express (`NODE_ENV=production`, seeded temp DB, temp port), plus `reports/visual-qa/diagnostics.json` (generated 2026-12-28T15:42:44.436Z) and `reports/visual-qa/README.md` (updated). Captured with the Playwright library (`reports/visual-qa/capture.mjs`), not the test runner; `reports/e2e/` was not touched by the capture.

- 0 horizontal overflow on all 24 renders; 0 Latin words in visible text; `<html lang="fa" dir="rtl">` and Persian `h1` on all 24; 1 console 401 per page = expected guest `GET /api/auth/me` probe.
- Latin digits: only the known gateway hint «12/34» (1 page × 2 viewports, pre-existing documented triage).
- Off-viewport diagnostics hits: 3 on mobile admin events + 3 on mobile admin reservations — the visually-hidden `thead` cells (`clip-path: inset(50%)`); visually the tables render as clean stacked cards.
- **Changed visuals verified**: event-detail (02, desktop + mobile) shows the SeatMap kbd hints as Persian key names «اینتر» and «فاصله» in `<kbd>` boxes with no Latin text (mobile wraps to two lines, no overlap); hero framed/non-blank, seat grid right-to-left with seat ۱ rightmost, legend wraps cleanly; the smaller Arabic font subsets render correctly across pages; the `<link rel="icon" href="/favicon.svg">` tag is in the served HTML (`/favicon.svg` 200, `image/svg+xml`; favicon is browser chrome and not in the page screenshots).
- Inspected by eye this pass: `02-event-detail-seat-map.png` desktop + mobile (the changed page), `01-events-list.png` desktop and `09-admin-events.png` mobile (spot-check of font/layout across pages) — no clipping, overlap, broken RTL, untranslated text or blank hero. The other 22 renders have clean automated diagnostics (0 overflow / 0 offenders beyond the hidden-thead case / 0 Latin words / fa+rtl) and their layout structure is unchanged from the previous pass where all 24 were inspected by eye.
- Observations carried as pre-existing notes, not new defects: gateway hint Latin digits «12/34»; RTL select chevron direction (B6 cosmetic); long ticket codes wrap on the desktop ticket stub; 26 axe "incomplete" (needs-review) items not adjudicated.

## 6. Carried items — judgment (updated)

| Carried item (source) | Requirement violation? | Judgment |
| --- | --- | --- |
| Event-detail LCP over budget (DEF-01) | Was YES (NFR / V17) | **FIXED / CLOSED** — attempt 2: LCP 760 ms (was 2658 ms opening, 2592 ms attempt 1); all budgets pass; Lighthouse summary 2026-12-28T15:33:43.643Z, build `index-C_SSPj1Z.js` / `index-7zm5p0nQ.css`; `specs/001/defects/DEF-01-event-detail-lcp.md` updated. Real-device CDP-throttled check not repeated on the final build |
| Offline-resilience E2E seat-map section after the preload | No — test assumption | **Adapted** (§1.1): direct load with API aborted now asserts the seat map renders from `#event-preload` (no error, no blank screen); the Persian error + retry is still asserted on the client-side navigation path |
| `hold-expiry.spec.ts:61` `waitForResponse('/api/events/<id>')` | No — still valid | Passes unchanged: the response is triggered by the explicit refresh-map click, not by the initial render |
| `spa-preload.test.ts` / `eventPreload.test.tsx` carry no `@R` tags | No — new tests for existing requirements | Support tests for DEF-01; R12/R13 already tagged. Noted in traceability |
| `tests/e2e/support/helpers.ts` `tabTo` fixed 80-Tab budget | No — test robustness | Pre-existing test-infra note |
| `check-size.test.mjs` not in CI | No — CI wiring | **Resolved in C5**: the workflow now has a check-size tests step |
| `permission-matrix.md:55` / `test-strategy.md` §5 drift | No — docs | `permission-matrix.md:55` corrected by api-engineer; `test-strategy.md` §5 item 6 wording corrected this pass; the old concurrency path/script name in §5 remains doc drift only |
| `routes.test.tsx` "lazy-loads" titles only assert render | No — test naming/evidence gap | Pre-existing note; lazy chunks evidenced by `reports/perf/size.json` |
| B4: admin cancel tx does not run `expireTimedOutAttemptsInTx` | No — R40 says pending orders become cancelled | Pre-existing note |
| B4: seat labels sort AA before B beyond 26 rows | No — R52 does not prescribe row order | Cosmetic; pre-existing note |
| B4: N+1 `loadSeatLabels` | No — latency NFR passes | Pre-existing perf note |
| B4: `SEAT_IN_USE` unreachable via frozen `EventUpdateRequest` | No — R39 edits do not include seat removal | Pre-existing note |
| B6: select chevron rotation in RTL | No — legible, consistent | Cosmetic; pre-existing note |
| B6: `.tabs` `overflow-x: auto` can clip the focus halo | Borderline WCAG 2.4.7 | Pre-existing low-severity note; focus outline remains visible on three sides |
| B6: `base.css` focus halo outside outline | No — focus indicator present | Cosmetic; pre-existing note |
| B6: `tests/a11y` not in web tsconfig `include` | No — typecheck coverage gap for tests | Pre-existing test-infra note |
| B8/B9: reservations table has `aria-labelledby` + `<caption>` | No — R57 is Should | Pre-existing note |
| B9: reservations filter lists first 50 events only | No — R41 does not require unbounded list | Pre-existing note |
| R50 triage: gateway expiry hint «12/34» Latin digits | Borderline — documented triage | Pre-existing documented triage in `persian-rtl.spec.ts`; not re-filed |
| `/login` and `/register` still fetch `Vazirmatn-latin.woff2` (~35 KB) | No — both routes pass (LCP ~759/756 ms) | Informational perf note |
| `/favicon.ico` answers with SPA fallback HTML if requested directly | No — browsers use `/favicon.svg` | Informational note |
| Register burst p95 ~13.3 s at 50 concurrent | No — register is not in the spec NFR write list | Informational; bcryptjs cost 12 synchronous |

New defects filed this pass: **none**. DEF-01 closed. No product defect found in the runs, concurrency suite, or visual pass.

## 7. Not verified in this environment

1. **Firefox and WebKit smoke projects** — NOT RUN. Opt-in via `E2E_SMOKE=1` and `npx playwright install firefox webkit`; browsers were not installed. `reports/e2e/run-summary.md` marks both projects "skipped (opt-in)". NFR "Chrome/Firefox/Edge/Safari latest 2" is verified on Chromium only.
2. **Manual screen-reader smoke pass (NVDA or VoiceOver)** — NOT DONE. Automated axe (25 scans, 0 violations) and ARIA/keyboard specs pass, but no human screen-reader session was run.
3. **axe "incomplete" (needs-review) items** — 26 items across 24 of 25 scans were flagged for manual review and not adjudicated.
4. **Real-device CDP-throttled LCP on the final build** — NOT repeated (last measured 1988 ms at C4 round 2, before attempt 2); the budget check is Lighthouse mobile simulated throttling (760 ms). Optional human check before G4.
5. **Lighthouse / size / latency re-runs** — not run by the test-engineer (owned by frontend-performance); referenced from `reports/perf/summary.md` (summary 15:33:43Z, size 15:34:26Z, latency 15:35:31Z on the same build hashes).
6. **`npm run invariants` against the default DB path** — vacuous (no `db/data/app.db`); real coverage comes from E2E `invariants.json`, in-test assertions, and the seeded-temp-DB CLI run.
7. **Concurrency optional worker-thread / multi-process variant** — NOT DONE (single-process HTTP batch only); all required §5 items 1–8 are covered.
8. **CI workflow execution** — the GitHub Actions workflow was updated (pinned action SHAs, separate audit job, check-size step) but not executed locally; CI parity is unverified here.
9. **Production deployment, HTTPS/Secure cookie behaviour behind a real TLS terminator, real gateway** — out of scope; the gateway is simulated by design.
10. **Secrets scan of git history / environment, security docs/reports** — out of scope for this pass (security-engineer owns `docs/security/**`, `reports/security/**`).

## 8. Gate G4 view

- Functional requirements: 58/58 covered with tagged tests; 699/699 vitest in two sequential runs (no flake reproduced), 29/29 E2E Chromium, 6/6 concurrency tests × 3 sequential runs (p95 1019–1393 ms informational), invariants clean after full E2E and concurrency, axe 0 serious/critical (26 incomplete not adjudicated), Lighthouse 4/4 routes pass with event-detail LCP 760 ms (DEF-01 closed), initial JS 129.1 KB gz (budget 250 KB), npm audit clean.
- Open items: none blocking product/test; carried items are the manual/external checks in §7 (Firefox/WebKit smoke, manual screen-reader pass, axe needs-review adjudication, optional real-device check, CI execution) and low/cosmetic pre-existing notes.
- Recommendation: **ACCEPT WITH CONDITIONS** — conditions: (a) human G4 walkthrough on the preview (the human checkpoint itself; open `/` and `/events/<id>` on desktop and a mid-range phone); (b) if Firefox/Safari support is claimed, run `E2E_SMOKE=1 npx playwright test` after installing those browsers; (c) complete the manual screen-reader smoke pass (and adjudicate the 26 axe "incomplete" items) if formal a11y sign-off is required; (d) optionally repeat the real-device CDP-throttled LCP check on the final build. No further code or test fix is required from the verification results.
