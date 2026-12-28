# Campus Event — operations runbooks

> Release 0.0.0 is approved (G6) but **not deployed**. No production machine, domain or live
> URL exists yet. These runbooks are written for the moment it is. Internal docs: English only.
> Placeholders: `<domain>`, `<DATABASE_PATH>`, `<data-dir>`, `<log-file>`, `<repo>`. Nothing here
> contains a secret value; env vars are always named, never valued.
>
> On the production machine every restart, config change, rollback, snapshot restore or data
> edit listed below needs the human owner's explicit approval before it is run.

## The honest starting point

There is **no monitoring or alerting pipeline** for this service. That is a recorded residual
risk (`docs/security/security-review.md` §6 item 8, `docs/release/release-notes.md`).

What exists today:

- JSON log lines on stdout (level `info`) and stderr (level `warn`, `error`) — one object per line.
- `GET /api/health` → 200 `{"status":"ok","time":"<ISO>"}`. It **never touches the database**;
  a 200 does not mean the DB is readable or writable.
- The expiry sweep logs one `"msg":"expiry sweep"` line every 30 s while the process lives — a
  de-facto heartbeat in the log. It runs at startup and then on a 30 s interval.
- `npm run invariants` — the only data-integrity check. Manual; nothing schedules it.

What does **not** exist: metrics, dashboards, traces, alert rules, an access log, real-user
monitoring, an uptime probe, stated log retention, a `X-Request-Id` response header.
`docs/runbooks/alerts-to-add.md` lists what should be built.

What is **not logged at all**: 4xx responses (400/401/403/404/409/422/429). The only per-request
log line is `"msg":"request failed"` for a 5xx. Rate-limit, auth and payment anomalies must be
seen in the reverse-proxy access log, the database tables, or user reports.

## Signals to watch

| Signal | Where it comes from | What it means |
| --- | --- | --- |
| Health endpoint not 200 / refused | external probe every 30–60 s | Process down, port not bound, proxy broken |
| `"msg":"request failed"` with `"status":5xx` | stderr log (error) | One record per 5xx; `code` is always `INTERNAL_ERROR` |
| No `"msg":"expiry sweep"` line for > 90 s | stdout log | Process wedged or dead (3 missed ticks) |
| `"msg":"expiry sweep failed"` or `"database is locked"` in a log line | stderr log | DB write blocked past the 5 s `busy_timeout`, or a sweep bug |
| 429 bursts on `/api/auth/login` or `/api/auth/register` | proxy access log, `login_attempts` table | Lockout or credential stuffing |
| `RETRY-AFTER` header / `details.retryAfterSeconds` | HTTP response only | Auth or hold limit hit; not logged |
| Disk free on `<data-dir>` | OS check | The DB needs room for `-wal` growth; full disk = 500s |
| `npm run invariants` exit 1 | manual or scheduled job | Data invariant I1–I5 broken |

## Log record shape (`src/api/lib/logger.ts`)

Top-level keys, in this order after the call's fields: `time` (ISO-8601 UTC), `level`
(`info` | `warn` | `error`), `msg`. Messages and their fields:

| `msg` | Fields |
| --- | --- |
| `API server listening` | `port`, `env`, `trustProxy` |
| `expiry sweep` | `timedOutOrders`, `expiredHolds`, `idempotencyKeys`, `loginAttempts` (counts only) |
| `request failed` (5xx only) | `requestId`, `method`, `path`, `status`, `code`, `error` |
| `expiry sweep failed` | `error` |
| `server error` | `error`, `port` |
| `failed to start server` | `error` (`error.name` may be `ConfigError`) |
| `shutting down`, `server closed` | `signal` |
| `forced shutdown after timeout` | `signal` |
| `error during shutdown` | `error`, `signal` |

`error` is `{ name, message, stack?, cause? }`. For a database error the top-level
`error.message` is the Persian catalogue text; the English SQLite text is in
`error.cause.message` (e.g. `database is locked`). Do not grep for Persian text. A last-resort
record is `{"time","level","msg":"[REDACTED]","logError":"unserializable"}`.

