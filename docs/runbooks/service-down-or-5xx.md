# Runbook — service down or 5xx responses

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when:

- `GET https://<domain>/api/health` is not 200, times out, or the connection is refused.
- Users report errors and the log shows `"msg":"request failed"` lines with `"status":5xx`.
- The log has stopped printing `"msg":"expiry sweep"` (expected once every 30 s) for more than 90 s.
- The startup line `"msg":"API server listening"` never appears after a (re)start.

Facts to keep in mind:

- Every 5xx body is `{"error":{"code":"INTERNAL_ERROR",...}}` with a generic message; details
  are only in the server log record (`requestId`, `method`, `path`, `status`, `code`, `error`).
  `error.message` is the Persian catalogue text; the English cause is `error.cause.message`
  (for example `database is locked`). Do not grep for Persian text.
- There is no 503 code. A locked database becomes a 500 `INTERNAL_ERROR` after the 5 s
  `busy_timeout` (`src/api/db/connection.ts:131-133`).
- `GET /api/health` returns 200 `{"status":"ok","time":"..."}` without touching the database
  (`src/api/app.ts:323-325`). A 200 does not prove reads or writes work: also check
  `GET /api/events` and the log.
- 4xx responses are never logged. Only 5xx produces a per-request log line.

## First checks (commands)

Run from `<repo>` on the server unless marked "any host". The target host and supervisor are
not chosen yet: `systemctl`, `journalctl` and `ss` assume a Linux systemd host; on Windows use
the equivalent (e.g. `Get-NetTCPConnection -LocalPort 3001`, `Get-Content <log-file> -Tail 200`).

```bash
# 1. Health from outside (any host). Expect HTTP 200 and {"status":"ok",...}
curl -sS -o /dev/null -w '%{http_code} %{time_total}s\n' https://<domain>/api/health
curl -sS https://<domain>/api/health

# 2. Public list (touches the DB, runs lazy expiry). Expect 200.
curl -sS -o /dev/null -w '%{http_code} %{time_total}s\n' https://<domain>/api/events

# 3. Process and listening port (default PORT 3001; adjust to the deployed value)
systemctl status <service-name> --no-pager
ss -ltnp | grep ':3001'

# 4. Recent log (systemd journal, or the redirected stdout/stderr file)
journalctl -u <service-name> -n 200 --no-pager
tail -n 200 <log-file>

# 5. What kind of failure is in the log
grep -c '"msg":"request failed"' <log-file>
grep '"msg":"request failed"' <log-file> | tail -n 20
grep -c '"msg":"expiry sweep"' <log-file>
grep '"msg":"expiry sweep failed"' <log-file> | tail -n 5
grep -E '"msg":"(failed to start server|server error|forced shutdown after timeout|error during shutdown)"' <log-file> | tail -n 5
```

Read the log like this:

- `failed to start server` with `"error":{"name":"ConfigError",...}`: an env var is invalid;
  the message names the variable and the allowed range. Nothing is listening.
- `server error`: most often the port is already bound (`EADDRINUSE`) or not permitted. The
  process exits with code 1.
- `request failed` lines concentrated on one `path`: look at `error.cause.message`. `database
  is locked` / `SQLITE_BUSY` → `database-locked-or-corrupt.md`; `SQLITE_FULL` / `disk I/O
  error` or a full disk → disk check below; anything else → a code fault, consider rollback.
- `expiry sweep failed`: the sweep transaction threw; the same `cause.message` rules apply.
- `forced shutdown` / `error during shutdown`: the restart took more than 5 s; the next start
  is still safe (SQLite recovers from the journal/WAL).

```bash
# 6. Data file, WAL size and free space
ls -l <data-dir>/            # DATABASE_PATH default: <repo>/db/data/app.db, plus -wal and -shm
df -h <data-dir>
```

`-wal` can legitimately grow during heavy writes and shrinks at checkpoint. Hundreds of MB
with no traffic is abnormal → `database-locked-or-corrupt.md`.

## Mitigation

Restart and data edits need the human owner's explicit approval. Never delete the database,
`-wal` or `-shm` to "fix" a 5xx.

1. **Process not running.** Fix the named cause from the log first (bad env var in `.env` or
   the unit file; port in use; unreadable or missing data directory), then restart:
   `sudo systemctl restart <service-name>`.
   If there is no supervisor: run `npm start` from `<repo>` under one (the entry is
   `tsx server.ts` in `src/api`). A plain `npm start` in a terminal dies with the session.
2. **Port bound by another process** (`ss -ltnp` shows a different PID): stop that process or
   change `PORT`, then restart. Do not run two copies against the same `DATABASE_PATH`.
3. **Health fails but the process is listening on localhost only** (`curl http://127.0.0.1:3001/api/health`
   works, the public URL does not): this is the reverse proxy, TLS or firewall, outside the app.
   Fix at the proxy; no app restart needed.
4. **Disk full.** Free space outside `<data-dir>` (old rotated logs, old snapshots). Do not
   delete `<db>`, `<db>-wal` or `<db>-shm` while the process runs. Then restart if SQLite
   returned errors.
5. **Database locked or corrupt** → `database-locked-or-corrupt.md`. **Invariants failing** →
   `invariants-violation.md`.
6. **5xx on one code path after a deploy, no config cause**: treat as a release regression and
   run the rollback procedure in `docs/release/rollback-plan.md` §4 (needs approval). Stop
   after 2 attempts and escalate.
7. Restarting is safe for data: holds, orders, sessions and tickets are in SQLite; the sweep
   runs immediately at startup and resumes the 30 s interval. A graceful stop takes at most 5 s
   (`SIGTERM`); in-flight requests may be cut and clients see a network error, not a 5xx.

After the service answers, confirm recovery: `curl -sS https://<domain>/api/health`, then
`https://<domain>/api/events` and `https://<domain>/` (both expect 200; the SPA route returns
HTML from `src/web/dist`, which exists only when `NODE_ENV=production`).

## Escalation

- App owner on call: any 5xx that survives one restart, any data-looking cause, any code fault.
- Rollback decider and procedure: `docs/release/rollback-plan.md` §4–§5 (human owner decides;
  no automatic rollback exists).
- Security owner: if the 5xx pattern coincides with odd requests, leaked paths or auth oddities
  → `security-incident.md`.
- Max 2 fix attempts, then stop, report the state and hand over.

## Post-incident follow-ups

- Write the timeline in UTC: first failure, each action, recovery. Copy the log lines for the
  window to an incident record outside `<data-dir>`; record exit code, the
  `error.cause.message` values seen, restart vs rollback, downtime duration.
- Check recovery did not damage data: `DATABASE_PATH=<DATABASE_PATH> npm run invariants`
  → `invariants: OK — 0 violations (I1–I5)`.
- File follow-ups as tasks: add the alert from `alerts-to-add.md` (health non-200 for 2 min; 5xx
  rate > 1% over 5 min); add an `X-Request-Id` response header so a user-reported failure can
  be matched to a log line (today it cannot); decide the log retention period.
