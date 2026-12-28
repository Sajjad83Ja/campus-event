# Release checklist — Campus Event

- **Status: RELEASE APPROVED (G4, G5, G6 — 2026-12-28) — NOTHING IS DEPLOYED.** The deployment
  target machine and domain are **NOT yet named or approved** (deploy itself is NOT approved). No
  deploy command (boxd or otherwise) has been run, no tag or release exists.
- Release: `0.0.0` (real `package.json` version; planned label "v0.1.0" differs — see
  `docs/release/release-notes.md`). Date: 2026-12-28.
- Companion documents: [release-notes.md](./release-notes.md),
  [rollback-plan.md](./rollback-plan.md).

## Pre-deploy checklist

All items must be ticked by the human / orchestrator before any deploy starts.

- [x] **G6 approved**: the human release owner explicitly approved the release — G6 APPROVED by
  Sajjad (via AskUserQuestion), 2026-12-28 (`specs/001/gates/G6-packet.md`); writers do not approve
  their own work.
- [ ] **Explicit human approval for the deployment target**: a named machine and a named domain
  are approved for this deploy. Target machine: **NOT YET NAMED/APPROVED**. Target domain:
  **NOT YET NAMED/APPROVED**. (Separate approval is still needed for destroy, billing, sharing or
  API-key actions.)
- [ ] **Release SHA fixed** — record the exact 40-character commit SHA being released; deploy only
  from it.
