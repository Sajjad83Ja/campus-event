# Traceability Matrix — Campus Event (specs/001)

Stage 6 (verify) fix-round re-verification, test-engineer, 2026-12-28 — final pass on the working tree after DEF-01 attempt 2 (inline `#event-preload` + client seeding, Persian kbd hints, favicon, smaller Arabic subsets) and the SEC/CI changes; supersedes the 13:47Z verify pass. Source of truth: `specs/001/spec.md` (R1–R58 in scope; R59–R61 are Could / out of MVP), the requirement→task table in `specs/001/tasks.md`, the `@R<n>` tags in the test files, and this pass's run results. All tasks A1–A4, B1–B9, C1–C5 are done (18/18).

## Tool result

```
npm run traceability   (2026-12-28T15:54:18Z, exit 0)
traceability: 71 test file(s) scanned, 804 tags found, 0 requirements pending, 58/58 covered (source: specs/001/tasks.md)
```

## Execution results this pass

| Suite | Command | Result |
| --- | --- | --- |
| Unit + integration + a11y (Vitest) | `npx vitest run` ×2 sequential | EXIT 0 both — **54 files, 699 passed**, 0 failed, 0 skipped (run 1 26.98 s, run 2 26.30 s); no flake (`paymentPage.test.tsx` 17/17 in both) |
| Concurrency (3 sequential runs) | `npx vitest run tests/integration/api/concurrency.test.ts` ×3 | EXIT 0 each — 6/6 tests pass per run (18/18); batch p95 1113.6 / 1392.5 / 1019.2 ms (informational); 0 invariant violations |
| E2E Chromium | `npx playwright test --project=chromium` | EXIT 0 — **29 passed**, 0 failed, 0 skipped, 0 flaky (118.9 s; 16 spec files); 1 test adapted (offline-resilience seat-map section, DEF-01 preload) |
| E2E Firefox/WebKit smoke | opt-in `E2E_SMOKE=1` | NOT RUN — browsers not installed |
| Size/secret self-tests | `node --test scripts/perf/check-size.test.mjs` | EXIT 0 — 6/6 pass (now wired into CI) |
| Typecheck | `npm run typecheck` | EXIT 0 |
| Invariants | `npm run invariants` | EXIT 0 (vacuous at default path); seeded temp DB run: OK — 0 violations (I1–I5) |
| E2E invariants | `reports/e2e/invariants.json` | `allClean: true`, 0 violations (default + short DBs) |
| Axe (WCAG 2.2 AA) | `reports/e2e/axe-summary.json` | 25 scans, 0 serious/critical, 0 moderate/minor; 26 incomplete needs-review items not adjudicated |
| Static size + secret scan | `reports/perf/size.json` (not re-run) | pass — initial JS 132,221 B gz (129.1 KB, 51.6% of 250 KB); 24 text files, 0 secret findings |
| Lighthouse mobile | `reports/perf/lighthouse/summary.json` (not re-run) | 4/4 routes pass; event-detail LCP 760 ms ≤ 2500 ms; overall `pass: true` (DEF-01 fixed) |
| npm audit | `npm audit --omit=dev --audit-level=high` | 0 vulnerabilities |

## How to read the table

- **Req / M-S**: requirement id and MoSCoW (M = Must, S = Should) from `specs/001/tasks.md`.
- **Task(s)**: owning build tasks from the tasks.md traceability table.
- **Level(s)**: unit = Vitest unit tests; unit (a11y) = Vitest jsdom tests under `tests/a11y`; integration = Supertest against a temp SQLite DB; concurrency = the concurrency integration suite; E2E = Playwright Chromium against the production build.
- **Test file(s)**: files containing at least one `@R<n>` tag for that requirement, relative to the repo root with the leading `tests/` (or `src/shared/tests/` → `shared/`) stripped. `tests/integration/api/permission-matrix.test.ts` is listed for R42/R46 although it carries no tags (it exercises both).
- **Last result**: `n vitest / m E2E` = number of `@R<n>`-tagged test cases in this stage's Vitest JSON and Playwright run-summary; all are PASS. Tag counts show presence, not depth — the behavioural assessment per threat item is in `reports/test-matrix.md`.

