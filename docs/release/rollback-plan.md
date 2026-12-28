# Rollback plan — Campus Event

- Status: **release approved (G4, G5, G6 — 2026-12-28). Nothing is deployed.** No deployment target
  machine or domain has been named or approved, and deploy itself is not approved. No deploy
  command has been run.
- Release: `0.0.0` (the version declared in root, `src/api` and `src/web` `package.json`; the
  planned label "v0.1.0" does not match `package.json` — see `docs/release/release-notes.md`).
- Date: 2026-12-28.
- Scope: how to roll back the Campus Event service (React 19 + Vite SPA served by an Express 5 API
  over `node:sqlite`) for the first deploy and for later releases.

## 1. Current state (first deploy)

- Nothing is deployed. There is no production machine, domain, DNS record, TLS certificate or
  running Campus Event process.
- The previous system stays untouched as the backup. There is no earlier Campus Event release to
  restore, so the first deploy must be additive: it must not replace, stop, modify or destroy
  anything already running on the target for the existing system.
- **First-deploy rollback = stop the new Campus Event process and leave the existing system in
  place** (also free the port and disable/remove only the new service entry the deployer created).
- The first deploy starts with a fresh `DATABASE_PATH` (new SQLite file, or a database created by
  the admin seed). There is no pre-existing data to restore. Do not delete the new database file
  after a rollback unless removal is separately approved — keep it for diagnosis.
- Removing/destroying a machine, changing billing, sharing a machine or creating/revoking API keys
  is outside this plan and needs separate explicit human approval.

## 2. How this release runs (facts from the code)

- **Node 24+ required** (`package.json` `engines.node >= 24`; uses `node:sqlite` `DatabaseSync` and
  `process.loadEnvFile`). Verified locally on Node v24.21.0.
- **Entry point:** `src/api/server.ts`, started through `tsx`:
  `npm start` → `npm run start --workspace @campus-event/api` → `tsx server.ts`.
- **Build:** `npm run build` runs API typecheck (`tsc -p tsconfig.json --noEmit`) and the web build
  (`tsc --noEmit && vite build`) which emits the SPA into `src/web/dist`. There is no compiled API
  bundle, so the deployable artifact is the repository tree at the release SHA + `node_modules`
  installed by a **full** `npm ci` (tsx, typescript and vite are devDependencies used by start and
  build) + the built `src/web/dist`.
- **What the server serves:** `/api/*` (health at `GET /api/health` → `200 {"status":"ok","time":<ISO>}`)
  and, only when `NODE_ENV=production`, the built SPA from `src/web/dist` (static files, then
  `index.html` for non-`/api` GET/HEAD; `#event-preload` inline JSON on `/events/<uuid>`). The app
  does not terminate TLS; an HTTPS terminator must sit in front of `PORT`.
- **Config:** loaded once at startup from the process environment (and `<repo>/.env` if present,
  loaded by `server.ts`; real env wins). Changing a variable requires a restart.
- **Database:** `DATABASE_PATH` (absolute, or resolved relative to the repo root — never the cwd;
  default `db/data/app.db`, which is gitignored). One process-wide synchronous connection; SQLite
  single-writer. Per-connection PRAGMAs set in `src/api/db/connection.ts`: `busy_timeout = 5000`,
  `journal_mode = WAL` (persistent in the file), `synchronous = NORMAL`, `foreign_keys = ON`.
- **Schema and migrations:** `db/schema.sql` is applied idempotently at every app start
  (`getAppDb`/`createApp` → `applySchema`) and by the seed CLI; every object uses `IF NOT EXISTS`.
  `SCHEMA_VERSION = 1` in `src/api/db/schema.ts`. **There is no migration runner and no
  schema-version table.** This release does not change schema shape — schema v1 is the initial
  schema and is identical in every build of this release — so a database written by this release
  is readable by the same release after a code-only rollback. Any future release that changes the
  schema must bump `SCHEMA_VERSION` and add forward migrations; rolling back across such a change
  requires the DB snapshot.
- **WAL files:** while the process runs, committed data can live in `<db>-wal` and `<db>-shm` next
  to the database file. Closing the last connection cleanly lets SQLite checkpoint and remove them
  (after the server was stopped and the invariants CLI closed the DB in our temp verification, only
  `app.db` remained). A stopped or killed process may leave `-wal`/`-shm`: snapshot or restore
  **all three files together**, or use `VACUUM INTO` for a single-file snapshot (below).
