# Campus Event — Persian RTL campus event ticket booking

A complete, self-contained web application for a college campus: students browse events, pick
seats on an interactive seat map, hold them for a short window, pay through a **simulated**
card gateway, and receive a ticket. Organisers (admins) create, edit and cancel events and review
reservations. The whole UI is Persian and right-to-left (`<html lang="fa" dir="rtl">`).

> **Status: `0.0.0` — release approved (G6), NOT deployed.** All six gates (G1–G6) are approved;
> the release SHA is `54afb6b` (green CI run `52340872900`). No deployment target machine or
> domain has been named or approved, and nothing has been deployed. See
> [`docs/release/release-notes.md`](docs/release/release-notes.md) and
> [`docs/release/release-checklist.md`](docs/release/release-checklist.md).

## Features

- **Accounts and sessions** — student registration, login/logout, `/api/auth/me`; opaque session
  tokens (only a SHA-256 hash is stored), idle and absolute expiry, CSRF double-submit cookie,
  DB-backed login/register rate limits. Admins exist only via the seed CLI (no admin sign-up).
- **Event browsing** — search, Jalali/ISO date filters, pagination, event detail page.
- **Seat holds** — atomic single-transaction claim (no double-booking under concurrency), hold
  TTL (default 10 min), per-user hold limit, max seats per hold, accessible seat-map grid
  (keyboard navigation with roving tabindex and Persian hints).
- **Checkout and simulated payment** — one order per hold; single-use payment attempts; test-card
  outcomes (success, declined, timeout); `Idempotency-Key` on payment confirmation; server-side
  amount snapshot; simulated refunds when an admin cancels an event.
- **Tickets** — unique 24-character codes, per-user list and detail, refunded state.
- **Admin panel** — event list/create/edit/cancel and a read-only reservations view.
- **Persian RTL UI** — self-hosted subset fonts, Persian digits, Jalali dates (`Asia/Tehran`),
  CSS logical properties, design tokens; axe 0 serious/critical.
- **Production serving** — Express serves the built SPA on the same origin, brotli/gzip
  compression, strict CSP and security headers, HSTS in production, `Cache-Control: no-store` on
  `/api/*`, `GET /api/health`.

## Tech stack

| Layer | Choice |
|---|---|
| Web (`src/web`) | React 19, Vite 8, TanStack Query 5, react-router 7, `jalaali-js` |
| API (`src/api`) | Express 5, `node:sqlite` (`DatabaseSync`), zod 4, bcryptjs (cost 12) |
| Shared (`src/shared`) | enums, error codes, validation schemas, formatting helpers |
| Data | SQLite (WAL) — schema in `db/schema.sql` (schema version 1, 11 tables) |
| Tests | Vitest 5 (unit/integration/a11y), Playwright 1.66 (Chromium E2E) |
| Tooling | TypeScript 5.9, tsx, Lighthouse 13.9, autocannon 9; npm workspaces |

## Requirements

- **Node.js 24 or newer** (`engines.node >= 24`; uses `node:sqlite` and `process.loadEnvFile`).
- npm (ships with Node). Windows, macOS and Linux are all supported.
- Use a **full** `npm ci` — `npm start` and `npm run build` rely on devDependencies (`tsx`,
  `typescript`, `vite`).

## Quick start

```bash
npm ci
cp .env.example .env        # adjust values; never commit real secrets (.env is gitignored)
```

Seed the admin account (schema is applied automatically; the seed is idempotent). Supply the
admin credentials **through the environment at seed time only** — never in the repo, chat or logs:

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='<choose a strong password>' npm run seed
```

The seed never prints the password or its hash. In development it also inserts demo data
(one student account and three demo events); set `SEED_DEMO=0` to skip the demo data — and never
run the demo seed against a public deployment.

**Development** (two terminals — the API on `:3001`, Vite on `:5173` with `/api` proxied to `:3001`):

```bash
npm run dev                                # API: tsx watch on http://localhost:3001
npm run dev --workspace @campus-event/web  # SPA: http://localhost:5173
```

Open <http://localhost:5173>. Keep `APP_ORIGIN=http://localhost:5173` in `.env` for development.

**Production build and local start** (single origin on `PORT`, default `3001`):

```bash
npm run build                              # API typecheck + Vite build into src/web/dist
NODE_ENV=production npm start              # serves the SPA and /api on http://localhost:3001
```

In production set `APP_ORIGIN` to the public HTTPS origin (it is compared against `Origin` /
`Referer` for CSRF). The app does not terminate TLS — run it behind an HTTPS reverse proxy, and
set `TRUST_PROXY` to the exact hop count only when behind a trusted proxy (never `true`).

## Configuration (`.env.example`)

All variables are optional; defaults are shown. Values are server-side only.

