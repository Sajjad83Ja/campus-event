# Test strategy — Spec 001 Campus Event

- Inputs: `specs/001/spec.md` (52 Must: R1–R13, R15–R21, R23–R32, R34–R42, R44–R56), `specs/001/design.md`, `api/openapi.yaml`, `specs/001/permission-matrix.md`, `specs/001/threat-model.md` (§6 verification list V1–V18).
- Approach: **fail-first** — for each Must requirement write the failing test from its Gherkin scenario (tag `@R<n>`) before implementing the behaviour; tests are the traceability record. Every Must id appears in at least one automated test tagged `@R<n>`; the CI/report step greps the test files and fails if any Must id is missing.
- Tools: **Vitest** (unit + integration via **Supertest**), **Playwright** (+ **@axe-core/playwright**), invariant SQL script, `vite build` size check, Lighthouse local run, autocannon/k6 script for latency, `npm audit`. No external services; SQLite file per test suite (temp dir), recreated from `db/schema.sql`.

## 1. Test levels and layout

```text
src/shared/tests/            unit: validation schemas, digit normalisation, Jalali conversion, formatting, error-code enums
src/api/tests/unit/          unit: password hash, session token hashing, idempotency request hash, test-card table, expiry math, CSRF compare, logger redaction
src/api/tests/integration/   Supertest against app factory with a temp SQLite file per test (fresh schema, optional seed)
  auth.test.ts, events.test.ts, holds.test.ts, orders.test.ts, payments.test.ts, tickets.test.ts, admin.test.ts
  permission-matrix.test.ts  table-driven from specs/001/permission-matrix.md (all 23 operations x 4 caller columns)
  invariants.test.ts         invariant SQL I1–I5 after each scenario
  security.test.ts           headers, CSRF, error envelope, log redaction, cookie flags
  rate-limit.test.ts         email lockout, IP limit, Retry-After, window reset
  seed.test.ts               admin seed idempotency/refusal
src/api/tests/concurrency/   double-claim test (design §5)
tests/e2e/                   Playwright: guest browse, register/login, hold -> checkout -> pay -> tickets, declined/cancel/timeout, admin CRUD/cancel, a11y (axe), keyboard-only, 404/403, state views
tests/perf/                  latency script (autocannon or k6) + `npm run size` (vite gzip check)
db/invariants.sql            invariant queries (design.md §4.2) run by tests and a `npm run invariants` script
```

Test harness (`src/api/tests/helpers.ts`): `createApp(env)` builds the Express app with injected config; `resetDb()` applies `db/schema.sql` to a temp file and opens it with `DatabaseSync`; `setEnv({ HOLD_TTL_SECONDS, PAYMENT_TIMEOUT_SECONDS, SESSION_ABSOLUTE_HOURS, SESSION_IDLE_HOURS, HOLD_LIMIT, LOGIN_MAX_FAILS, ... })`; cookie helpers (`loginAs(app, email, password)` returns `{ sid, csrf }`); `withCsrf(req)` sets `Origin` + `X-CSRF-Token`; `freezeNow`/`advanceTime` via a `now()` function injected into services (default `() => new Date()`), so time-dependent tests do not sleep except the explicit concurrency/timeout tests where `PAYMENT_TIMEOUT_SECONDS=1` is used.

## 2. Time control and env TTL overrides

- All TTLs are config read once at startup (`src/api/config.ts`) from env: `HOLD_TTL_SECONDS` (600), `PAYMENT_TIMEOUT_SECONDS` (120), `SESSION_ABSOLUTE_HOURS` (12), `SESSION_IDLE_HOURS` (2), `HOLD_LIMIT` (3), `MAX_SEATS_PER_HOLD` (6), `LOGIN_MAX_FAILS` (5), `LOGIN_WINDOW_MINUTES` (15), `IP_MAX_AUTH_PER_WINDOW` (20), `IDEMPOTENCY_TTL_HOURS` (24).
- Services take `now` from an injectable clock (`clock.now()`); tests can advance it deterministically for expiry, session idle/absolute expiry, rate-limit windows, idempotency retention. Where a test needs a real wait (timeout card end-to-end), it sets `PAYMENT_TIMEOUT_SECONDS=1` and waits ≤1.5 s.
- Expiry sweep: tests call `runSweep()` directly or start the interval with a short period; lazy expiry is tested without the sweep running (R13, R19).

## 3. Unit tests

