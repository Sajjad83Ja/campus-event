# Alerts to add — what should exist once there is a monitoring pipeline

**None of these alerts exists today.** There is no monitoring, no metrics, no alerting, no
dashboards, no uptime probe, no log shipper and no access log in the application. This file is
the backlog for the owner who stands up that pipeline; each row is a candidate, not a promise.
Thresholds are starting points to tune with real traffic, not SLOs — the spec defines no
availability SLO (`specs/001/spec.md` NFRs are latency, Lighthouse and invariants only).

Where a signal comes from today:

- **Health endpoint:** `GET /api/health` → 200 `{"status":"ok","time":...}`; does not touch the DB.
- **Application log:** JSON lines on stdout (`info`) / stderr (`warn`, `error`). Fields: `time`,
  `level`, `msg` plus per-message fields (see `README.md`). Only 5xx requests, startup/shutdown,
  the 30 s `expiry sweep` heartbeat and sweep failures are logged. **There is no access log and
  no 4xx logging** — anything about 401/403/429 must come from the reverse-proxy access log.
- **Reverse proxy:** access logs (status, path, client IP with its own `X-Forwarded-For`
  handling), TLS certificate state. Not part of this repo.
- **Host:** disk usage of the data directory, memory, CPU, process supervisor state, clock.
- **Scripts:** `npm run invariants` (exit 0/1), `npm run perf:latency`, `npm run perf:lighthouse`,
  `npm run size` (write reports under `reports/perf/`).

## Availability and errors

| Alert | Symptom | Candidate threshold | Signal source | Runbook |
| --- | --- | --- | --- | --- |
| Health check failing | `/api/health` not 200 or timed out | 3 consecutive probes at 30–60 s (≈ 2 min) | external uptime probe | `service-down-or-5xx.md` |
| 5xx rate | `"msg":"request failed"` lines | > 1% of requests over 5 min, or > 5 in 1 min | app log (stderr) | `service-down-or-5xx.md` |
| 5xx on one path | `request failed` grouped by `path` | any path with ≥ 3 errors in 5 min | app log `path`, `method`, `code` | `service-down-or-5xx.md` |
| Process restarted / crash loop | supervisor restarts, `failed to start server`, `server error` | > 2 restarts in 10 min | supervisor + app log | `service-down-or-5xx.md` |
| Sweep heartbeat missing | no `"msg":"expiry sweep"` line | none for > 90 s (3 missed ticks) | app log (stdout) | `service-down-or-5xx.md` |
| Sweep failing | `"msg":"expiry sweep failed"` | ≥ 1 (repeat within 2 min) | app log (stderr) | `database-locked-or-corrupt.md` |

## Database

| Alert | Symptom | Candidate threshold | Signal source | Runbook |
| --- | --- | --- | --- | --- |
| Database locked | `error.cause.message` contains `database is locked` | ≥ 1 in 5 min, or any burst | app log (5xx and sweep lines) | `database-locked-or-corrupt.md` |
| Disk space low | free space on the data filesystem | < 10% free or < 2× database size | host disk check | `database-locked-or-corrupt.md` |
| WAL growth | `<db>-wal` file size while idle | > 100 MB or growing for 30 min | host file check | `database-locked-or-corrupt.md` |
| Integrity check failed | `PRAGMA quick_check` not `ok` | any | scheduled read-only probe (snapshot preferred) | `database-locked-or-corrupt.md` |
| Invariants violated | `npm run invariants` exit 1 | any, run on a snapshot (the CLI opens WAL read-write) | scheduled job; parse first line, not only exit code | `invariants-violation.md` |
| Backup age | time since last verified snapshot | > the interval the owner sets (e.g. 24 h) | backup job record | `backup-restore-and-rollback.md` |

## Auth, abuse and security

| Alert | Symptom | Candidate threshold | Signal source | Runbook |
| --- | --- | --- | --- | --- |
| Login 429 spike | 429 `RATE_LIMITED` on `/api/auth/login`, `/api/auth/register` | > baseline × 3 over 5 min, or > 20 in 5 min | proxy access log (the app logs no 4xx) | `auth-and-rate-limit-abuse.md` |
| Credential stuffing | 401 `INVALID_CREDENTIALS` across many emails from few IPs | > 20 failures/min from one IP, or one IP across ≥ 10 emails | proxy access log; `login_attempts` table | `auth-and-rate-limit-abuse.md` |
| One email under attack | many `login_fail` rows for one email | ≥ `LOGIN_MAX_FAILS` (5) with many distinct IPs | `login_attempts` read-only query | `auth-and-rate-limit-abuse.md` |
| Auth 5xx | `request failed` on `/api/auth/*` | ≥ 1 | app log | `service-down-or-5xx.md` |
| Register burst | many `register_ip` rows / slow responses | > baseline; watch p95 because bcrypt cost 12 is synchronous | proxy access log; `login_attempts` | `auth-and-rate-limit-abuse.md` |
| Admin access from a new source | 2xx on `/api/admin/*` from an unusual IP / outside working hours | owner-defined; first-seen IP | proxy access log | `security-incident.md` |
| Header or cookie regression | missing CSP / HSTS / `nosniff`, or `sid` without `HttpOnly`/`Secure` | any | external header check | `security-incident.md` |
| TLS certificate expiring | certificate validity | < 14 days | external TLS probe | `security-incident.md` |
| Secret in build | `npm run size` secret scan findings > 0 | any | CI / build output | `security-incident.md` |

## Performance and front end

| Alert | Symptom | Candidate threshold | Signal source | Runbook |
| --- | --- | --- | --- | --- |
| API p95 over budget | read endpoints > 300 ms; hold/checkout/confirm > 500 ms | over budget for 10 min at normal load | latency measured at the proxy (needs status + duration) or synthetic run | `performance-regression.md` |
| Slow registration | `/api/auth/register` p95 | owner-defined (bcrypt cost 12 is synchronous, ~250 ms each) | proxy or synthetic run | `performance-regression.md` |
| Bundle over budget | initial JS gzip > 250 KB | any CI failure | `npm run size` (already gating in CI) | `performance-regression.md` |
| Lighthouse regression | mobile Performance < 90, A11y < 95, LCP > 2.5 s, CLS > 0.1 | any route | `npm run perf:lighthouse` (CI non-blocking today) | `performance-regression.md` |
| Real-user LCP / CLS | field data for `/`, `/login`, `/register`, `/events/<id>` | LCP p75 > 2.5 s or CLS p75 > 0.1 | real-user monitoring — does not exist | `performance-regression.md` |

## Logging and observability gaps these alerts depend on

File these as product tasks; none is done in release 0.0.0:

1. Return an `X-Request-Id` response header (the `requestId` from `src/api/app.ts:450` exists
   only in the 5xx log line today) so a user-reported failure can be matched to a log record.
2. Add a structured access log line (method, path, status, duration, requestId — no query
   strings, bodies, cookies, emails) or rely on an explicit proxy log format; today 4xx and
   timings are invisible in the app.
3. Count and log 4xx outcomes at least in aggregate (401/403/409/422/429 by route) without PII.
4. Ship the JSON log lines to a store with a defined retention; today they go to stdout/stderr
   only.
5. Add a `503`/retry path or busy-retry for `SQLITE_BUSY` (mapped today to 500 `INTERNAL_ERROR`
   with an unused `retryable` flag).
6. Expose metrics (RED: rate, errors, duration per route; USE for the host) and real-user
   vitals; there are none.
7. Schedule `npm run invariants` and a snapshot against a copy, not the live file.
8. Define an availability SLO before promising one; the spec sets none.
