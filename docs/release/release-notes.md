# Release 0.0.0 — 2026-12-28

> Version note: root, `src/api` and `src/web` `package.json` all declare **`0.0.0`**; the planned
> label "v0.1.0" does not match the repository, so the real declared version is used above. No
> version bump was made in release preparation. Bump all three `package.json` files before tagging
> if `v0.1.0` is intended.
>
> Status: release approved — G4, G5 and G6 APPROVED by Sajjad (via AskUserQuestion), 2026-12-28.
> NOTHING IS DEPLOYED: no deployment target machine/domain is named or approved and deploy itself
> is not approved.

## Added / Changed / Fixed

**Added**
- Complete Persian RTL campus event ticket-booking product (first release):
  - Accounts and sessions: register, login, logout, `/api/auth/me`; opaque 256-bit session tokens
    stored as SHA-256, bcryptjs cost 12, idle and absolute session expiry, DB-backed login/register
    rate limits, CSRF double-submit cookie + `Origin`/`Referer` check, `HttpOnly; SameSite=Lax`
    cookies (`Secure` in production).
  - Public event browsing: list with search and Jalali/ISO date filters, pagination, event detail.
  - Seat holds: atomic single-transaction claim (`BEGIN IMMEDIATE` + conditional update + partial
    unique index), hold TTL, 30 s expiry sweep plus lazy expiry, per-user hold limit and max seats
    per hold; accessible seat-map grid (roving tabindex, keyboard navigation, Persian hints).
  - Checkout (one order per hold, idempotent) and order list/detail endpoints.
  - Simulated payment gateway: single-use payment attempts, test-card outcomes (success, decline,
    timeout), `Idempotency-Key` with request hash and stored response, server-side amounts, payment
    timeout; simulated refunds recorded when an admin cancels an event with paid orders.
  - Tickets: unique 24-character codes, per-user list/detail, refunded status with refund amount.
  - Admin panel: events list/create/edit/cancel and reservations view; student accounts get 403.
    Admin accounts are created only by the seed CLI (no admin self-sign-up).
  - Persian RTL UI: `<html lang="fa" dir="rtl">`, self-hosted subset fonts (Lalezar, Vazirmatn
    arabic), Persian digits, Jalali date/time display (`Intl` `fa-IR-u-ca-persian` with
    `jalaali-js` fallback, `Asia/Tehran`), CSS logical properties, design tokens.
  - Accessibility: skip link, landmarks, error summary, live-region countdown, keyboard-only
    browse-to-ticket and admin flows, axe 0 serious/critical.
  - Production serving: Express serves the built SPA from `src/web/dist` when
    `NODE_ENV=production`, brotli/gzip compression, immutable hashed assets / `no-cache` HTML,
    strict CSP and security headers, HSTS in production, `Cache-Control: no-store` on `/api/*`,
    `GET /api/health`.
  - Data layer: SQLite via `node:sqlite` (`DatabaseSync`), WAL mode, schema v1 (`db/schema.sql`),
    invariants CLI I1–I5 (`npm run invariants`), seed CLI with idempotent admin upsert and
    local-dev-only demo data.
  - CI (`.github/workflows/ci.yml`, least-privilege, no secrets): Verify (typecheck, 699 Vitest
    tests, build, bundle-size budget + dist secret scan, check-size unit tests, requirements
    traceability), Audit (`npm audit --omit=dev --audit-level=high`), E2E (Playwright Chromium),
    Lighthouse mobile budgets (non-blocking by recorded decision).

**Changed**
- Stage 6 fix round (`2b45def`, merged `92c8539`; evidence `a4350e9`):
  - CI hardening: all 12 actions pinned to full commit SHAs (SEC-02); the blocking production
    dependency audit moved into its own `audit` job so an advisory does not skip E2E (SEC-09);
    bundle-size/secret-scan self-tests run in `verify` (SEC-10); `e2e` depends on `verify` only.
  - Event detail: server-inlined `#event-preload` JSON block (`<script type="application/json">`,
    `<`/`>`/`&`/U+2028/U+2029 escaped, HTML-escaped attribute, public published-event data only) on
    `/events/<uuid>`; the client reads and validates it and seeds the query cache at boot.
  - Compression/caching: `Vary: Accept-Encoding` on 304 responses and every compressible-MIME
    response (SEC-01).
  - Logging: `cardholder*` keys and values added to the redaction deny-list (SEC-03).
  - Fonts re-subset to Arabic ranges (Lalezar 36,000 B, Vazirmatn-arabic 41,964 B) and
    `favicon.svg` added.
  - Persian keyboard hints on the seat map; permission-matrix admin-caller coverage (SEC-04).