| Area | Tests | Requirements |
|---|---|---|
| Validation (`src/shared`) | name 2–60, email format, password 8–128 + letter + digit, title/venue/description/price/rows×seats bounds, seatIds 1–6 unique UUIDs, strict unknown fields rejected | R2, R15, R38, R44 |
| Digits/format | `toPersianDigits`, `normalizeDigits` (Persian/Arabic/Latin), `formatToman(120000)` = `۱۲۰٬۰۰۰ تومان`, counts, countdown formatting | R50 |
| Jalali | `Intl` probe; `2027-01-02T15:30:00Z` → `شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰`; Nowruz boundary 1405-12-29 → 1406-01-01; leap year 1403 Esfand 30 days; `Asia/Tehran` day-boundary filter conversion; forced `jalaali-js` fallback produces identical strings | R11, R51 |
| Auth helpers | bcryptjs hash verifies, cost 12 prefix `$2b$12$`; token is 32 bytes base64url, sha256 stored; dummy compare path | R1, R5, R47 |
| Idempotency hash | `sha256(orderId|attemptId|amountToman)` stable and differs when any field changes | R25 |
| Test-card table | `4242…` success, `4000…0002` declined, `4000…9995` timeout, other declined; spaces ignored | R24 |
| Expiry math | `expires_at = now + HOLD_TTL_SECONDS`; `deadline_at = min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)` | R15, R24 |
| Logger redaction | keys `password`, `token`, `sid`, `cardNumber`, `expiry`, `cvv2` replaced with `[REDACTED]` | R47 |

## 4. Integration tests (Supertest) — by requirement

Each test name carries `@R<n>`. Every Gherkin scenario in `spec.md` is ported as one or more integration tests unless it is UI-only (then it is E2E).

### Auth (R1–R9)
- `@R1` register valid → 201, role student, Set-Cookie has `sid` (HttpOnly, SameSite=Lax, Path=/) + `csrf`; DB has `$2b$12$` hash, not plaintext.
- `@R2` weak password → 422 with `fields[].field='password'` Persian message, no user; duplicate email `SARA@campus.ac.ir ` → 409 `EMAIL_TAKEN`, one user.
- `@R3` register with `role:"admin"` / `isAdmin:true` → 400 `VALIDATION_FAILED` (strict), no admin created, role student for normal register.
- `@R4` login correct → 200 + new sid (differs from any pre-login); wrong password and unknown email → identical 401 body `INVALID_CREDENTIALS`; unknown cookie → 401.
- `@R5` cookie attributes; sid entropy 256-bit (shape/length check); new session row per login; no `role`/email in cookie.
- `@R6` logout → 200, cookie cleared, old sid → 401; session row deleted.
- `@R7` 5 failed logins → correct password → 429 + `Retry-After`, no session; after window (clock advance) → 200; 21st IP request → 429 + `Retry-After`.
- `@R8` POST `/api/holds` with `Origin: https://evil.example` → 403 `CSRF_FAILED`, no hold; missing `X-CSRF-Token` → 403; valid Origin + token → 201.
- `@R9` clock advance past idle (2 h) → `GET /api/auth/me` 401 `SESSION_EXPIRED`; past absolute (12 h) → 401 even if recently active.

### Events (R10–R13)
- `@R10` seed draft, cancelled, ended, two published future → list returns only the two, ordered by `start_at`, with price and `availableSeats` excluding expired holds.
- `@R11` `q=هوش` + Jalali date range covering Tehran day → only matching; `q=zzz` → 200 empty; invalid date → 422.
- `@R12` seat statuses returned with labels; held seat has no holder field.
- `@R13` hold with `expires_at` in the past (no sweep) → seat reported `available`; no seat both available and sold.

### Holds (R15–R21)
- `@R15` hold 2 seats → 201, `status:'active'`, `expiresAt = now + 600` (clock), seats `held`; guest → 401; 7 seats → 422 nothing held.
- `@R16` two concurrent requests for one seat → exactly one 201, one 409 `SEAT_UNAVAILABLE` with conflict label, loser holds nothing; direct SQL second active claim → UNIQUE error (also in concurrency suite).
- `@R17` hold on [available A-1, sold A-2] → 409 naming A-2, no hold, A-1 still available.
- `@R18` cancelled event → 409 `EVENT_CANCELLED`; started event → 409 `EVENT_STARTED`; seat from another event → 422 `SEAT_NOT_IN_EVENT`; unknown event → 404; nothing held.
- `@R19` expired hold (clock) → seats available on read; sweep → hold `expired`, pending order `expired`.
- `@R20` owner DELETE → 200, hold `released`, seat available; second DELETE → 200 `released`, no change.
- `@R21` other student GET/DELETE/checkout → 403, no change; guest → 401.
- `@R22` (Should) 4th active hold → 429 `HOLD_LIMIT` (env `HOLD_LIMIT=3`).