## Requirement → task → level → tests → last result

| Req | M/S | Task(s) | Level(s) | Test file(s) | Last result |
| --- | --- | --- | --- | --- | --- |
| R1 | M | A1, A4 | unit, integration, E2E | `integration/auth/register.test.ts`, `unit/web/features/auth/authPages.test.tsx`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (15 vitest / 2 E2E) |
| R2 | M | A1, A4 | unit, integration | `shared/schemas.test.ts`, `integration/auth/register.test.ts`, `unit/web/features/auth/authPages.test.tsx` | PASS (22 vitest) |
| R3 | M | A1, A4 | unit, integration, E2E | `integration/auth/register.test.ts`, `unit/web/features/auth/authPages.test.tsx`, `e2e/forms-validation.spec.ts` | PASS (17 vitest / 1 E2E) |
| R4 | M | A4 | unit, integration | `integration/auth/login.test.ts`, `unit/web/features/auth/authPages.test.tsx` | PASS (18 vitest) |
| R5 | M | A4 | unit, integration | `integration/auth/login.test.ts`, `integration/auth/register.test.ts`, `unit/web/features/auth/authPages.test.tsx` | PASS (25 vitest) |
| R6 | M | A4, B5, C3 | integration | `integration/auth/login.test.ts` | PASS (3 vitest) |
| R7 | M | A4, B5, C3 | integration | `integration/auth/rate-limit.test.ts` | PASS (5 vitest) |
| R8 | M | A4, B5, C3 | unit, integration | `integration/auth/csrf.test.ts`, `integration/auth/session.test.ts`, `unit/web/client.test.ts`, `unit/web/queries.test.ts` | PASS (36 vitest) |
| R9 | M | A4, B5, C3 | integration, E2E | `integration/auth/session.test.ts`, `e2e/auth-redirects.spec.ts` | PASS (7 vitest / 1 E2E) |
| R10 | M | B1 | unit, integration, E2E | `integration/api/events.test.ts`, `unit/web/features/events/eventsPage.test.tsx`, `e2e/guest-browse.spec.ts` | PASS (5 vitest / 3 E2E) |
| R11 | M | B1 | unit, integration, E2E | `integration/api/events.test.ts`, `unit/web/features/events/eventsPage.test.tsx`, `unit/web/jalali.test.ts`, `e2e/guest-browse.spec.ts` | PASS (22 vitest / 1 E2E) |
| R12 | M | B1 | unit, integration | `integration/api/events.test.ts`, `unit/web/features/events/eventDetailPage.test.tsx` | PASS (7 vitest) |
| R13 | M | B1 | unit, integration | `integration/api/events.test.ts`, `unit/web/features/events/eventDetailPage.test.tsx` | PASS (15 vitest) |
| R14 | S | B1 | unit, integration | `integration/api/events.test.ts`, `unit/web/features/events/eventsPage.test.tsx`, `unit/web/features/payment/ticketsPage.test.tsx` | PASS (11 vitest) |
| R15 | M | B2 | unit, integration, E2E | `shared/schemas.test.ts`, `integration/api/holds.test.ts`, `unit/web/features/events/eventDetailPage.test.tsx`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts`, `e2e/seat-map-keyboard.spec.ts` | PASS (21 vitest / 3 E2E) |
| R16 | M | B2 | integration, concurrency | `integration/api/concurrency.test.ts`, `integration/api/holds.test.ts`, `integration/api/invariants.test.ts`, `integration/db/connection.test.ts`, `integration/db/invariants.test.ts`, `integration/db/schema.test.ts` | PASS (39 vitest) |
| R17 | M | B2 | integration, concurrency | `integration/api/concurrency.test.ts`, `integration/api/holds.test.ts` | PASS (5 vitest) |
| R18 | M | B2 | integration | `integration/api/holds.test.ts` | PASS (1 vitest) |
| R19 | M | B2 | unit, integration, concurrency, E2E | `integration/api/admin.test.ts`, `integration/api/concurrency.test.ts`, `integration/api/events.test.ts`, `integration/api/holds.test.ts`, `integration/api/invariants.test.ts`, `integration/api/orders.test.ts`, `unit/web/features/payment/checkoutPage.test.tsx`, `e2e/hold-expiry.spec.ts` | PASS (18 vitest / 1 E2E) |
| R20 | M | B2 | integration | `integration/api/holds.test.ts` | PASS (2 vitest) |
| R21 | M | B2 | integration | `integration/api/holds.test.ts`, `integration/auth/authz.test.ts` | PASS (3 vitest) |
| R22 | S | B2 | integration | `integration/api/holds.test.ts` | PASS (1 vitest) |
| R23 | M | B2, B8 | unit, integration, E2E | `integration/api/holds.test.ts`, `unit/web/features/payment/checkoutPage.test.tsx`, `unit/web/features/payment/paymentPage.test.tsx`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (6 vitest / 2 E2E) |
| R24 | M | B3, B8 | unit, integration, E2E | `shared/schemas.test.ts`, `integration/api/payments.test.ts`, `unit/api/gateway.test.ts`, `unit/web/features/payment/paymentPage.test.tsx`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (37 vitest / 2 E2E) |
| R25 | M | B3 | unit, integration, concurrency | `integration/api/concurrency.test.ts`, `integration/api/payments.test.ts`, `unit/api/idempotency.test.ts`, `unit/web/features/payment/paymentPage.test.tsx` | PASS (17 vitest) |
| R26 | M | B3 | unit, integration, concurrency, E2E | `integration/api/concurrency.test.ts`, `integration/api/invariants.test.ts`, `integration/api/orders.test.ts`, `integration/api/payments.test.ts`, `integration/db/connection.test.ts`, `integration/db/invariants.test.ts`, `unit/api/gateway.test.ts`, `unit/web/features/payment/paymentPage.test.tsx`, `unit/web/features/payment/paymentResultPage.test.tsx`, `e2e/admin-cancel-refund.spec.ts`, `e2e/axe.spec.ts`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (34 vitest / 4 E2E) |
| R27 | M | B3 | unit, integration, E2E | `integration/api/invariants.test.ts`, `integration/api/payments.test.ts`, `unit/web/features/payment/paymentResultPage.test.tsx`, `e2e/axe.spec.ts`, `e2e/payment-outcomes.spec.ts`, `e2e/timeout-card.spec.ts` | PASS (8 vitest / 3 E2E) |
| R28 | M | B3 | unit, integration, E2E | `integration/api/invariants.test.ts`, `integration/api/payments.test.ts`, `unit/web/features/payment/paymentResultPage.test.tsx`, `e2e/payment-outcomes.spec.ts` | PASS (6 vitest / 1 E2E) |
| R29 | M | B3 | unit, integration, E2E | `integration/api/orders.test.ts`, `integration/api/payments.test.ts`, `unit/api/gateway.test.ts`, `unit/web/features/payment/paymentResultPage.test.tsx`, `e2e/axe.spec.ts`, `e2e/payment-outcomes.spec.ts`, `e2e/timeout-card.spec.ts` | PASS (9 vitest / 4 E2E) |
| R30 | M | B3 | unit, integration | `integration/api/orders.test.ts`, `integration/api/payments.test.ts`, `unit/web/features/payment/paymentResultPage.test.tsx` | PASS (5 vitest) |
| R31 | M | B3 | unit, integration | `shared/schemas.test.ts`, `integration/api/payments.test.ts`, `unit/api/gateway.test.ts`, `unit/web/features/payment/ticketsPage.test.tsx` | PASS (9 vitest) |
| R32 | M | B3, B4 | unit, integration | `integration/api/orders.test.ts`, `integration/api/payments.test.ts`, `unit/web/features/payment/ticketsPage.test.tsx` | PASS (5 vitest) |
| R33 | S | B3, B4 | integration | `integration/api/orders.test.ts` | PASS (3 vitest) |
| R34 | M | B4 | integration, E2E | `integration/api/tickets.test.ts`, `e2e/admin-cancel-refund.spec.ts`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (2 vitest / 3 E2E) |
| R35 | M | B4 | integration | `integration/api/orders.test.ts`, `integration/api/tickets.test.ts` | PASS (8 vitest) |
| R36 | M | B4 | integration, E2E | `integration/api/tickets.test.ts`, `e2e/admin-cancel-refund.spec.ts` | PASS (1 vitest / 1 E2E) |
| R37 | M | A2, B4 | integration | `integration/db/seed.test.ts` | PASS (9 vitest) |
| R38 | M | B4, B9 | unit, integration, E2E | `shared/schemas.test.ts`, `integration/api/admin.test.ts`, `unit/web/features/admin/adminEventNewPage.test.tsx`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/admin/schedule.test.ts`, `e2e/admin-authz.spec.ts`, `e2e/admin-cancel-refund.spec.ts`, `e2e/admin.spec.ts`, `e2e/axe.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (45 vitest / 6 E2E) |
| R39 | M | B4, B9 | unit, integration, E2E | `integration/api/admin.test.ts`, `unit/web/features/admin/adminEventEditPage.test.tsx`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/admin/schedule.test.ts`, `e2e/admin.spec.ts`, `e2e/axe.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (35 vitest / 3 E2E) |
| R40 | M | B4, B9 | unit, integration, E2E | `integration/api/admin.test.ts`, `integration/api/invariants.test.ts`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/payment/paymentResultPage.test.tsx`, `unit/web/features/payment/ticketsPage.test.tsx`, `e2e/admin-cancel-refund.spec.ts`, `e2e/admin.spec.ts`, `e2e/axe.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (14 vitest / 4 E2E) |
| R41 | M | B4 | unit, integration, E2E | `integration/api/admin.test.ts`, `unit/web/features/admin/adminReservationsPage.test.tsx`, `e2e/admin.spec.ts`, `e2e/axe.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (14 vitest / 3 E2E) |
| R42 | M | B4 | integration, E2E | `integration/api/permission-matrix.test.ts`, `e2e/admin-authz.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (0 vitest / 4 E2E) |
| R43 | S | B4 | integration | `integration/api/admin.test.ts` | PASS (3 vitest) |
| R44 | M | A1, A3, C3 | unit, integration | `shared/schemas.test.ts`, `integration/api/health.test.ts`, `integration/api/security.test.ts`, `integration/auth/register.test.ts`, `unit/api/lib.test.ts` | PASS (16 vitest) |
| R45 | M | A1, A3, C3 | unit, integration | `shared/error-codes.test.ts`, `integration/api/compression.test.ts`, `integration/api/health.test.ts`, `integration/api/security.test.ts`, `unit/api/lib.test.ts` | PASS (24 vitest) |
| R46 | M | A4, B4, C3 | integration | `integration/api/permission-matrix.test.ts`, `integration/auth/authz.test.ts` | PASS (5 vitest) |
| R47 | M | A3, C2, C3 | unit, integration | `integration/api/security.test.ts`, `unit/api/lib.test.ts`, `scripts/perf/check-size.test.mjs` | PASS (13 vitest) |
| R48 | M | A3, C3 | integration | `integration/api/compression.test.ts`, `integration/api/health.test.ts`, `integration/api/security.test.ts` | PASS (20 vitest) |
| R49 | M | B5, B7, B8, B9 | unit (a11y), E2E | `a11y/seats.test.tsx`, `e2e/admin-cancel-refund.spec.ts`, `e2e/axe.spec.ts`, `e2e/guest-browse.spec.ts`, `e2e/offline-resilience.spec.ts`, `e2e/persian-rtl.spec.ts` | PASS (1 vitest / 10 E2E) |
| R50 | M | B5, B7, B8, B9 | unit, E2E | `shared/format.test.ts`, `unit/web/digits.test.ts`, `unit/web/features/admin/adminEventEditPage.test.tsx`, `unit/web/features/admin/adminEventNewPage.test.tsx`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/admin/adminReservationsPage.test.tsx`, `unit/web/features/admin/schedule.test.ts`, `unit/web/features/auth/authPages.test.tsx`, `unit/web/features/events/eventDetailPage.test.tsx`, `unit/web/features/events/eventsPage.test.tsx`, `unit/web/features/payment/checkoutPage.test.tsx`, `unit/web/features/payment/paymentPage.test.tsx`, `unit/web/features/payment/paymentResultPage.test.tsx`, `unit/web/features/payment/ticketsPage.test.tsx`, `unit/web/format.test.ts`, `e2e/admin.spec.ts`, `e2e/guest-browse.spec.ts`, `e2e/happy-path.spec.ts`, `e2e/payment-outcomes.spec.ts`, `e2e/persian-rtl.spec.ts`, `e2e/seat-map-keyboard.spec.ts`, `e2e/timeout-card.spec.ts` | PASS (78 vitest / 11 E2E) |
| R51 | M | B5, B7, B8, B9 | unit, E2E | `unit/web/features/admin/adminEventEditPage.test.tsx`, `unit/web/features/admin/adminEventNewPage.test.tsx`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/admin/adminReservationsPage.test.tsx`, `unit/web/features/admin/schedule.test.ts`, `unit/web/features/events/eventDetailPage.test.tsx`, `unit/web/features/events/eventsPage.test.tsx`, `unit/web/features/payment/ticketsPage.test.tsx`, `unit/web/format.test.ts`, `e2e/admin.spec.ts`, `e2e/guest-browse.spec.ts`, `e2e/persian-rtl.spec.ts` | PASS (44 vitest / 7 E2E) |
| R52 | M | B6, B7 | unit, unit (a11y), E2E | `a11y/axe.test.tsx`, `a11y/seats.test.tsx`, `unit/web/features/events/eventDetailPage.test.tsx`, `e2e/axe.spec.ts`, `e2e/happy-path.spec.ts`, `e2e/keyboard-journey.spec.ts`, `e2e/seat-map-keyboard.spec.ts` | PASS (20 vitest / 8 E2E) |
| R53 | M | B6, B7 | unit, unit (a11y), E2E | `a11y/axe.test.tsx`, `a11y/forms.test.tsx`, `a11y/tokens.test.ts`, `unit/web/features/admin/adminEventEditPage.test.tsx`, `unit/web/features/admin/adminEventNewPage.test.tsx`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/auth/authPages.test.tsx`, `e2e/axe.spec.ts`, `e2e/forms-validation.spec.ts`, `e2e/keyboard-journey.spec.ts` | PASS (80 vitest / 6 E2E) |
| R54 | M | B6, B7, B8 | unit, unit (a11y), E2E | `a11y/forms.test.tsx`, `unit/web/features/auth/authPages.test.tsx`, `e2e/axe.spec.ts`, `e2e/forms-validation.spec.ts` | PASS (12 vitest / 3 E2E) |
| R55 | M | B6, B7, B8 | unit, unit (a11y), E2E | `a11y/countdown.test.tsx`, `unit/web/features/payment/checkoutPage.test.tsx`, `unit/web/features/payment/paymentPage.test.tsx`, `e2e/hold-expiry.spec.ts` | PASS (14 vitest / 1 E2E) |
| R56 | M | B5, B7, B8, B9 | unit, E2E | `unit/web/features/admin/adminEventEditPage.test.tsx`, `unit/web/features/admin/adminEventNewPage.test.tsx`, `unit/web/features/admin/adminEventsPage.test.tsx`, `unit/web/features/admin/adminReservationsPage.test.tsx`, `unit/web/features/auth/authPages.test.tsx`, `unit/web/features/events/eventDetailPage.test.tsx`, `unit/web/features/events/eventsPage.test.tsx`, `unit/web/features/payment/checkoutPage.test.tsx`, `unit/web/features/payment/paymentPage.test.tsx`, `unit/web/features/payment/paymentResultPage.test.tsx`, `unit/web/features/payment/ticketsPage.test.tsx`, `unit/web/routes.test.tsx`, `e2e/admin-authz.spec.ts`, `e2e/auth-redirects.spec.ts`, `e2e/axe.spec.ts`, `e2e/offline-resilience.spec.ts` | PASS (73 vitest / 6 E2E) |
| R57 | S | B6 | unit (a11y) | `a11y/tokens.test.ts` | PASS (15 vitest) |
| R58 | S | B6 | unit (a11y), E2E | `a11y/tokens.test.ts`, `e2e/axe.spec.ts`, `e2e/reduced-motion.spec.ts` | PASS (11 vitest / 2 E2E) |