- Final build: initial JS 129.1 KB gz (budget 250 KB); Lighthouse mobile Performance 100 /
  Accessibility 100 on `/`, `/login`, `/register`, `/events/<id>`; API p95 at 50 connections:
  reads 36.4 ms (≤ 300), writes 123.0 ms (≤ 500).

**Fixed**
- DEF-01 event-detail mobile LCP: 2,658 ms → **760 ms** (budget ≤ 2,500 ms) via inline preload
  plus query-cache seeding; the route no longer fetches `GET /api/events/<id>`, a Latin font
  subset, or `/favicon.ico` on first load.
- SEC-01 (missing `Vary` on 304), SEC-02 (mutable action tags), SEC-03 (`cardholderName` not
  redacted), SEC-04 (permission-matrix test claim + admin-caller gaps), SEC-09 (`e2e` skipped when
  audit failed), SEC-10 (check-size self-tests not run in CI).
- Concurrency/idempotency test coverage extended (overlapping multi-seat holds, 20 parallel
  confirms with distinct keys, same key ×20); no product defect found.

## Migration / config notes (names only, no secret values)

- **Schema / migration:** none in this release. `db/schema.sql` is schema version 1
  (`SCHEMA_VERSION = 1`, `src/api/db/schema.ts`), applied idempotently (`IF NOT EXISTS`) at API
  start and by the seed CLI. There is no migration runner and no schema-version table; a fresh
  `DATABASE_PATH` is created automatically on first start or seed.
- **Runtime:** Node 24 or newer (`engines.node >= 24`; uses `node:sqlite` and
  `process.loadEnvFile`; verified on Node v24.21.0). Use a full `npm ci` (not `--omit=dev`):
  `npm start` and `npm run build` rely on devDependencies (`tsx`, `typescript`, `vite`).
- **Build:** `npm run build` (API typecheck + Vite build into `src/web/dist`).
- **Production start:** `npm start` (runs `tsx src/api/server.ts` via the API workspace script) with
  `NODE_ENV=production`; the server then serves the built SPA from `src/web/dist` and the API on
  `PORT`.
- **Admin seed:** `npm run seed` (`tsx db/seed.ts`) with `ADMIN_EMAIL` and `ADMIN_PASSWORD` supplied
  through the environment at seed time only; it applies the schema and idempotently upserts one
  admin. Do not leave those variables configured for runtime.
- **Invariants check:** `npm run invariants` with `DATABASE_PATH` pointing at the database to check
  (exit 0 clean, exit 1 on violations).
- **Environment variable names** (from `.env.example`; values server-side only, never committed —
  `.env` is gitignored and a root `.env` is loaded by the server/seed if present, process env wins):
  `PORT`, `NODE_ENV`, `DATABASE_PATH`, `APP_ORIGIN`, `TRUST_PROXY`, `HOLD_TTL_SECONDS`,
  `PAYMENT_TIMEOUT_SECONDS`, `HOLD_LIMIT`, `MAX_SEATS_PER_HOLD`, `IDEMPOTENCY_TTL_HOURS`,
  `SESSION_ABSOLUTE_HOURS`, `SESSION_IDLE_HOURS`, `LOGIN_MAX_FAILS`, `LOGIN_WINDOW_MINUTES`,
  `IP_MAX_AUTH_PER_WINDOW`. Seed-only: `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEED_DEMO`,
  `DEMO_STUDENT_PASSWORD`.
- `NODE_ENV=production` enables Secure cookies, HSTS and SPA serving. Set `APP_ORIGIN` to the public
  HTTPS origin (it is compared against request `Origin`/`Referer` for CSRF). The app does not
  terminate TLS: run it behind an HTTPS terminator/reverse proxy.
- `TRUST_PROXY`: set to the **exact hop count** (e.g. a single trusted reverse proxy) only when
  behind a trusted proxy; never set it to `true` on a public deployment. Unset means disabled.