### Checkout and payment (R23–R32)
- `@R23` checkout on active hold → 201 `pending_payment`, total = price×seats, order linked, deadline = hold expires_at, seats still `held`; repeat → 200 same order id, one order row; expired hold → 409 `HOLD_EXPIRED`.
- `@R24` attempt with `4242…` → 201, outcome success, last4 `4242`, amount from order; invalid expiry / 2-digit CVV → 422, no attempt; DB scan and captured log lines contain no PAN/expiry/CVV; timeout card → `deadline_at = now + PAYMENT_TIMEOUT_SECONDS` (env 1) and order stays `pending_payment` before deadline.
- `@R25` confirm with key K1 → 200 paid + 2 ticket codes; replay K1 same payload → 200 identical body, 2 tickets total, seats changed once; K1 different attemptId → 422 `IDEMPOTENCY_KEY_REUSED`; new key on paid order → 200 original state, no new ticket; stored response present in `idempotency_keys`; retention sweep keeps <24 h.
- `@R26` success: order paid, hold converted, seats sold, tickets one per seat with unique codes ≥16 chars (≥64 bits), attempt succeeded, all in one transaction (inject failure after ticket insert → nothing changed).
- `@R27` declined card → 200 `failed`/`declined`, hold released, seats available, no ticket; later success confirm (new key) → 409 `ORDER_NOT_PAYABLE`.
- `@R28` payment-cancel → 200 `cancelled`, hold released, seats available, no ticket.
- `@R29` timeout card with `PAYMENT_TIMEOUT_SECONDS=1`: before deadline confirm → 200 `pending_payment`; after deadline (or sweep) order `failed`/`gateway_timeout`, hold released, seats available; late success confirm → 409 `ORDER_NOT_PAYABLE`.
- `@R30` confirm success when hold expired (clock) → 409 `HOLD_EXPIRED`, order `expired`, no ticket; another student holds the seat; first still no ticket.
- `@R31` confirm with amountToman 1000 vs 240000 → 422 `AMOUNT_MISMATCH`, order unchanged; payload cannot set total/status.
- `@R32` guest confirm → 401; other student confirm/get → 403; unknown order id → 404.
- `@R33` (Should) `GET /api/orders` returns only own orders newest first.

### Tickets (R34–R36)
- `@R34` list returns only own paid tickets with event title, start (ISO), venue, row/seat, price, code, status; failed order and other student's ticket absent.
- `@R35` other student GET ticket/order → 403 no data; guest → 401.
- `@R36` admin cancels event → ticket status `refunded`, refund amount visible.

### Admin (R37–R42)
- `@R37` seed script with env → one admin with hashed password; re-run → still one; missing/weak `ADMIN_PASSWORD` → exit 1 no admin; register with role admin → no admin; no route promotes.
- `@R38` create published event 3×5 → 201 with 15 seats available; invalid (end<start, price -1, 0 seats, 501 seats, 2-char title) → 422 with fields, no event.
- `@R39` edit title/price on event with sold A-1 and held A-2 → 200, existing paid order total unchanged; remove/relabel A-1/A-2 → 409 `SEAT_IN_USE`; shrink to 1 seat → 409; add rows → 200.
- `@R40` cancel event with active hold, pending order, paid order 240000 → event cancelled, hold released, pending order cancelled, paid order refunded (`refundAmount` 240000, `refundedAt`), ticket refunded; new hold → 409 `EVENT_CANCELLED`; sold seat stays sold (I3).
- `@R41` admin reservations filtered by event + status → matching rows with student name/email, seat labels, amount, status; no write endpoints.
- `@R42` every `/api/admin/*` → 401 guest, 403 student, 200/201 admin (table-driven with `permission-matrix.md`).

### Validation, errors, security (R44–R48)
- `@R44` hold with extra `status:'sold'`/`price_toman:0` → 400 (strict) and no seat sold; seat id `abc` → 422 field error; register extra `role` → 400.
- `@R45` unknown `/api/nope` → 404 JSON envelope with code + Persian message, no HTML; forced 500 (test-only route or thrown error) → 500 `INTERNAL_ERROR`, no stack/path; 429 includes `Retry-After`.
- `@R46` table-driven permission matrix: all 23 operations × guest/student-owner/student-other/admin; plus unknown-route 404.
- `@R47` full flow log capture contains no password, session token, PAN, CVV; `vite build` bundle scan contains no `ADMIN_PASSWORD`, DB path, server secret.
- `@R48` every response (200/4xx/500) has CSP `default-src 'self'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`; HSTS only when `NODE_ENV=production`.

