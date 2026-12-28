# Tasks 001 — Campus Event: Persian RTL campus events ticket booking

- Source of truth (approved at G1/G2, do not change scope): `specs/001/spec.md` (52 Must + R55/R56; 36 Gherkin scenarios), `specs/001/design.md`, `api/openapi.yaml` (23 operations, frozen), `specs/001/permission-matrix.md`, `specs/001/test-strategy.md`, `specs/001/threat-model.md`, `docs/ux/**` (tokens, art direction, flows, screen-states; `prototypes/` is throwaway reference only).
- Board states: `todo | in_progress | in_review | changes_requested | merged | blocked`. Every task starts `todo`. The orchestrator runs `orchestrator/board.py` against the table below (8 columns, no `|` inside cells).
- Groups: **A** foundations (sequential) → **B** parallel (max 2 active: backend lane B1–B4 and frontend lane B5–B9, disjoint files) → **C** integration and verification prep.
- Ownership: per the control-repo ownership map plus the splits agreed for this repo — root scaffolding (`package.json`, tsconfig, `.env.example`, `.gitignore`, `vitest.config.ts`) and `src/api/app.ts` are owned by `api-engineer`; `src/web/src/styles/**`, `src/web/src/components/ui/**`, `SeatMap.tsx`, `Countdown.tsx`, `tests/a11y/**` by `styling-accessibility`; `.github/**` by `devops-engineer`. `code-reviewer` reviews every PR and owns no task.
- Each task = one agent turn, <~300 changed lines, one owner, fail-first tests tagged `@R<n>`, own branch/worktree; the orchestrator commits and merges after `code-reviewer` approval.

## Task board