| Variable | Purpose | Default |
|---|---|---|
| `PORT` | API / production server port | `3001` |
| `NODE_ENV` | `production` enables Secure cookies, HSTS and SPA serving | `development` |
| `DATABASE_PATH` | SQLite file (relative to the repo root; `db/data/` is gitignored) | `db/data/app.db` |
| `APP_ORIGIN` | Origin checked on state-changing requests (CSRF) | `http://localhost:5173` (dev) |
| `TRUST_PROXY` | Exact proxy hop count behind a reverse proxy; unset = disabled | unset |
| `HOLD_TTL_SECONDS` | Seat hold lifetime | `600` |
| `PAYMENT_TIMEOUT_SECONDS` | Simulated gateway timeout | `120` |
| `HOLD_LIMIT` | Max concurrent active holds per user | `3` |
| `MAX_SEATS_PER_HOLD` | Max seats in one hold | `6` |
| `IDEMPOTENCY_TTL_HOURS` | Retention of stored idempotent responses | `24` |
| `SESSION_ABSOLUTE_HOURS` | Session absolute lifetime | `12` |
| `SESSION_IDLE_HOURS` | Session idle timeout | `2` |
| `LOGIN_MAX_FAILS` | Failed logins per email before lockout | `5` |
| `LOGIN_WINDOW_MINUTES` | Lockout window | `15` |
| `IP_MAX_AUTH_PER_WINDOW` | Auth attempts per IP per window | `20` |
| `ADMIN_EMAIL` | Admin email — **seed only** | empty |
| `ADMIN_PASSWORD` | Admin password — **seed only** | empty |

Seed-only variables read by `db/seed.ts` and **not** listed in `.env.example`:
`SEED_DEMO` (set `0` to skip demo data) and `DEMO_STUDENT_PASSWORD` (local development only).

## Test cards (simulated gateway)

The payment gateway is simulated; no money moves. Any expiry date in the future (e.g. `12/34`)
and any 2–4 digit CVV (e.g. `123`) are accepted.

| Card number | Outcome |
|---|---|
| `4242 4242 4242 4242` | success — ticket issued |
| `4000 0000 0000 0002` | declined |
| `4000 0000 0000 9995` | timeout (gateway does not answer) |
| any other number | declined |

Only the last 4 digits and the outcome are stored; no full card data is persisted or logged.
The gateway page also has "fill" buttons for each test card.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | API in watch mode (port `3001`) |
| `npm run dev --workspace @campus-event/web` | Vite dev server for the SPA (port `5173`) |
| `npm run build` | API typecheck + Vite production build (`src/web/dist`) |
| `npm start` | Run the API server (`tsx server.ts`); with `NODE_ENV=production` it also serves the SPA |
| `npm run seed` | Apply schema and upsert the admin account; optional local demo data |
| `npm test` | Vitest: unit, integration and a11y suites (`vitest run`) |
| `npm run typecheck` | TypeScript checks for both workspaces |
| `npm run e2e` | Playwright E2E (Chromium; Firefox/WebKit are opt-in via `E2E_SMOKE=1`) |
| `npm run invariants` | Data-integrity invariants I1–I5 against `DATABASE_PATH` (exit 0/1) |
| `npm run size` | Bundle-size budget check + dist secret scan |
| `npm run perf:lighthouse` | Lighthouse mobile budgets for `/`, `/login`, `/register`, `/events/<id>` |
| `npm run perf:latency` | API latency benchmark (autocannon) |
| `npm run traceability` | Requirements ↔ tests traceability report (`reports/traceability.md`) |

## Project structure

```text
campus-event/
  api/openapi.yaml            # API contract (23 operations, OpenAPI 3.1.0) — source of truth for schemas
  db/                         # schema.sql (schema v1), seed.ts, invariants.sql
  docs/                       # adr/, architecture/, api/, release/, security/, help/, ux/, runbooks/
  prototypes/                 # static HTML design prototypes (not part of the build)
  reports/                    # test-matrix, traceability, perf, e2e, security, visual-qa
  scripts/                    # traceability checker, perf/ (size, lighthouse, latency, local server)
  specs/001/                  # spec, design, tasks, threat-model, permission-matrix, gates G1–G6
  src/shared/                 # enums, error codes, validation schemas, formatting
  src/api/                    # server.ts, app.ts, config.ts, middleware/, modules/, integrations/, db/, lib/
  src/web/                    # index.html, vite.config.ts, public/ (self-hosted fonts, favicon), src/
  tests/                      # unit/, integration/, a11y/, e2e/
  .github/workflows/ci.yml    # Verify, Audit, E2E, Lighthouse (non-blocking) — least privilege, no secrets
```

## Documentation

