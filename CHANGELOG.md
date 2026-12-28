# Changelog

All notable changes to Campus Event are recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). The version numbers in the `package.json` files
(root, `src/api`, `src/web`) are the source of truth for the released version.

> **Status of 0.0.0:** release approved at gate G6 (2026-12-28), **not deployed** — no target
> machine or domain is approved. `54afb6b` is the proposed release SHA (green CI run
> `52340872900`). The full release record, including configuration notes and known issues, is
> [`docs/release/release-notes.md`](docs/release/release-notes.md); the rollback procedure is
> [`docs/release/rollback-plan.md`](docs/release/rollback-plan.md).

## [Unreleased]

Nothing yet. Stage 8 (operate) adds documentation only: this changelog, the root `README.md`,
`docs/architecture/overview.md`, `docs/api/reference.md` and the help guides under `docs/help/`.
The release itself is unchanged from `54afb6b`.

## [0.0.0] — 2026-12-28

First release: the complete Persian RTL campus event ticket-booking product (student and admin).
There are no earlier releases to migrate from. There was no schema migration in this release
(`db/schema.sql` is schema version 1 and is applied idempotently at API start and by the seed CLI).

### Added

- **Accounts and sessions** — student registration, login, logout and `GET /api/auth/me`; opaque
  256-bit session tokens stored only as SHA-256, bcryptjs cost 12, idle and absolute session
  expiry, DB-backed login/register rate limits, CSRF double-submit cookie plus `Origin`/`Referer`
  check, `HttpOnly; SameSite=Lax` cookies (`Secure` in production). Admin accounts are created
  only by the seed CLI; there is no admin self-sign-up.
- **Event browsing** — public event list with search, Jalali/ISO date filters and pagination;
  event detail page.
- **Seat holds** — atomic single-transaction seat claim, hold TTL (default 10 minutes), a 30 s
  expiry sweep plus lazy expiry, per-user hold limit and a maximum of seats per hold; accessible
  seat-map grid with roving tabindex, keyboard navigation and Persian hints.
- **Checkout and orders** — one order per hold (idempotent), order list and detail endpoints.
- **Simulated payment gateway** — single-use payment attempts, test-card outcomes (success,
  decline, timeout), `Idempotency-Key` with request hash and stored response, server-side amount
  snapshot, payment timeout; simulated refunds recorded when an admin cancels an event with paid
  orders.
- **Tickets** — unique 24-character codes, per-user list and detail, refunded status with refund
  amount.
- **Admin panel** — event list, create, edit, cancel and a read-only reservations view; student
  accounts receive 403.
- **Persian RTL UI** — `<html lang="fa" dir="rtl">`, self-hosted subset fonts (Lalezar,
  Vazirmatn), Persian digits, Jalali date/time display (`Asia/Tehran`), CSS logical properties,
  design tokens. Accessibility: skip link, landmarks, error summary, live-region countdown,
  keyboard-only browse-to-ticket and admin flows.
- **Production serving** — in `NODE_ENV=production` Express serves the built SPA from
  `src/web/dist` on the same origin, with brotli/gzip compression, immutable hashed assets,
  strict CSP and security headers, HSTS in production, `Cache-Control: no-store` on `/api/*`
  and `GET /api/health`.
- **Data layer** — SQLite via `node:sqlite` (`DatabaseSync`), WAL mode, schema v1
  (`db/schema.sql`), invariants CLI I1–I5 (`npm run invariants`), seed CLI with idempotent admin
  upsert and local-development-only demo data.
- **CI** — `.github/workflows/ci.yml` (least privilege, no secrets): Verify (typecheck, 699
  Vitest tests, build, bundle-size budget + dist secret scan, check-size self-tests, requirements
  traceability), Audit (`npm audit --omit=dev --audit-level=high`), E2E (Playwright Chromium),
  Lighthouse mobile budgets (non-blocking by recorded decision).
- **Documentation** — root `README.md`, this changelog, architecture overview, API reference,
  student and admin help guides, release notes, release checklist, rollback plan, security
  review, threat-model review and ADRs 0001–0006.

### Changed