## 5. Concurrency test (≥100 parallel double-claim per seat, ≥10 seats)

Design (`src/api/tests/concurrency/double-claim.test.ts`, also runnable via `npm run test:concurrency`):
1. Fresh DB; seed 1 published event with 10 rows × 10 seats (or 10 seats targeted); create 110 student users with sessions (direct inserts in setup; passwords not relevant to claim path).
2. For each of 10 target seats, build 110 hold requests (`POST /api/holds` with `eventId` + `[seatId]`, each from a distinct student session, with valid `Origin` and `X-CSRF-Token`), and fire them **simultaneously**: use `Promise.allSettled` over 110 Supertest requests started in the same tick after a `setImmediate` barrier, or a worker pool of 110 `fetch` calls against a real `app.listen(0)` server (preferred, so requests truly run as HTTP). Optionally also run the same test with 10 separate Node worker threads sharing the DB file to exercise `BEGIN IMMEDIATE` + `busy_timeout` across connections (if `node:sqlite` allows cross-thread file access; if not, document single-process serialisation and keep the single-process HTTP test).
3. Assertions per seat: exactly **one** response is 201; the other 109 are 409 `SEAT_UNAVAILABLE` (or 429 `HOLD_LIMIT` only if the same user is reused — we use distinct users, so none); no 5xx; the winner's hold is `active` and has 1 `hold_seats` row with `active=1`; losers have zero `hold_seats` rows; `seats.status='held'` for the seat; `holds` active count for the seat = 1.
4. After all seats: run invariant SQL I1–I5 (`db/invariants.sql`) → zero violation rows; assert `COUNT(*) FROM hold_seats WHERE active=1` equals number of 201s; assert no seat is both `held` and referenced by a ticket.
5. Repeat variant: **hold vs hold on multi-seat sets** ([A-1,A-2] vs [A-2,A-3] etc.) → all-or-nothing, no partial holds, invariants hold.
6. Repeat variant: **confirm race** — 20 parallel confirms (distinct Idempotency-Keys, same attempt or distinct attempts) for one pending order. Documented contract (`api/openapi.yaml` `payment-confirm` description + R25/R27/R29/R30): exactly one confirmation performs the paid transition (order paid, hold converted, seats sold, one ticket per seat, attempt succeeded); a **new** key on an already-paid/refunded order returns **200 with the current state** (same tickets, no second ticket, charge or seat change); a new key on a failed/cancelled order returns 409 `ORDER_NOT_PAYABLE`, and on an expired order returns 409 `HOLD_EXPIRED` (stored) when the attempt is a valid single-use `created` attempt for that order, else 409 `ORDER_NOT_PAYABLE` (missing/foreign/non-created attempt, not stored); the same key with the same payload replays the stored response. Assertions: all 20 responses are 200 with the identical paid body, one paid transition, one ticket per seat (`tickets` count = seat count), one idempotency row per distinct key (20 rows), invariants clean.
7. Repeat variant: **same Idempotency-Key** posted 20 times in parallel → all 200 with identical body, one ticket set, one idempotency row.
8. Record p95 latency of the 110-request batch (informational for the NFR ≤500 ms write target).

Pass criteria: 0 double-held, 0 double-sold, 0 lost holds, 0 5xx, I1–I5 zero violations, deterministic across 3 runs.

## 6. Rate-limit tests

- Email lockout: 5 failed logins (wrong password) → 6th with correct password → 429 + `Retry-After` (seconds until the oldest failure leaves the window) and no `Set-Cookie`; advance clock 15 min → correct password → 200. Unknown email also recorded (same lockout shape) — no enumeration via timing of lockout.
- IP limit: 20 requests to login+register from one IP (any mix) → 21st → 429 + `Retry-After`; a different IP still allowed; advance clock → allowed.
- `HOLD_LIMIT`: 3 active holds → 4th → 429 `HOLD_LIMIT` (no `Retry-After` required, message Persian).
- CSRF/Origin failures do not count toward login attempts (they fail before the auth service).
- Window boundary: failure at t=0 counts until t=15min exactly (`created_at > now-15min`).

## 7. E2E (Playwright) and accessibility (axe)