`requestId` is a UUID v4 stored only inside the 5xx log line; it is not returned to clients.

## Redaction (deny-list, not a guarantee)

- Key names matching `password|passwd|pwd|token|secret|cookie|authorization|cardnumber|cardholder|expiry|cvv|sessionid|csrf`
  (normalised: lowercase alphanumerics) and the exact keys `pan`, `sid` become `"[REDACTED]"`.
- String values: `Bearer`/`Basic` credentials, `Set-Cookie`/`Cookie`/`X-CSRF-Token`/`Authorization`
  style assignments, 16-digit card numbers, and pattern-named keys are masked; error `message`
  and `stack` are redacted too.
- Because it is a deny-list (`docs/security/security-review.md` §6 residual 4), a new field
  with an unexpected name or a free-text value is not guaranteed to be masked. Never log or
  echo request bodies, cookies or tokens; never paste log lines containing emails (admin or
  student PII) into tickets.

## Where the data lives

- `DATABASE_PATH` (default `db/data/app.db`; a relative path resolves against the repo root,
  not the shell's working directory). One SQLite file in WAL mode.
- Siblings `<db>-wal` and `<db>-shm` exist while the process runs. **Never delete, move or copy
  them alone.** A clean shutdown checkpoints the WAL and removes them.
- Connection pragmas: `busy_timeout = 5000`, `journal_mode = WAL`, `synchronous = NORMAL`,
  `foreign_keys = ON` (`src/api/db/connection.ts:181-184`). One process-wide connection,
  synchronous `node:sqlite`. A second writer (another app copy, a script, an inspector) is the
  usual cause of lock errors.
- Backups, snapshots and restores: `backup-restore-and-rollback.md`.

## Health and performance expectations (from `specs/001/spec.md` NFRs)

- API p95: ≤ 300 ms for read endpoints, ≤ 500 ms for hold create / checkout / payment confirm,
  at 50 concurrent users on a local machine.
- Mobile Lighthouse: Performance ≥ 90, Accessibility ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1; initial
  route JS ≤ 250 KB gzip (enforced in CI by `npm run size` and the perf scripts).
- Invariants I1–I5: zero violations. Concurrency correctness: zero anomalies at ≥ 100 parallel
  claims per seat.
- **No availability or uptime SLO exists** in the spec; production monitoring is explicitly out
  of scope (spec §out of scope). Do not promise one until the owner sets it.

## Runbooks

| Runbook | Use when |
| --- | --- |
| `service-down-or-5xx.md` | Health check fails, process gone, 5xx lines in the log |
| `database-locked-or-corrupt.md` | `database is locked`, sweep failures, WAL growth, disk full, failed integrity check |
| `invariants-violation.md` | `npm run invariants` exits 1 (I1–I5) |
| `auth-and-rate-limit-abuse.md` | 429 bursts, lockouts, credential stuffing, session anomalies |
| `payment-and-hold-anomalies.md` | Users hit hold/order/payment errors; holds stuck; refund questions |
| `performance-regression.md` | p95, Lighthouse or bundle size over budget |
| `security-incident.md` | Suspected secret leak, auth bypass, XSS, CSRF, exposed admin |
| `backup-restore-and-rollback.md` | Before risky changes; corruption; data loss; restore a snapshot |
| `alerts-to-add.md` | The alert/SLO list that should exist once a pipeline does |

Related: `docs/release/rollback-plan.md` (release rollback, decider, triggers),
`docs/release/release-checklist.md`, `docs/release/release-notes.md`,
`docs/security/security-review.md`, `reports/perf/summary.md`, `reports/security/`.

Conventions: run commands from `<repo>`; "read-only probe" means `DatabaseSync` opened with
`{ readOnly: true }`; probes that touch the DB are run against a snapshot where possible; max 2
fix attempts per incident, then escalate; the writer of a change never approves it.