- **Demo seed in production:** never run the development demo seed against a public deployment —
  set `SEED_DEMO` to the off value (`0`) and/or `NODE_ENV=production` so the demo student and demo
  events are skipped. `DEMO_STUDENT_PASSWORD` is local-dev only.
- `DATABASE_PATH`: SQLite file, resolved relative to the repo root when relative; default
  `db/data/app.db` (gitignored). WAL mode creates `-wal`/`-shm` sidecar files while running — back
  up/restore all files together or snapshot with `VACUUM INTO`.
- Lighthouse CI stays non-blocking (`continue-on-error`) by recorded decision.

## Rollback plan

- **Summary:** nothing is deployed yet, so the first deploy has no previous release — rollback is to
  stop the new service and leave the existing system untouched. For later releases: record the
  exact release SHA, keep the previous artifact (or rebuild it from the previous SHA with
  `npm ci && npm run build`) and a SQLite snapshot plus the env var names; rollback is: stop the new
  process, restore the previous build, and restore the DB snapshot only if the schema or data
  changed (this release has no migration — schema v1). Verify `GET /api/health`, the smoke URLs and
  `npm run invariants`, and record the outcome. There is no automatic rollback: the human release
  owner decides (triggers: health/smoke failure, full-flow failure, sustained 5xx, invariant
  violation, security incident). Target ≤ 15 minutes. Restoring a snapshot discards data written
  after the deploy, including tickets issued in that window.
- Full procedure, pre-deploy capture list, triggers and limits:
  [docs/release/rollback-plan.md](./rollback-plan.md).

## Known issues

- **Firefox/WebKit smoke not run** — E2E runs Playwright Chromium only; the Firefox/WebKit smoke
  projects are opt-in (`E2E_SMOKE=1`) and those browsers were not installed. "Latest 2 browsers"
  is verified on Chromium only.
- **Manual screen-reader pass not done** (NVDA/VoiceOver).
- **26 axe "incomplete" (needs-review) items not adjudicated**; the 25 scans reported 0
  serious/critical and 0 moderate/minor.
- **Register burst p95 ~13.3 s** — informational (bcrypt cost 12); not the 50-user read/write NFR
  scenario, which passes (reads p95 36.4 ms, writes p95 123.0 ms).
- **`/login` and `/register` still fetch `Vazirmatn-latin.woff2` (~35 KB)** — informational; both
  routes pass LCP (~759 / 756 ms).
- **Gateway expiry hint shows Latin digits «12/34»** — documented triage; the rest of the UI uses
  Persian digits.
- **Simulated payment gateway only** — last-4 and outcome records, no real money; must not be used
  with a real PSP (SEC-11).
- **Single admin account, no MFA** (SEC-12); admin accounts exist only via the seed CLI.
- **No monitoring/alerting pipeline** — JSON logs on stdout/stderr only; rollback triggers must be
  watched manually / via reverse-proxy logs.
- **SQLite single-writer / single process** — no horizontal scaling (ADR 0002).
- **No generic rate limit** on non-auth writes or public reads beyond `HOLD_LIMIT`, seat bounds and
  auth IP limits (SEC-06); public event reads (API and `/events/<uuid>` HTML preload) run the
  lazy-expiry write transaction.
- **bcrypt 72-byte truncation** (SEC-05): passwords are accepted up to 128 characters but only the
  first 72 bytes are significant.
- **TRUST_PROXY is operational** (SEC-07): misconfiguration (e.g. `true` or a wrong hop count)
  breaks client-IP rate limiting; real TLS terminator, Secure cookie acceptance and HSTS behaviour
  were verified as headers/cookie flags over HTTP locally, not against a live HTTPS terminator.
- **Performance measured with Lighthouse simulated throttling only**; the human mid-range-phone
  walkthrough on `/` and `/events/<id>` (G4 condition) and a real-device CDP-throttled LCP remain
  open checks.
- **Minor carried notes:** RTL select chevron direction; `.tabs` `overflow-x` focus-halo edge;
  `SEAT_IN_USE` unreachable via the frozen `EventUpdateRequest`; N+1 `loadSeatLabels`.
- **Version metadata:** `package.json` still declares `0.0.0` (no `v0.1.0` bump).