- **Admin:** created only by the seed CLI (`npm run seed` → `tsx db/seed.ts`) from `ADMIN_EMAIL`
  and `ADMIN_PASSWORD`; there is no admin self-sign-up. Re-running the seed with the same email and
  a different password updates the admin password; demo data is created only when `NODE_ENV` is
  not `production` and `SEED_DEMO` is not `0`/`false`.
- **Expiry sweep:** runs immediately at startup and every 30 s; it writes to the DB. It is harmless
  on the previous/next release because it only expires due holds/payment attempts.

## 3. What to capture before every deploy (release record)

Record these in the deploy record before starting anything:

1. **Release commit SHA** — the exact 40-character SHA that CI ran green on. Deploy only from it;
   never an unreviewed commit or hand-edited build output.
2. **Previous release** — the previously running SHA / artifact (or its rebuild recipe from the
   previous SHA) and the process command/service definition. Keep it available until smoke checks
   pass. For the first deploy the previous system is whatever is already running (section 1).
3. **Rebuild ability** — the SHA in the repo + `npm ci` + `npm run build`. Sanity check: `npm run
   build` exits 0 and `src/web/dist` contains the expected hashed assets (final build of this
   release: `assets/index-C_SSPj1Z.js` and `assets/index-7zm5p0nQ.css`).
4. **SQLite snapshot** (for later releases with existing data, and for this release once it is
   live). Preferred: stop the service, then copy the database file plus any sibling `-wal`/`-shm`
   files to a timestamped snapshot path. Online single-file alternative (verified on Node 24.21.0;
   the target file must not exist):

   ```bash
   node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1]); db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\"); db.close();" <DATABASE_PATH> <snapshot.db>
   ```

   Verify the snapshot before relying on it:
   `DATABASE_PATH=<snapshot.db> npm run invariants` → exit 0, `invariants: OK — 0 violations (I1–I5)`.
5. **Env var names and configuration** — names only in reports: `PORT`, `NODE_ENV`, `DATABASE_PATH`,
   `APP_ORIGIN`, `TRUST_PROXY`, `HOLD_TTL_SECONDS`, `PAYMENT_TIMEOUT_SECONDS`, `HOLD_LIMIT`,
   `MAX_SEATS_PER_HOLD`, `IDEMPOTENCY_TTL_HOURS`, `SESSION_ABSOLUTE_HOURS`, `SESSION_IDLE_HOURS`,
   `LOGIN_MAX_FAILS`, `LOGIN_WINDOW_MINUTES`, `IP_MAX_AUTH_PER_WINDOW` (plus seed-only
   `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SEED_DEMO`, `DEMO_STUDENT_PASSWORD`, which should not be needed
   at runtime). Keep a copy of the server-side env file/config used (restricted permissions, never
   in the repo, chat or logs) so a rollback can restore the exact previous configuration.
6. **Rollback decider** — the human release owner named at G6, and the rollback decision point
   (immediately after post-deploy smoke + invariants, and while observing logs afterwards).

## 4. Rollback procedure

**First deploy (no previous release):**
1. Stop the new Campus Event process (send `SIGTERM` to the API process/service; graceful shutdown
   takes at most 5 s). Disable the new service entry so it does not restart.
2. Confirm the port is free and the previous/existing system is still running and untouched.
3. Leave the new database file in place for diagnosis; record the outcome.

**Later releases:**
1. The rollback decider announces the decision and records the timestamp.
2. **Stop the new process** — `SIGTERM` to the API process (graceful shutdown ≤ 5 s); stop the
   process supervisor/service so it does not restart. Confirm the port is free.
3. **Preserve evidence** — keep the failing release's logs. If the DB will be restored, move the
   post-deploy database (and any `-wal`/`-shm`) aside as `post-deploy-<timestamp>.db*` first; never
   overwrite the pre-deploy snapshot.
4. **Restore the previous artifact** — check out/point the service at the previous release SHA;
   rebuild with `npm ci` then `npm run build` if no prebuilt copy was kept. Reuse the same
   `DATABASE_PATH` and the recorded env configuration. Start it with the same start command
   (`npm start` under the supervisor, or the previous service unit), with `NODE_ENV=production`
   and the previous `APP_ORIGIN` / `TRUST_PROXY` / `PORT`.