- Browsers: Chromium (primary), Firefox, WebKit (smoke). Base URL: Vite dev server with API on `:3001` (or production build served by Express — run both in stage 6).
- Flows (each test tagged `@R<n>`):
  - Guest: list (search `هوش`, date filter with Persian digits), empty state, event detail seat map statuses, register redirect when trying to hold (`@R10–R13`, `@R49–R51`).
  - Register → login → hold 2 seats → countdown visible → checkout → gateway page shows `۲۴۰٬۰۰۰ تومان`, `dir="ltr"` inputs → success card → result page with 2 ticket codes → My tickets shows them (`@R1, R15, R23, R24, R26, R34, R50`).
  - Declined card → failed page, seats available again; cancel → cancelled page; timeout card with `PAYMENT_TIMEOUT_SECONDS=1` → timeout page (`@R27–R29`).
  - Hold expiry: `HOLD_TTL_SECONDS=5` (or clock) → countdown reaches 2:00? (use a shorter TTL and assert the alert + seat map refresh; threshold announcements tested with fake timer/unit component test) (`@R55`).
  - Admin: login as seeded admin → create event → edit title/price → cancel event → reservations filtered (`@R38–R41`).
  - 401 mid-checkout → redirect to `/login?next=/checkout/...` → after login returns to checkout; student visits `/admin/events` → Persian 403 page; unknown route → Persian 404 (`@R56`, `@R9`).
  - API stopped (route abort) → event list, seat map, My tickets each show Persian error + retry button; API returns empty → Persian empty state (`@R56`).
  - Persian/RTL: every page has `<html lang="fa" dir="rtl">`, no visible untranslated English placeholder, price `۱۲۰٬۰۰۰ تومان`, date `شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰` for `2027-01-02T15:30:00Z` (`@R49–@R51`).
  - Numeric filter accepts Latin `12` → normalised to `۱۲` and query works (`@R50`).
  - Seat map keyboard: Tab to grid, arrow keys move focus, visible focus ring, each seat ≥24×24 CSS px, accessible name `ردیف ۲، صندلی ۵، در دسترس`, Enter/Space toggles `aria-pressed`, sold seat `aria-disabled="true"` with icon/text (`@R52`).
  - Forms: submit empty registration → error summary `role="alert"` at top, fields `aria-invalid="true"` + `aria-describedby`; paste and password-manager autofill work; show/hide toggle has accessible name; no CAPTCHA (`@R53`, `@R54`).
  - Contrast: axe checks; manual check of tokens (4.5:1 text, 3:1 UI).
  - Keyboard-only full journey (browse → register → hold → pay → tickets) and admin create/edit/cancel.
  - Reduced motion: emulate `prefers-reduced-motion: reduce`, assert no transition/pulse on countdown/seat states (`@R58`, Should).
- **axe-core:** `@axe-core/playwright` `AxeBuilder` on every route and state (list, detail, checkout, gateway, result, tickets, login, register, admin events/new/edit/reservations, 403, 404) with WCAG 2.2 AA tags; **fail on serious/critical**, print moderate/minor for triage. Also run on error/empty states.
- Screen-reader smoke pass (manual, NVDA or VoiceOver) recorded in stage 6 report (NFR).

## 8. Performance, build, and security checks

- `npm run size`: `vite build`, sum gzip of initial route chunks ≤ 250 KB (fail otherwise).
- Lighthouse mobile (local, production build): Performance ≥ 90, Accessibility ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1; recorded in stage 6 report.
- Latency: `tests/perf/latency.ts` with autocannon (or k6) at 50 concurrent connections: p95 read ≤ 300 ms, p95 hold/checkout/confirm ≤ 500 ms; report only, fix if over.
- `npm audit --omit=dev` 0 high/critical at release; parameterized SQL grep check (no template literals with user input in `prepare`).
- Secrets scan of `src/web/dist` for `ADMIN_PASSWORD`, `DATABASE_PATH`, `bcrypt`, server-only env names.
- `PRAGMA` check test: `journal_mode` returns `wal`, `foreign_keys` returns 1, `busy_timeout` returns 5000.
- Invariant script after E2E run and concurrency run.

## 9. Requirement → test level traceability (Must set)

Legend: U = unit, I = integration (Supertest), C = concurrency, E = Playwright E2E, A = axe/a11y, P = perf/build.