- **Stage 6 fix round** (`2b45def`, merged in `92c8539`; evidence `a4350e9`):
  - CI hardening: all 12 actions pinned to full commit SHAs (SEC-02); the blocking production
    dependency audit moved into its own `audit` job so an advisory does not skip E2E (SEC-09);
    bundle-size/secret-scan self-tests run in `verify` (SEC-10); `e2e` depends on `verify` only.
  - Event detail: the server inlines a `#event-preload` JSON block
    (`<script type="application/json" id="event-preload">`) on `/events/<uuid>` — public
    published-event data only, `<`/`>`/`&`/U+2028/U+2029 escaped, attribute HTML-escaped. The
    client reads and validates it and seeds the query cache at boot.
  - Compression and caching: `Vary: Accept-Encoding` on 304 responses and every compressible-MIME
    response (SEC-01).
  - Logging: `cardholder*` keys and values added to the redaction deny-list (SEC-03).
  - Fonts re-subset to Arabic ranges (Lalezar 36,000 B, Vazirmatn-arabic 41,964 B); `favicon.svg`
    added; Persian keyboard hints on the seat map; permission-matrix admin-caller coverage
    (SEC-04).
- **Final build (`a4350e9`)** — initial JS 129.1 KB gz (budget 250 KB); Lighthouse mobile
  Performance 100 / Accessibility 100 on `/`, `/login`, `/register` and `/events/<id>`; API p95 at
  50 connections: reads 36.4 ms (≤ 300), writes 123.0 ms (≤ 500).
- **Release preparation (`54afb6b`)** — release notes, checklist, rollback plan and the traceable
  release record; documentation and gate records only, no product change since `b13ce7a` (the
  build-stage tip).

### Fixed

- **DEF-01** — event-detail mobile LCP on `/events/<uuid>`: 2,658 ms → **760 ms** (budget
  ≤ 2,500 ms) via the inline preload plus query-cache seeding; the route no longer fetches
  `GET /api/events/<id>`, a Latin font subset or `/favicon.ico` on first load.
- **SEC-01** — missing `Vary: Accept-Encoding` on 304 responses.
- **SEC-02** — mutable action tags in CI; all actions now pinned to full commit SHAs.
- **SEC-03** — `cardholderName` was not redacted in logs.
- **SEC-04** — permission-matrix test claim and admin-caller coverage gaps.
- **SEC-09** — `e2e` job was skipped when the audit failed; audit moved to its own job.
- **SEC-10** — check-size self-tests were not run in CI.
- Concurrency/idempotency test coverage extended (overlapping multi-seat holds, 20 parallel
  confirms with distinct keys, same key ×20); no product defect found.

### Security

- Security review at gate G5: **no Critical or High findings**; no `SEC-*.md` defect files.
- Fixed and retested: SEC-01, SEC-02, SEC-03, SEC-04, SEC-09, SEC-10 (see Fixed).
- Accepted as informational, with deployment notes: **SEC-05** bcrypt 72-byte truncation,
  **SEC-06** no generic write rate limit, **SEC-07** `TRUST_PROXY` is operational,
  **SEC-08** demo student gated to non-production / `SEED_DEMO`, **SEC-11** last-4-only outcome
  in the simulated gateway (must not be used with a real payment provider), **SEC-12** single
  admin account without MFA.
- Deployment conditions (G5): set `TRUST_PROXY` to the exact hop count only behind a trusted
  proxy (never `true`); set `SEED_DEMO=0` and never run the demo seed on a public deployment;
  supply `ADMIN_EMAIL`/`ADMIN_PASSWORD` through the environment at seed time only; Lighthouse CI
  stays non-blocking by recorded decision.
- Dependency audit (`npm audit --omit=dev --audit-level=high`) clean at release time; secret scan
  of the built dist: 24 files, 0 findings.

### Known issues

Open items at release 0.0.0 are listed in
[`docs/release/release-notes.md` § Known issues](docs/release/release-notes.md#known-issues) —
among them: Chromium-only E2E (Firefox/WebKit smoke not run), no manual screen-reader pass,
26 axe "incomplete" items not adjudicated, register burst p95 ≈ 13.3 s (informational), the
gateway expiry hint showing Latin digits `12/34`, simulated gateway only, single admin without
MFA, no monitoring/alerting pipeline, SQLite single-writer, no generic write rate limit,
bcrypt 72-byte truncation, `TRUST_PROXY` as an operational responsibility, Lighthouse simulated
throttling only, and version metadata still at `0.0.0`.

[Unreleased]: CHANGELOG.md#unreleased
[0.0.0]: CHANGELOG.md#000--2026-12-28