5. **Restore the DB snapshot only if the schema or data changed** and the old code cannot read the
   new database. For this release (schema v1, no migrations) a code-only rollback between builds
   of the same release needs no DB restore. If a restore is needed: with the process stopped,
   replace the database file and remove the current `-wal`/`-shm` sidecars, copy the snapshot in
   (preserving permissions), then start. A `VACUUM INTO` snapshot is already a single consistent file.
6. **Verify** (section 6 below). Max 2 rollback/deploy attempts, then escalate to the human owner.
7. **Record** the outcome: SHA now running, whether the DB was restored, smoke results, the data
   loss window (snapshot time → rollback time).

## 5. Rollback triggers (who decides)

The **human release owner named in the G6 approval** decides; the deployer executes. Escalate if
the owner is unreachable. Any of these triggers rollback:

- `GET /api/health` is not 200 on the public HTTPS URL (or the service is not listening).
- Any smoke URL fails: `/`, `/login`, `/register`, or a published `/events/<uuid>` (non-200, missing
  SPA shell, or missing/incorrect `#event-preload` block).
- The full hold → checkout → pay → ticket flow fails on the live URL.
- Sustained 5xx rate on API or page routes. There is no alerting pipeline: read the server's JSON
  logs on stdout/stderr and the reverse-proxy access/error logs (threshold suggested: any repeating
  5xx on health/read/write routes during the observation window, e.g. the first 30 minutes).
- `DATABASE_PATH=<deployed DB> npm run invariants` returns exit 1 (any I1–I5 violation).
- Security incident: exposed secret, auth/authorization bypass, data leak, CSP/header regression,
  broken CSRF or rate limiting.
- Login/session broken over HTTPS (Secure cookies not accepted — e.g. wrong `APP_ORIGIN`,
  `TRUST_PROXY` or TLS termination).

There is no automatic rollback mechanism; the decision point is a human check right after
post-deploy verification and during the observation window.

**Target time to roll back:** ≤ 15 minutes from the decision — first deploy: stop the process;
later releases: stop + restore previous build/snapshot (single process, single SQLite file).
Rebuilding from a SHA adds `npm ci` + build time (a few minutes).

## 6. Post-rollback verification

Run against the restored/previous system:

1. **Health:** `curl -fsS https://<domain>/api/health` → HTTP 200 with `{"status":"ok","time":"…Z"}`.
2. **Smoke URLs:**
   `curl -fsS -o /dev/null -w "%{http_code}\n" https://<domain>/` (and `/login`, `/register`) → `200`.
   One published `/events/<uuid>` → `200`; its HTML contains `id="event-preload"` before the module
   script (on the previous Campus Event build).
3. **Invariants:** `DATABASE_PATH=<deployed DB path> npm run invariants` → exit 0,
   `invariants: OK — 0 violations (I1–I5)`. Make sure `DATABASE_PATH` points at the deployed DB: a
   missing file or a file without the schema is printed as clean with exit 0 (vacuous pass).
4. **One full flow:** register/login (or existing account) → hold → checkout → simulated payment →
   ticket visible in `/tickets` (and admin sign-in if the previous release is Campus Event).
5. **Headers/cookies:** `Content-Security-Policy`, `Strict-Transport-Security` (production),
   `Cache-Control: no-store` on `/api/*`, no `x-powered-by`; login `Set-Cookie` for `sid` carries
   `HttpOnly; SameSite=Lax; Secure` in production.
6. **Logs:** no repeating errors during the verification window.

## 7. What rollback does NOT cover

- **Data written after deploy is lost if the DB snapshot is restored.** That includes new
  users/sessions, holds, orders, payment attempts, **tickets issued after the deploy**, admin event
  edits and login-attempt rows created since the snapshot. There is no replay; the post-deploy DB
  file is kept only for manual reconciliation. (A code-only rollback that keeps the current DB
  loses nothing, but is only safe when the schema is compatible — true within this release's
  schema v1.)
- **Env/config, DNS, TLS certificates and reverse-proxy rules** are not reverted automatically;
  restore them from the recorded configuration if the failing deploy changed them.
- **The existing/previous system is never destroyed by a rollback.** Removing or destroying a new
  machine, changing billing or sharing a machine needs separate explicit human approval.
- **No external side effects to undo:** the payment gateway is simulated (records only), and there
  is no real email/SMS delivery.
- **Logs and the audit trail of the failed deploy** are not deleted.
- **Simulated payments/refunds** on orders created after the snapshot are rolled back with the
  snapshot only; no money moves in any case.