| Req | Level(s) | Primary test(s) |
|---|---|---|
| R1 | U, I | register valid; hash prefix; cookie set |
| R2 | U, I | validation fields; duplicate email 409 |
| R3 | I | extra fields rejected; role student |
| R4 | I | login success; identical 401s |
| R5 | U, I | cookie flags; token entropy; new sid |
| R6 | I, E | logout kills session; old cookie 401 |
| R7 | I | lockout + IP limit + Retry-After + window |
| R8 | I, E | Origin/CSRF 403; valid token 201 |
| R9 | I, E | idle/absolute expiry; redirect with return path |
| R10 | I, E | list filtering/order/counts |
| R11 | U, I, E | search, Jalali date range, invalid 422, empty |
| R12 | I, E | detail seat statuses, no holder info |
| R13 | I, E | expired hold reported available before sweep |
| R15 | U, I, E | hold 201, expires_at, guest 401, 7 seats 422 |
| R16 | C, I | 110-way race; direct SQL UNIQUE; invariant I1 |
| R17 | I, C | all-or-nothing; no partial holds |
| R18 | I | cancelled/started/foreign seat/unknown |
| R19 | I | lazy expiry + sweep; order expired |
| R20 | I, E | release + idempotent |
| R21 | I, E | IDOR hold 403; guest 401 |
| R23 | I, E | checkout 201/200/409; snapshot total |
| R24 | U, I, E | attempt, test cards, 422 invalid, no card data, ltr UI |
| R25 | U, I, C | replay, key reuse 422, terminal outcome, retention |
| R26 | I, C | paid/converted/sold/tickets in one tx |
| R27 | I, E | declined → failed/released |
| R28 | I, E | cancel → cancelled/released |
| R29 | I, E | timeout (1 s env), late success 409 |
| R30 | I | expired hold confirm → 409, no ticket |
| R31 | I | amount mismatch 422, no state change |
| R32 | I | 401/403/404 on orders/payments |
| R34 | I, E | My tickets own paid only |
| R35 | I, E | IDOR tickets/orders 403; guest 401 |
| R36 | I, E | cancel → ticket refunded |
| R37 | I | seed idempotent/refuses; no API admin |
| R38 | U, I, E | create event 201; invalid 422 fields |
| R39 | I, E | edit ok; SEAT_IN_USE 409; totals unchanged |
| R40 | I, E | cancel event effects; new hold 409 |
| R41 | I, E | reservations filter + fields |
| R42 | I, E | admin routes 401/403/200 |
| R44 | U, I | strict bodies; field errors; server-owned fields |
| R45 | I | error envelope; 404 JSON; 500 no stack; Retry-After |
| R46 | I | permission-matrix table-driven (all routes) |
| R47 | U, I, P | log redaction; bundle scan |
| R48 | I | headers on every response |
| R49 | E, A | lang/dir; no English placeholders |
| R50 | U, E | Persian digits; Toman format; digit normalisation |
| R51 | U, E | Jalali Nowruz/leap; Asia/Tehran; ISO in API |
| R52 | E, A | seat map ARIA, keyboard, target size, focus |
| R53 | E, A | labels, aria-invalid/describedby, error summary, contrast |
| R54 | E | paste/autofill/toggle, no CAPTCHA |
| R55 | U, E | countdown announcements; expiry alert + refresh |
| R56 | E | loading/empty/error states; 401 redirect; 403; 404; retry |

(Should R14, R22, R33, R43, R57, R58 are covered by integration/E2E tests where listed in §4; they are not in the Must traceability gate.)

## 10. Fail-first and traceability notes

- Each Gherkin scenario from `spec.md` is ported to a test whose title starts with the `@R<n>` tags; the test is committed failing (red) in the same task that introduces the behaviour, then made green. `specs/001/tasks.md` (stage 4) references the test file per task.
- `scripts/check-traceability.mjs` (stage 5) extracts `@R\d+` tags from `src/api/tests/**` and `tests/e2e/**`, compares against the Must list (R1–R13, R15–R21, R23–R32, R34–R42, R44–R56), and exits non-zero if any Must id is missing or if a test is skipped without a reason.
- Invariants: `db/invariants.sql` is executed after every integration suite that touches seats/orders (`afterAll` hook) and after concurrency/E2E; any violation row fails the suite.
- Flaky-test policy: time-dependent tests use the injected clock; only the timeout-card E2E and the concurrency batch use real time, with generous upper bounds; retries are not enabled for assertions of business rules.
- Evidence for stage 6 report: test run summary (counts by level), coverage of the traceability check, concurrency batch output, invariant query output, axe report, Lighthouse JSON, size report, audit output.