## Totals

- **Requirements**: 58 in scope (52 Must, 6 Should), 58/58 with at least one tagged test, 0 pending. R59–R61 (Could) are out of MVP and untested by design.
- **Levels per requirement** (a requirement can appear at several levels): unit 37, unit (a11y) 7, integration 48, concurrency 5, E2E 29.
- **Vitest**: 54 files / 699 tests passed (both sequential runs), 0 failed, 0 skipped.
- **Playwright Chromium**: 29 tests passed in 16 spec files, 0 failed, 0 skipped, 0 flaky. Firefox-smoke / webkit-smoke: NOT RUN (opt-in).
- **Static/self-test**: check-size self-tests 6/6; secret scan 0 findings; initial JS 129.1 KB gz (budget 250 KB).
- **Tagged cases**: 804 `@R<n>` tags found across 71 test/spec files scanned (some files carry several tags). Counts in the table are tagged test cases per run (Vitest fullName incl. describe tags, E2E `tags`), each test counted once per requirement.

## Nominal-coverage and drift notes

- **R42 / R46** — the script counts R42 vitest = 0 because `tests/integration/api/permission-matrix.test.ts` has no `@R` tags; its 3 tests (rows 17–23 × 4 callers, unknown ids, CSRF) plus `tests/integration/auth/authz.test.ts` (5 tests, `@R46`) and E2E `admin-authz.spec.ts` cover the behaviour. Missing tags, not missing coverage.
- **R6** — integration only (`tests/integration/auth/login.test.ts`, 3 tagged tests: logout deletes the session row, clears cookies, old cookie rejected). No E2E carries `@R6`.
- **R47** — includes `scripts/perf/check-size.test.mjs` (node:test, 6 tests, all `@R47`, PASS), now wired into the CI workflow as its own step, and the build-time secret scan (`reports/perf/size.json`, 0 findings).
- **R50** — 78 vitest + 11 E2E tags. One documented, non-failing triage in `tests/e2e/persian-rtl.spec.ts`: the gateway expiry hint shows the Latin-digit example «12/34» (mirrors the LTR input format). Pre-existing note. The SeatMap kbd hints are now Persian («اینتر»/«فاصله»), covered by `tests/a11y/seats.test.tsx` `@R49`.
- **R57** — covered only by `tests/a11y/tokens.test.ts`; `tests/a11y` is not in `src/web/tsconfig.json` include, so `npm run typecheck` does not check these test files (pre-existing B6 note).
- **Untagged new test files** — `tests/integration/api/spa-preload.test.ts` (6 tests) and `tests/unit/web/eventPreload.test.tsx` (17 tests) carry no `@R<n>` tags; they are DEF-01 / preload support tests for the event-detail route (R12/R13 behaviour is already tagged in `events.test.ts` and `eventDetailPage.test.tsx`). Presence of the preload block is also covered by `tests/integration/api/compression.test.ts`/`security.test.ts` under `@R48`/`@R47` where relevant.
- **Doc drift** — `specs/001/permission-matrix.md:55` (test-path drift) and `specs/001/test-strategy.md` §5 item 6 (confirm-race contract wording) were corrected in this fix round. `specs/001/test-strategy.md` §5 still names `src/api/tests/concurrency/double-claim.test.ts` and `npm run test:concurrency` (actual: `tests/integration/api/concurrency.test.ts`, no such npm script) — doc drift only, tests run via Vitest.
- **Coverage gaps closed this round** — test-strategy §5 items 5 (distinct overlapping sets), 6 (20 parallel confirms, distinct keys), 7 (20× same Idempotency-Key in parallel) and 8 (informational batch p95) are now covered in `tests/integration/api/concurrency.test.ts`; see `reports/test-matrix.md` §3.
