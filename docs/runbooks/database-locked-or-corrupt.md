# Runbook — database locked, busy, slow or suspect

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when:

- Log records show `"error"` with `"cause":{"message":"database is locked"}` (SQLite busy,
  errcode 5). On the API this surfaced as HTTP 500 `code":"INTERNAL_ERROR"` — there is no 503.
- `"msg":"expiry sweep failed"` appears (often the same `database is locked` cause).
- `"msg":"request failed"` lines cluster on write paths (`POST /api/holds`,
  `POST /api/holds/:id/checkout`, `POST /api/orders/:id/payment-attempts`,
  `POST /api/orders/:id/payment-confirm`, `POST /api/admin/events/...`).
- `<db>-wal` keeps growing, disk is nearly full, or `PRAGMA integrity_check` is not `ok`.

How locking works here: one process, one synchronous `node:sqlite` connection, WAL mode,
`busy_timeout = 5000` ms, `foreign_keys = ON` (`src/api/db/connection.ts:181-184`). Every write
runs in `BEGIN IMMEDIATE` (`tx()`, `connection.ts:253-296`). SQLITE_BUSY is mapped to
`INTERNAL_ERROR` with `retryable: true`, but nothing in the code retries it
(`connection.ts:131-133`). So a lock held by someone else for more than 5 s turns into 500s
(or a failed sweep) for as long as it lasts.

`GET /api/health` does not touch the database and stays 200 while every write fails.

## First checks (commands)

Run from `<repo>` on the server. `<DATABASE_PATH>` is the deployed value (default
`db/data/app.db`, relative to the repo root). Probes below open the file read-only and change
nothing.

```bash
# 1. Is the app process alive, and how many copies of it? Exactly one should touch the DB.
ss -ltnp | grep ':3001'
ps -eo pid,etime,cmd | grep -E 'server\.ts|tsx' | grep -v grep

# 2. Who else has the database open? (Linux lsof; expect only the app PID)
lsof <DATABASE_PATH> 2>/dev/null | head -n 20

# 3. Size of the database and its WAL sidecars; free space on the same filesystem
ls -l <DATABASE_PATH>*
df -h "$(dirname <DATABASE_PATH>)"

# 4. Read-only probe: journal mode, quick check, full integrity check (may take a few seconds)
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log('journal_mode',db.prepare('PRAGMA journal_mode').get());console.log('quick_check',db.prepare('PRAGMA quick_check').get());console.log('integrity_check',db.prepare('PRAGMA integrity_check').all());console.log('freelist',db.prepare('PRAGMA freelist_count').get());db.close();" <DATABASE_PATH>

# 5. Counts of lock-type failures in the current log file
grep -c 'database is locked' <log-file>
grep -c '"msg":"expiry sweep failed"' <log-file>
grep '"msg":"expiry sweep failed"' <log-file> | tail -n 3
```

Interpretation:

- `database is locked` in a burst that stops by itself: something held a write lock past 5 s.
  Usual suspects: a second process on the same `DATABASE_PATH` (a second app copy, a script, a
  manual `sqlite3` session inside an open transaction, an over-broad `lsof`-visible editor), or
  a very large single transaction (event cancel on a big event, bulk writes) on a slow disk.
- `expiry sweep failed` every 30 s: every sweep transaction is failing. Look at the cause in
  the same line; if it says the database is locked or `disk I/O error`, treat below.
- `quick_check` / `integrity_check` not `ok`: corruption. Treat as an incident now.
- `<db>-wal` large while idle (tens of MB or more with no traffic): readers block checkpointing
  or the disk is slow. It is not by itself data loss.
- `SQLITE_FULL` / `disk I/O error` in a cause: disk full or failing disk.

## Mitigation

A restart, snapshot, vacuum, or restore needs the human owner's explicit approval. **Never
delete, rename or move `<db>`, `<db>-wal` or `<db>-shm` while the process runs.** Deleting a
`-wal` discards committed transactions that were not yet checkpointed.

1. **Transient lock errors (seconds, self-recovering).** Find and stop the other writer first
   (second app copy, script, open transaction). Do not restart the app to clear a lock that
   belongs to another process.
2. **Lock errors that persist.** Stop the service gracefully (`sudo systemctl stop <service-name>`
   or `SIGTERM`; it exits in ≤ 5 s), confirm no process still holds the file (`lsof <DATABASE_PATH>`
   is empty), then start it again. Check the log for `"msg":"API server listening"` and a
   fresh `"msg":"expiry sweep"` line within 30 s.
3. **Suspected corruption — snapshot before anything else.** With the service stopped, copy the
   database and any siblings together to a new path (see `backup-restore-and-rollback.md`):
   `cp -p <DATABASE_PATH> <backup-dir>/incident-<timestamp>.db` and the same for `-wal`, `-shm`
   if they exist. Then try to recover a consistent single file from that copy:
   `node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1]); db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\"); db.close();" <copy.db> <recovered.db>`
   (target must not exist; command verified on Node 24.21.0). Verify the result with
   `DATABASE_PATH=<recovered.db> npm run invariants`. If the copy cannot be opened or checks
   still fail, go to restore (below); do not keep retrying on the original.
4. **Restore from the last good snapshot** per `docs/release/rollback-plan.md` §4 and
   `backup-restore-and-rollback.md`. This discards every write after the snapshot (holds,
   orders, tickets, sessions); the human owner decides and records the data-loss window.
5. **Disk full.** Free space outside `<data-dir>`; never by deleting the database files.
6. **VACUUM INTO as a compaction/copy tool** (optional): same command as in step 3 against
   `<DATABASE_PATH>` while the service is stopped. Online, on a small temp WAL database with
   another connection holding a write transaction, it still completed in ~150 ms — but that
   was not tested against the live service under load; it competes for the write lock and can
   fail with `database is locked` if a writer is active (the connection has the default
   `busy_timeout` of 0). Prefer stopped.
7. Max 2 attempts per defect, then stop and escalate with what you observed.

## Escalation

- App owner: persistent locks, repeated `expiry sweep failed`, any integrity failure.
- Human owner (data): any restore, any snapshot taken after the incident, any decision that
  discards data. Backup and restore steps: `backup-restore-and-rollback.md`,
  `docs/release/rollback-plan.md` §4.
- Hosting/infra: disk full or I/O errors → check the volume and filesystem.
- Rollback decider: if the lock errors started with a deploy and a restart does not clear them.

## Post-incident follow-ups

- Record in UTC: first lock error, which process held the lock, stop/start times, integrity
  results, data-loss window if a restore happened.
- Re-run `DATABASE_PATH=<DATABASE_PATH> npm run invariants` on the live database once the
  service is up; expect `invariants: OK — 0 violations (I1–I5)`.
- Follow-up tasks: alert on `database is locked` count in the log (`alerts-to-add.md`); a disk
  space alert; add a busy/retry policy or a 503 path (product change, out of scope for this
  release); keep `-wal` under watch or schedule a checkpoint if growth is a pattern.