- [x] **Clean CI green on the release SHA** — all jobs green: Verify, Audit, E2E (Playwright
  Chromium); Lighthouse is non-blocking by recorded decision. Release SHA **`54afb6b`**: GitHub
  Actions run **`52340872900`** on `54afb6b` — all 4 jobs SUCCESS (earlier green runs: `52336103942`
  on `a4350e9`, `52339494972` on `a593985`). If a later commit is chosen as the release SHA, confirm
  a green run on that exact SHA before proceeding. Note: commits after `54afb6b` are Stage 8 docs
  only (README, CHANGELOG, docs/**), no product code.
- [ ] **Build from clean install** — on the release SHA: `npm ci` (full install; includes
  devDependencies) then `npm run build` → exit 0. `src/web/dist` contains the built SPA (final build
  of this release: `assets/index-C_SSPj1Z.js`, `assets/index-7zm5p0nQ.css`). No hand-edited dist.
- [ ] **DB snapshot / backup** — first deploy: confirm the target `DATABASE_PATH` is fresh (no
  existing database to preserve) or snapshot the existing DB first. Later releases: copy the DB
  file plus any `-wal`/`-shm` sidecars after stopping the service, or take a `VACUUM INTO` snapshot
  (`docs/release/rollback-plan.md` §3), and verify it with `DATABASE_PATH=<snapshot> npm run
  invariants` (exit 0).
- [ ] **Env var names set server-side** (restricted-permission env file or secret store; never in
  the repo, chat or logs): `NODE_ENV` = production, `PORT`, `DATABASE_PATH`, `APP_ORIGIN` = the
  public HTTPS origin, `TRUST_PROXY` = the exact hop count only if behind a trusted reverse proxy
  (leave unset otherwise; never `true`), and any optional overrides from the full list below.
- [ ] **Node 24+** installed on the target (`engines.node >= 24`).
- [ ] **Seed admin via CLI with env vars at seed time only** — supply `ADMIN_EMAIL` and
  `ADMIN_PASSWORD` only for the `npm run seed` invocation, with `NODE_ENV=production` and
  `SEED_DEMO=0` so no demo student/events are created; never run the demo seed in production; unset
  the seed variables afterwards. Confirm the seed output says the demo data was skipped and shows
  one admin.
- [ ] **HTTPS/TLS terminator** in place in front of the app port (reverse proxy or platform HTTPS);
  `NODE_ENV=production` so `Secure` cookies and HSTS are emitted; `APP_ORIGIN` matches the public
  HTTPS origin (CSRF origin check); `TRUST_PROXY` matches the actual proxy hop count.
- [ ] **Rollback reviewed** — `docs/release/rollback-plan.md` read; rollback decider (human release
  owner) named; previous system kept untouched (first deploy has no previous release); previous
  artifact / snapshot (for later releases) available; rollback decision point scheduled (after
  post-deploy smoke + invariants, e.g. within 30 minutes).

**Env var names** (values server-side only; `.env.example` lists defaults):

- Runtime: `PORT`, `NODE_ENV`, `DATABASE_PATH`, `APP_ORIGIN`, `TRUST_PROXY`,
  `HOLD_TTL_SECONDS`, `PAYMENT_TIMEOUT_SECONDS`, `IDEMPOTENCY_TTL_HOURS`, `HOLD_LIMIT`,
  `MAX_SEATS_PER_HOLD`, `SESSION_ABSOLUTE_HOURS`, `SESSION_IDLE_HOURS`, `LOGIN_MAX_FAILS`,
  `LOGIN_WINDOW_MINUTES`, `IP_MAX_AUTH_PER_WINDOW`.
- Seed-only (do not leave set for runtime): `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEED_DEMO`,
  `DEMO_STUDENT_PASSWORD` (local dev only).

## Deploy steps (generic — run only after G6 + explicit approval for the named machine/domain)

1. On the approved target, obtain the release SHA (checkout or copy the tree from the release
   artifact). Verify the SHA. Do not deploy an unreviewed commit.
2. Install dependencies and build: `npm ci` (full, not `--omit=dev`) then `npm run build` → exit 0.
3. Configure the environment server-side: `NODE_ENV=production`, `PORT`, `DATABASE_PATH` (dedicated
   path; default `db/data/app.db` is gitignored), `APP_ORIGIN=https://<approved-domain>`,
   `TRUST_PROXY` = exact hop count if behind a trusted proxy, plus optional TTL/limit variables.
   Do not configure `ADMIN_EMAIL` / `ADMIN_PASSWORD` for runtime.
4. Seed the admin once via the CLI with env vars at seed time only:
   `NODE_ENV=production SEED_DEMO=0 ADMIN_EMAIL=<set> ADMIN_PASSWORD=<set> DATABASE_PATH=<path> npm run seed`
   → exit 0, demo data skipped, one admin. Unset the seed variables. Never print the password.
5. Start the service: `npm start` under the process supervisor (or the approved service unit). Put
   the approved HTTPS terminator / reverse proxy in front, forwarding to `PORT`.
6. Run the post-deploy verification below on the public HTTPS URL, and record: live URL, deployed
   SHA, timestamp, smoke results, env var names (no values), rollback decision point.

## Post-deploy verification

- [ ] `GET https://<domain>/api/health` → `200` with `{"status":"ok","time":"…Z"}`.
- [ ] `GET https://<domain>/` → `200`; `GET /login` → `200`; `GET /register` → `200` (SPA shell,
  CSP header present).
- [ ] One `/events/<uuid>` for a published event (created via the admin UI/API — not a demo seed on
  a production deployment) → `200`, and the HTML contains the `#event-preload` block with that
  event's JSON (e.g. `curl -fsS https://<domain>/events/<uuid> | grep -c 'id="event-preload"'` → 1).
- [ ] One full flow on the live URL: register/login → open event → select seat → hold → checkout →
  pay with a simulated test card → ticket visible in `/tickets`.
- [ ] `DATABASE_PATH=<deployed DB path> npm run invariants` on the target → exit 0,
  `invariants: OK — 0 violations (I1–I5)`. Make sure `DATABASE_PATH` points at the deployed DB — a
  missing DB or one without the schema prints clean with exit 0 (vacuous pass).
- [ ] Headers/cookies over HTTPS: `Content-Security-Policy`, `Strict-Transport-Security`,
  `Cache-Control: no-store` on `/api/*`, no `x-powered-by`; login `Set-Cookie` for `sid` has
  `HttpOnly; SameSite=Lax; Secure`.
- [ ] Server logs (stdout/stderr JSON + reverse-proxy logs) show no repeating errors during the
  observation window.
- [ ] Rollback decision point: human release owner confirms go / rollback after smoke + invariants
  and the observation window (suggested 30 minutes).

## Rollback steps (summary — full procedure in `docs/release/rollback-plan.md`)

- **First deploy:** stop the new Campus Event process/service, confirm the port is free and the
  existing system is untouched; leave the new DB file for diagnosis. There is no previous release
  to restore.
- **Later releases:** human release owner decides (triggers: health/smoke failure, full-flow
  failure, sustained 5xx, `npm run invariants` exit 1, security incident). Stop the new process →
  keep the post-deploy DB/logs aside → restore the previous release SHA/artifact (rebuild with
  `npm ci && npm run build` if needed) → restore the DB snapshot only if the schema or data
  changed (this release has no migration, schema v1) → verify `/api/health`, `/`, `/login`,
  `/register`, one `/events/<uuid>`, and `npm run invariants` → record the outcome. Max 2 attempts,
  then escalate. Target ≤ 15 minutes. Restoring a snapshot discards data written after deploy,
  including tickets issued in that window.
- Details, snapshot commands, triggers and limits: [rollback-plan.md](./rollback-plan.md).