| Document | What it covers |
|---|---|
| [`docs/release/release-notes.md`](docs/release/release-notes.md) | Release 0.0.0: added/changed/fixed, config notes, known issues |
| [`docs/release/release-checklist.md`](docs/release/release-checklist.md) | Pre-deploy checklist (G6 and release SHA ticked; target approval and all deploy steps still pending — nothing is deployed) |
| [`docs/release/rollback-plan.md`](docs/release/rollback-plan.md) | Rollback procedure, triggers and limits |
| [`docs/architecture/overview.md`](docs/architecture/overview.md) | System context, components, data model, key flows, concurrency design |
| [`docs/api/reference.md`](docs/api/reference.md) | All 23 API operations and conventions (derived from `api/openapi.yaml`) |
| [`docs/security/security-review.md`](docs/security/security-review.md) | OWASP review, findings SEC-01…SEC-12, residual risks |
| [`docs/security/threat-model-review.md`](docs/security/threat-model-review.md) | Threat-model verification |
| [`docs/adr/`](docs/adr/) | Architecture decisions 0001–0006 |
| [`docs/help/student-guide.md`](docs/help/student-guide.md) | Student user guide (plain language, Persian UI labels) |
| [`docs/help/admin-guide.md`](docs/help/admin-guide.md) | Admin user guide (plain language, Persian UI labels) |
| [`docs/runbooks/README.md`](docs/runbooks/README.md) | Operational runbooks: incident procedures, backup/restore, alerts to add |
| [`docs/ux/`](docs/ux/) | Art direction, design tokens, screen states, flows, prototypes |
| [`specs/001/`](specs/001/) | Approved specification, design, tasks, gates G1–G6 |

## Testing summary

Recorded in [`reports/test-matrix.md`](reports/test-matrix.md) and
[`reports/perf/summary.md`](reports/perf/summary.md):

- **Vitest:** 54 test files, **699 tests passed** (two sequential full runs, 0 failed/skipped).
- **E2E (Playwright, Chromium):** **29 passed** across 16 spec files (0 failed, 0 skipped).
- **Concurrency:** 6/6 double-claim/idempotency tests × 3 sequential runs, 0 anomalies; invariants
  clean afterwards.
- **Accessibility:** 25 axe scans, 0 serious/critical/moderate/minor; 26 "incomplete" items not
  adjudicated.
- **Traceability:** 58/58 requirements covered (71 test files, 804 `@R` tags).
- **Performance:** initial JS 129.1 KB gz (budget 250 KB); Lighthouse mobile Performance 100 /
  Accessibility 100 on all 4 routes (event detail LCP 760 ms); API p95 at 50 connections — reads
  36.4 ms (≤ 300), writes 123.0 ms (≤ 500).
- **CI:** `.github/workflows/ci.yml` — Verify, Audit, E2E, Lighthouse (non-blocking by decision).

## Security summary

- Security review (G5): **no Critical or High findings**. Fixed: SEC-01 (`Vary` on 304), SEC-02
  (pinned action SHAs), SEC-03 (`cardholderName` redaction), SEC-04 (permission-matrix coverage),
  SEC-09 (audit job), SEC-10 (size self-tests in CI). Accepted as Info with notes: SEC-05
  (bcrypt 72-byte truncation), SEC-06 (no generic write rate limit), SEC-07 (`TRUST_PROXY`),
  SEC-08 (demo seed gated), SEC-11 (last-4-only simulated gateway), SEC-12 (single admin, no MFA).
- **Deployment conditions (G5, not yet exercised — nothing is deployed):** set `TRUST_PROXY` to the
  exact hop count only behind a trusted proxy; set `SEED_DEMO=0` and never run the demo seed on a
  public deployment; supply `ADMIN_EMAIL`/`ADMIN_PASSWORD` via the environment at seed time only;
  Lighthouse CI stays non-blocking.
- **Simulated gateway only** — must not be pointed at a real payment provider (SEC-11).

## Known limitations

- E2E runs on **Chromium only**; Firefox/WebKit smoke was not run.
- No **manual screen-reader pass** (NVDA/VoiceOver); 26 axe "incomplete" items not adjudicated.
- **Simulated payment gateway** — no real money; single admin account without MFA.
- **No monitoring/alerting pipeline** — JSON logs to stdout/stderr only.
- **SQLite single-writer, single process** — no horizontal scaling (ADR 0002).
- No generic rate limit on non-auth writes or public reads; public event reads run the lazy-expiry
  write transaction.
- Register burst p95 ≈ 13.3 s (bcrypt cost 12) — informational; the read/write NFR scenario passes.
- `/login` and `/register` still fetch `Vazirmatn-latin.woff2` (~35 KB); the gateway expiry hint
  shows Latin digits `12/34`.
- Performance measured with Lighthouse simulated throttling only; the human mid-range-phone
  walkthrough remains open.
- No schema migration runner (schema v1 only; a fresh `DATABASE_PATH` is created automatically).
- Version metadata: all three `package.json` files declare `0.0.0` (no `v0.1.0` bump yet).

## License / ownership

Internal college project. No `LICENSE` file exists in the repository yet — add one before any
public distribution.