| ID | Task | Owner | Group | Files | Depends | Risk | State |
|---|---|---|---|---|---|---|---|
| A1 | Workspace scaffold + shared contracts | api-engineer | A | package.json, tsconfig.base.json, .env.example, .gitignore, vitest.config.ts, scripts/check-traceability.mjs, src/shared/**, src/shared/tests/** | - | - | merged |
| A2 | DB schema, connection, seed, invariant SQL | database-engineer | A | db/schema.sql, db/seed.ts, db/invariants.sql, src/api/db/connection.ts, src/api/db/schema.ts, src/api/db/invariants.ts, tests/integration/db/** | A1 | critical (pii, schema) | merged |
| A3 | API skeleton: config, middleware chain, error envelope, health | api-engineer | A | src/api/app.ts, src/api/server.ts, src/api/config.ts, src/api/middleware/security-headers.ts, src/api/middleware/validate.ts, src/api/middleware/errors.ts, src/api/lib/**, tests/unit/api/lib.test.ts, tests/integration/api/health.test.ts | A1, A2 | - | merged |
| A4 | Auth core: register, login, logout, me, sessions, CSRF, rate limits | auth-engineer | A | src/api/auth/**, src/api/authz/**, src/api/middleware/session.ts, src/api/middleware/csrf.ts, src/api/middleware/rate-limit.ts, src/api/modules/auth/**, tests/integration/auth/** | A2, A3 | critical (auth, pii) | merged |
| B1 | Events module: list, detail, seat statuses, lazy expiry | api-engineer | B | src/api/modules/events/**, src/api/modules/expiry/lazy.ts, src/api/app.ts, tests/integration/api/events.test.ts | A3, A4 | - | merged |
| B2 | Holds module: atomic claim, release, checkout, expiry sweep | api-engineer | B | src/api/modules/holds/**, src/api/modules/expiry/sweep.ts, src/api/app.ts, tests/integration/api/holds.test.ts, tests/integration/api/concurrency.test.ts | B1 | critical (concurrency) | merged |
| B3 | Payments gateway, attempts, idempotent confirm, cancel; orders read | integrations-jobs | B | src/api/integrations/payments/**, src/api/modules/payments/**, src/api/modules/orders/**, tests/integration/api/payments.test.ts, tests/integration/api/orders.test.ts, tests/unit/api/gateway.test.ts, tests/unit/api/idempotency.test.ts | B2 | critical (payment) | merged |
| B4 | Tickets + admin module: tickets read, admin events CRUD, cancel, reservations | api-engineer | B | src/api/modules/tickets/**, src/api/modules/admin/**, src/api/app.ts, tests/integration/api/tickets.test.ts, tests/integration/api/admin.test.ts, tests/integration/api/permission-matrix.test.ts | B3 | critical (roles, pii) | merged |
| B5 | Frontend foundations: Vite app, router, API client, format libs, shell | frontend-engineer | B | src/web/package.json, src/web/vite.config.ts, src/web/index.html, src/web/tsconfig.json, src/web/src/main.tsx, src/web/src/App.tsx, src/web/src/routes.tsx, src/web/src/api/**, src/web/src/lib/**, src/web/src/components/Header.tsx, src/web/src/components/Footer.tsx, src/web/src/components/StateView.tsx, src/web/src/components/ErrorSummary.tsx, src/web/src/features/errors/**, src/web/public/fonts/**, tests/unit/web/** | A1 | - | merged |
| B6 | Design system + a11y components: tokens, CSS, SeatMap, Countdown | styling-accessibility | B | src/web/src/styles/**, src/web/src/components/ui/**, src/web/src/components/SeatMap.tsx, src/web/src/components/Countdown.tsx, tests/a11y/** | B5 | medium (a11y) | merged |
| B7 | Student pages 1: discovery, event detail + seat map, auth pages | frontend-engineer | B | src/web/src/features/events/**, src/web/src/features/seats/**, src/web/src/features/auth/**, src/web/src/main.tsx, tests/unit/web/features/events/** | B5, B6 | medium (a11y) | merged |
| B8 | Student pages 2: checkout, gateway, result, my tickets | frontend-engineer | B | src/web/src/features/holds/**, src/web/src/features/checkout/**, src/web/src/features/payment/**, src/web/src/features/tickets/**, tests/unit/web/features/payment/** | B7, B3 | critical (payment) | merged |
| B9 | Admin pages (lazy chunk): events list, new, edit, cancel dialog, reservations | frontend-engineer | B | src/web/src/features/admin/**, tests/unit/web/features/admin/** | B7, B4 | critical (roles) | merged |
| C1 | Playwright E2E + axe suite | test-engineer | C | playwright.config.ts, tests/e2e/**, reports/e2e/** | B7, B8, B9, C3 | critical (payment, auth, a11y) | merged |
| C2 | Perf budgets: bundle-size check, Lighthouse config, latency script | frontend-performance | C | perf-budgets.json, lighthouserc.json, scripts/perf/**, reports/perf/**, package.json + package-lock.json (devDependencies only) | B5, C3 | medium (perf) | merged |
| C3 | Integration wiring: mount all routers, prod SPA serving, backend full suite | api-engineer | C | src/api/app.ts, src/api/server.ts, src/api/modules/expiry/sweep.ts, tests/integration/api/security.test.ts, tests/integration/api/invariants.test.ts, tests/integration/api/holds.test.ts (runSweep shape assertions only) | A4, B1, B2, B3, B4 | critical (auth, payment) | merged |
| C4 | Frontend integration fixes from E2E failures | frontend-engineer | C | src/web/src/features/**, src/web/src/api/**, src/web/src/components/Header.tsx, src/web/src/components/StateView.tsx | C1, C3 | - | in_progress |
| C5 | CI workflow: install, typecheck, tests, build, size budget, Playwright job | devops-engineer | C | .github/workflows/ci.yml | A1, C1, C2, C3 | medium (infra) | in_progress |

## Task cards

**A1 — Workspace scaffold + shared contracts**
- Goal: npm workspaces (root api + `src/web`), root scripts (dev, build, start, test, typecheck, seed, invariants, size), `.env.example` for every design §14 var, `src/shared` error-code enum + strict zod schemas + constants (limits, status enums).
- Done when: `npm install` and `npm run typecheck` pass; `npm run test -- src/shared` green; `.gitignore` covers `.env*` (keeps `.env.example`), `db/data/`, `dist/`; `node scripts/check-traceability.mjs` runs and exits 0 on an empty test set.
- Tests: shared unit tests @R2 @R15 @R38 @R44 (name/email/password rules, title/venue/price/rows×seats bounds, seatIds 1–6 unique UUIDs, strict unknown fields rejected).

**A2 — DB schema, connection, seed, invariant SQL**
- Goal: `db/schema.sql` = design §3 DDL (all tables/constraints/indexes incl. `ux_active_claim` partial unique index and `tickets UNIQUE(seat_id)`); `src/api/db/connection.ts` (`node:sqlite` `DatabaseSync` adapter, per-connection PRAGMAs WAL/foreign_keys/busy_timeout, `tx()` BEGIN IMMEDIATE/COMMIT/ROLLBACK helper, `mapSqliteError`); `db/invariants.sql` I1–I5 queries (design §4.2); `db/seed.ts` admin upsert from `ADMIN_EMAIL`/`ADMIN_PASSWORD`, refuses missing/weak, idempotent, never prints the password, plus demo events/students for local dev.
- Done when: `npm run seed` creates exactly one hashed admin, re-run is idempotent, missing/weak password exits 1; `npm run invariants` returns zero rows; migration test proves the partial unique index rejects a second active claim.
- Tests: `tests/integration/db/schema.test.ts` @R16 (direct SQL UNIQUE) + PRAGMAs wal/1/5000 + reopen preserves data; `seed.test.ts` @R37; invariant fixtures for I1–I5.

**A3 — API skeleton: config, middleware chain, error envelope, health**
- Goal: `config.ts` reads all design §14 env once (injectable for tests); `app.ts` exports `buildBaseChain(cfg)` (security headers → JSON 100 KB strict → CSRF hook → session → rate-limit → validate → routes → JSON 404 → error envelope) and `createApp(cfg)` (base chain + health; module routers mounted later by api-engineer only); `server.ts` listen + `trust proxy`; `lib/{ids,time,cookies,logger,csrf-token}.ts` (logger redacts password/token/sid/cardNumber/expiry/cvv2); `middleware/{security-headers,validate,errors}.ts`.
- Done when: `GET /api/health` → 200 `{status, time}`; unknown `/api/nope` → 404 JSON envelope (no HTML); thrown error → 500 `INTERNAL_ERROR` with no stack; CSP/nosniff/DENY/Referrer-Policy on every response (HSTS only in production); malformed JSON → 400.
- Tests: `tests/unit/api/lib.test.ts` @R47 (redaction), `tests/integration/api/health.test.ts` @R45 @R48 (full header/error matrix is C3). Note: `buildBaseChain` lets module owners test their router before their mount line lands in `app.ts`.

**A4 — Auth core: register, login, logout, me, sessions, CSRF, rate limits**
- Goal: `modules/auth/**` (register strict schema → 201, role hard-coded `student`, sets `sid` + `csrf` cookies; login with dummy compare and a fresh 256-bit session token, sha256 stored; logout deletes the row and clears cookies; me), `auth/**` (bcryptjs cost 12, token/session store), `authz/**` (`requireAuth`, `requireRole`, `requireOwnerOrAdmin`, deny-by-default), `middleware/{session,csrf,rate-limit}.ts` (Origin/Referer + double-submit `X-CSRF-Token`, csrf rotated at login; DB-backed 5 failed logins/email/15 min and 20/IP/15 min with `Retry-After`; idle 2 h / absolute 12 h → 401 `SESSION_EXPIRED`).
- Done when: auth tests green; wrong password and unknown email return the identical 401 body; cookie flags asserted; old cookie after logout → 401; lockout rejects even the correct password; clock-injected tests need no sleeps.
- Tests: `tests/integration/auth/{register,login,session,csrf,rate-limit}.test.ts` @R1–@R9 (use `buildBaseChain` + auth router until the mount line lands in B1).

**B1 — Events module: list, detail, seat statuses, lazy expiry**
- Goal: `GET /api/events` (published, non-cancelled, `end_at > now`, ordered by `start_at`; `q` matches title/venue case-insensitively; `from`/`to` Jalali `YYYY/MM/DD` or ISO → `Asia/Tehran` day bounds; `page`/`pageSize` 1–50 default 20; `availableSeats` excluding expired holds); `GET /api/events/{id}` (detail + seats label/status, drafts/cancelled → 404, no holder info); `expiry/lazy.ts` `expireDueHoldsInTx(now)` per design §5.4; mount auth + events routers in `app.ts`.
- Done when: events tests green; an expired hold is reported available before the sweep runs; invalid date filter → 422; zero matches → 200 empty list.
- Tests: `tests/integration/api/events.test.ts` @R10–@R14.

**B2 — Holds module: atomic claim, release, checkout, expiry sweep**
- Goal: `modules/holds/**` — createHold exactly per design §4.1 (BEGIN IMMEDIATE, lazy expire, 404 / 409 `EVENT_CANCELLED` / 409 `EVENT_STARTED` / 422 `SEAT_NOT_IN_EVENT` / 429 `HOLD_LIMIT`, conditional `UPDATE seats ... WHERE status='available'` with `changes === n`, 409 `SEAT_UNAVAILABLE` with conflict labels, hold + hold_seats active=1, ROLLBACK on any error); getHold/releaseHold (owner-or-admin, release idempotent 200); checkout per §5.5 (snapshot `price_toman × seat_count`, `UNIQUE(hold_id)` repeat → 200, inactive/expired → 409 `HOLD_EXPIRED`); `expiry/sweep.ts` (`expireDueHolds(now)` + `runSweep()` purging idempotency keys >24 h and login attempts >15 min); mount holds router.
- Done when: holds tests green; concurrency test (≥100 parallel double-claims per seat across ≥10 seats → exactly one 201, rest 409, zero 5xx, I1–I5 zero rows) passes 3 runs; direct SQL second active claim raises UNIQUE.
- Tests: `tests/integration/api/holds.test.ts` @R15–@R23; `concurrency.test.ts` @R16 @R17 @R19; invariants checked after the suite.

**B3 — Payments gateway, attempts, idempotent confirm, cancel; orders read**
- Goal: `integrations/payments/gateway.ts` (test-card table: `4242…4242` success, `4000…0002` declined, `4000…9995` timeout, other declined; spaces ignored; only last4 + outcome); `modules/payments/**` — attempts (validate card fields → 422 with no attempt; supersede prior `created` attempt; `deadline_at = min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)`), confirm per design §7 steps 1–9 (Idempotency-Key UUID v4, `request_hash = sha256(orderId|attemptId|amountToman)`, stored response; `AMOUNT_MISMATCH` 422, `IDEMPOTENCY_KEY_REUSED` 422, `PAYMENT_ATTEMPT_USED` 409, `ORDER_NOT_PAYABLE` 409, `HOLD_EXPIRED` 409 + order expired; success tx: order paid, hold converted, seats sold, one ticket per seat with 24-char base32 code; timeout rule), cancel (idempotent 200); `modules/orders/**` (`GET /api/orders` own newest first, `GET /api/orders/{id}` owner-or-admin).
- Done when: payments/orders tests green including replay returning the identical body, single-use attempt, amount mismatch leaves the order `pending_payment`, and no PAN/expiry/CVV in any table or log line; unit tests for the card table and request hash pass.
- Tests: `tests/integration/api/payments.test.ts` @R24–@R32, `orders.test.ts` @R32 @R33, `tests/unit/api/gateway.test.ts` @R24, `tests/unit/api/idempotency.test.ts` @R25 (test harness uses `buildBaseChain` + own router until B4 mounts it).

**B4 — Tickets + admin module: tickets read, admin events CRUD, cancel, reservations**
- Goal: `modules/tickets/**` (list own paid + refunded tickets with event title, ISO start, venue, row/seat label, price, code, status, refund info; get by id owner-or-admin); `modules/admin/**` (list events incl. drafts with held/sold/available counts + simulated revenue; create event with 1–500 seats, publish requires future `start_at`; patch with 409 `SEAT_IN_USE` / shrink-below-held+sold 409; cancel per §5.6 in one tx: holds released, pending orders cancelled, paid orders refunded with `refund_amount`/`refunded_at`, tickets refunded, sold seats stay sold, idempotent; reservations paginated filterable by eventId/status with student name/email, seat labels, amount, status); all `/api/admin/*` admin-only 401/403; mount payments, tickets, admin routers in `app.ts`.
- Done when: tickets/admin tests green; permission-matrix test (23 operations × guest / student-owner / student-other / admin) green; event cancel leaves I1–I5 with zero violations.
- Tests: `tickets.test.ts` @R34–@R36; `admin.test.ts` @R38–@R43; `permission-matrix.test.ts` @R21 @R32 @R35 @R42 @R46.

**B5 — Frontend foundations: Vite app, router, API client, format libs, shell**
- Goal: `src/web` Vite + React 19 + TS workspace (`vite.config.ts` proxies `/api` → `:3001`), `index.html` `<html lang="fa" dir="rtl">`, `routes.tsx` (design §10 routes; `RequireAuth` → `/login?next=`; `RequireRole('admin')` → 403 page), `api/client.ts` (typed fetch; `X-CSRF-Token` from the `csrf` cookie on non-GET; 401 → login with return path; 403 → 403 page; retry only 5xx ×2), `api/types.gen.ts` hand-maintained from `api/openapi.yaml`, `api/queries.ts` (TanStack Query v5), `lib/{format,digits,jalali,countdown,a11y}.ts` (`Intl` `fa-IR-u-ca-persian` probe, lazy `jalaali-js` fallback, `Asia/Tehran`), `components/{Header,Footer,StateView,ErrorSummary}.tsx`, `features/errors/{ForbiddenPage,NotFoundPage}.tsx`, fonts copied to `src/web/public/fonts/` from `prototypes/assets/fonts/`.
- Done when: `npm run build` (web) and `npm run typecheck` pass; `tests/unit/web` green; `src/web` imports nothing from `src/api`; dist contains no server env names.
- Tests: `format.test.ts` @R50 @R51 (`۱۲۰٬۰۰۰ تومان`, Nowruz 1405-12-29 → 1406-01-01, leap 1403, Tehran day bounds), `digits.test.ts` @R50, `client.test.ts` @R8 (header on POST, absent on GET), `jalali.test.ts` @R11.

**B6 — Design system + a11y components: tokens, CSS, SeatMap, Countdown**
- Goal: `styles/tokens.css` = `:root` blocks copied verbatim from `docs/ux/design-tokens.md`; `styles/base.css` (reset, logical properties, focus-visible ring, skip link, landmarks, `prefers-reduced-motion`) + `components.css` + `index.css`; `components/ui/**` (Button, Field/Input with label + `aria-describedby`/`aria-invalid`, PasswordInput show/hide toggle with `autocomplete`, Badge, Alert, Dialog, Toast, Skeleton, Tabs); `SeatMap.tsx` (`role="grid"`, `aria-label` «ردیف ۲، صندلی ۵، در دسترس», roving tabindex arrows/Home/End, Enter/Space, `aria-pressed`/`aria-disabled`, ≥24 px target, icon + text status, legend); `Countdown.tsx` (from server `expires_at`, Persian digits, `aria-live="polite"` once at 2:00 and 0:30, alert + invalidate at 0).
- Done when: tokens match the docs values exactly; SeatMap keyboard test and Countdown fake-timer test green; axe on component fixtures reports 0 serious/critical.
- Tests: `tests/a11y/seats.test.tsx` @R52, `countdown.test.tsx` @R55, `forms.test.tsx` @R53 @R54, `tokens.test.ts` (contrast pairs, logical properties) @R53 @R57 @R58.

**B7 — Student pages 1: discovery, event detail + seat map, auth pages**
- Goal: `/` (search q, Jalali date-range from/to with digit normalisation, URL search params, ruled programme list, empty state with clear-filters, pagination); `/events/:id` (playbill block, description, SeatMap from B6, 6-seat cap message, «نگه‌داشتن صندلی‌ها» → `POST /api/holds` → `/checkout/:holdId`, 409/429 mapped to Persian alerts + map refresh, guest → `/login?next=`); `/login` + `/register` (tabbed, ErrorSummary, show/hide toggle, autocomplete, next redirect, role-based landing); add `import './styles/index.css'` in `main.tsx`.
- Done when: pages work against the real API; loading/empty/error through `StateView`; no untranslated English placeholder; `npm run typecheck` passes.
- Tests: `tests/unit/web/features/events/*.test.tsx` @R11 @R49 @R50; hold mutation error mapping @R15 @R21 @R56; E2E coverage follows in C1.

**B8 — Student pages 2: checkout, gateway, result, my tickets**
- Goal: `/checkout/:holdId` (hold summary, Countdown, «پرداخت» → checkout 201/200 → `/payment/:orderId`, 409 `HOLD_EXPIRED` alert + back to event); `/payment/:orderId` (separate gateway surface, amount in Persian digits, card form with `dir="ltr"` inputs 4-4-4-4, expiry MM/YY, CVV2, name, test-card hint table, cancel → payment-cancel; submit → payment-attempts then payment-confirm with one `crypto.randomUUID()` Idempotency-Key kept per attempt; timeout card polls the order until the deadline); `/payment/:orderId/result` (success with ticket codes, declined, cancelled, timeout, expired, pending); `/tickets` (stubs: Jalali date, seat label, code LTR-isolated, refunded badge + amount + not-valid note).
- Done when: the full hold → checkout → pay → tickets flow works against the local API; 401 → login with `next`; 403 order → Forbidden page; the client never computes or sends a trusted amount other than the order's `total_toman` for comparison.
- Tests: `tests/unit/web/features/payment/*.test.tsx` (stable idempotency key across retries, amount from order, ltr attributes) @R24 @R25 @R50; checkout countdown expiry invalidates the event query @R55 @R19.

**B9 — Admin pages (lazy chunk): events list, new, edit, cancel dialog, reservations**
- Goal: `/admin/events` (status badges, held/sold/available counts, simulated revenue), `/admin/events/new` (title, description, venue, start/end Jalali picker → ISO UTC, price, rows × seatsPerRow with live seat-count preview, draft/published), `/admin/events/:id/edit` (prefilled, 409 `SEAT_IN_USE` alert, shrink 409), cancel confirm `<dialog>` listing consequences, `/admin/reservations` (filters eventId/status, read-only table: student name, email, seat labels, amount, status, Jalali timestamps; empty + clear filter); `React.lazy` chunk behind `RequireRole('admin')`.
- Done when: build output shows the admin chunk split; admin component tests green; a student visiting `/admin/events` sees the Persian 403 page.
- Tests: `tests/unit/web/features/admin/*.test.tsx` @R38 @R39 @R41 @R56; E2E coverage follows in C1.

**C1 — Playwright E2E + axe suite**
- Goal: `playwright.config.ts` (chromium primary, firefox/webkit smoke; webServer builds and starts the production API serving the SPA, plus an env profile with `HOLD_TTL_SECONDS=5`, `PAYMENT_TIMEOUT_SECONDS=1`) and `tests/e2e/**`: browse → register → seat → hold → checkout → gateway success → tickets; declined / cancel / timeout; admin create → student books → admin cancel → refunded ticket; keyboard-only journey; 401 mid-checkout return path; 403 / 404; offline + empty states; axe (`@axe-core/playwright`, WCAG 2.2 AA, fail serious/critical) on every route and state.
- Done when: `npx playwright test` green (timeout profile where needed); axe and run summaries saved under `reports/e2e/`.
- Tests: each spec title carries `@R<n>` per `test-strategy.md` §7; all Must ids present across `tests/e2e/**` and backend tests so `scripts/check-traceability.mjs` exits 0.

**C2 — Perf budgets: bundle-size check, Lighthouse config, latency script**
- Goal: `perf-budgets.json` (initial JS ≤ 250 KB gz; Lighthouse mobile Perf ≥ 90, A11y ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1), `scripts/perf/check-size.mjs` (vite build, sum gzip of initial chunks, fail over budget, scan dist for `ADMIN_PASSWORD`/`DATABASE_PATH`/server secrets), `scripts/perf/lighthouse.mjs` + `lighthouserc.json` (local prod build), `scripts/perf/latency.ts` (autocannon at 50 connections: p95 read ≤ 300 ms, write ≤ 500 ms).
- Done when: `npm run size` passes on the production build; the Lighthouse report and latency p95 are written under `reports/`.
- Tests: size + secret scan @R47; Lighthouse/axe overlap @R49–@R53; latency report recorded for the NFR table.

**C3 — Integration wiring: mount all routers, prod SPA serving, backend full suite**
- Goal: final `app.ts` (all 7 routers mounted; in production serve `src/web/dist` with SPA fallback for non-`/api` GET; `x-powered-by` off; CSP on SPA responses too) and `server.ts` (sweep timer 30 s, `.unref()`, immediate startup sweep); tests `security.test.ts` (headers on 200/4xx/500, HSTS in production, CSRF, error envelope, log redaction) and `invariants.test.ts` (I1–I5 after a mixed hold/confirm/cancel flow); run the full `npm test`; smoke: `npm run build` → `NODE_ENV=production npm start` → register, hold, confirm in a browser on `:3001`; verify the Vite dev proxy.
- Done when: full backend suite + invariants green; the production build serves the SPA with no CSP violations; unknown `/api/*` is JSON 404 and unknown client routes serve the SPA 404 page.
- Tests: `security.test.ts` @R44 @R45 @R47 @R48; `invariants.test.ts` @R16 @R26 @R40.

**C4 — Frontend integration fixes from E2E failures**
- Goal: fix defects surfaced by C1/C3 in `src/web` only (401/403 handling, CSRF cookie re-read after login, CSP-safe assets, seat-map refresh on focus/expiry, state views), with no scope change.
- Done when: `npx playwright test` green; `npm run typecheck` and `npm test` green; no file outside the frontend ownership paths changed.
- Tests: failing E2E ids listed in the PR description; full E2E re-run attached.

**C5 — CI workflow: install, typecheck, tests, build, size budget, Playwright job**
- Goal: `.github/workflows/ci.yml` — Node 24, `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run size`, Playwright (chromium) job uploading the report, `concurrency: cancel-in-progress`; no secret values in the workflow.
- Done when: the workflow lints, runs green on the branch, and mirrors the checks in `test-strategy.md` §8.
- Tests: the CI run itself is the evidence; artifacts (Playwright report, Lighthouse JSON) retained.

## Requirement → task traceability (R1–R61)

| Req | MoSCoW | Task(s) | Test evidence (tagged `@R<n>`) |
|---|---|---|---|
| R1–R3 | Must | A1, A4 | `tests/integration/auth/register.test.ts`; C1 register E2E |
| R4–R5 | Must | A4 | `auth/login.test.ts` (identical 401s, cookie flags, new sid); C1 |
| R6–R9 | Must | A4, B5, C3 | `auth/session.test.ts`, `auth/csrf.test.ts`, `auth/rate-limit.test.ts`; C3 `security.test.ts`; C1 |
| R10–R13 | Must | B1 | `tests/integration/api/events.test.ts`; C1 browse E2E |
| R14 | Should | B1 | `events.test.ts` pagination case |
| R15–R18 | Must | B2 | `holds.test.ts`; `concurrency.test.ts`; C1 hold E2E |
| R19–R21 | Must | B2 | `holds.test.ts` (lazy expiry, sweep, release idempotent, IDOR 403); C1 |
| R22 | Should | B2 | `holds.test.ts` `HOLD_LIMIT` 429 |
| R23 | Must | B2, B8 | `holds.test.ts` checkout; C1 checkout E2E |
| R24 | Must | B3, B8 | `payments.test.ts` (test cards, 422, no card data in DB/log); `gateway.test.ts`; C1 gateway E2E |
| R25–R26 | Must | B3 | `payments.test.ts` (replay, key reuse, one tx, tickets); `idempotency.test.ts`; C1 |
| R27–R29 | Must | B3 | `payments.test.ts` (declined, cancel, timeout); C1 |
| R30–R31 | Must | B3 | `payments.test.ts` (expired hold 409, amount mismatch 422) |
| R32–R33 | Must / Should | B3, B4 | `orders.test.ts`; `permission-matrix.test.ts`; C1 |
| R34–R36 | Must | B4 | `tickets.test.ts`; C1 tickets E2E |
| R37 | Must | A2, B4 | `tests/integration/db/seed.test.ts`; `admin.test.ts` (no admin via API) |
| R38–R40 | Must | B4, B9 | `admin.test.ts`; C1 admin E2E |
| R41–R42 | Must | B4 | `admin.test.ts`; `permission-matrix.test.ts` |
| R43 | Should | B4 | `admin.test.ts` admin list counts + simulated revenue |
| R44–R45 | Must | A1, A3, C3 | C3 `security.test.ts`; every module test (422 fields, strict bodies) |
| R46 | Must | A4, B4, C3 | `permission-matrix.test.ts` (23 operations × 4 callers) |
| R47 | Must | A3, C2, C3 | `tests/unit/api/lib.test.ts`; C3 `security.test.ts`; C2 secret scan |
| R48 | Must | A3, C3 | C3 `security.test.ts` (headers on 200/4xx/500, HSTS prod) |
| R49–R51 | Must | B5, B7–B9 | `tests/unit/web/format.test.ts` (digits, Toman, Jalali Nowruz/leap); C1 |
| R52–R53 | Must | B6, B7 | `tests/a11y/**`; C1 axe + keyboard-only |
| R54–R55 | Must | B6, B7, B8 | `tests/a11y/forms.test.tsx`, `countdown.test.tsx`; C1 |
| R56 | Must | B5, B7–B9 | C1 states / 401 / 403 / 404 E2E |
| R57–R58 | Should | B6 | `tests/a11y/tokens.test.ts`; C1 reduced-motion + landmarks |
| R59–R61 | Could | — | not in MVP (spec out-of-scope cut line); no task unless promoted at a gate |

## Estimate & sequencing

- **Effort (S/M/L):** S — B1, C2, C4, C5; M — A1, A2, A3, B4, B5, B6, B7, B8, B9, C3; L — A4, B2, B3, C1. Total 18 tasks.
- **Counts:** group A 4, group B 9, group C 5. By owner: api-engineer 6 (A1, A3, B1, B2, B4, C3), frontend-engineer 5 (B5, B7, B8, B9, C4), database-engineer 1 (A2), auth-engineer 1 (A4), integrations-jobs 1 (B3), styling-accessibility 1 (B6), test-engineer 1 (C1), frontend-performance 1 (C2), devops-engineer 1 (C5).
- **Critical path (11 tasks):** A1 → A2 → A3 → A4 → B1 → B2 → B3 → B4 → C3 → C1 → C4; C5 joins after C1/C2. C2 depends on B5 and C3.
- **Backend lane (sequential):** A1 → A2 → A3 → A4 → B1 → B2 → B3 → B4 → C3. (B3 is the one backend task owned by integrations-jobs; its router is mounted by api-engineer in B4.)
- **Frontend lane (sequential):** B5 → B6 → B7 → B8 → B9. B5–B7 build against the frozen `api/openapi.yaml` types, so they do not wait on B1–B2; B8 needs B3 merged (live payment API), B9 needs B4 merged.
- **Parallel rule:** at most 2 tasks `in_progress` at once — one per lane; a lane's next task is dispatched only when its Depends are `merged`. Lanes never share a file: backend owns `src/api/**`, `db/**`, `src/shared/**`, `tests/integration/**`, `tests/unit/api/**`; frontend owns `src/web/**`, `tests/unit/web/**`, `tests/a11y/**`. Shared files (`src/api/app.ts`, `src/web/src/main.tsx`) are edited only by their owner (api-engineer / frontend-engineer) in the task that lists them.
- **Review:** `code-reviewer` approves every PR before merge; critical-risk tasks (A2, A4, B2, B3, B4, B8, B9, C1, C3) also get human review per the critical-lane rule.

## Definition of done (every task)

1. **Typecheck passes:** `npm run typecheck` (root, api and web) with no new `any` escapes or skipped checks.
2. **Tests attached and green:** the task's tests are written fail-first, named with `@R<n>` tags, and pass via `npm test` (scoped vitest); `db/invariants.sql` returns zero rows after any task touching seats/orders (B2, B3, B4, C1, C3).
3. **No secrets:** `.env*` never committed, no passwords/tokens/PAN/expiry/CVV in logs, fixtures or the SPA bundle.
4. **Ownership respected:** `git diff --name-only` ⊆ the task's Files column; the orchestrator commits on the task branch; `code-reviewer` approval recorded before merge.
5. **Scope unchanged:** behaviour matches `spec.md`, `design.md` and the frozen `api/openapi.yaml`; any contract deviation stops the task and returns to the orchestrator.
