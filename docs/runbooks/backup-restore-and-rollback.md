# Runbook — backup, restore and application rollback

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when:

- You are about to deploy, change config, or touch data and need a snapshot first.
- The database is suspect, was corrupted, or a bad change must be undone.
- A release must be rolled back (the procedure and the decider live in
  `docs/release/rollback-plan.md`; this runbook is the SQLite part of it).

There is **no scheduled backup**. Backups exist only if someone takes them. The database is a
single SQLite file in WAL mode with `<db>-wal` and `<db>-shm` siblings while the service runs
(`src/api/db/connection.ts:181-184`). The `DATABASE_PATH` default is `db/data/app.db`, resolved
against the repo root. `db/data/` and `*.db*` are git-ignored: the database is not in git.

Honest limits of a restore:

- Restoring a snapshot **discards every write after it was taken** — accounts, sessions, holds,
  orders, payment attempts, tickets. Tickets sold after the snapshot stop existing for users.
- There is no point-in-time recovery and no WAL archive. The newest recoverable state is the
  last snapshot (or the corrupted live file if it still opens).
- Restoring a database does not revert code, env vars, proxy or DNS. Rolling back code does not
  revert data.
- The simulated gateway left no external side effects (no real money, email or SMS), so nothing
  outside this database needs undoing.

## First checks (commands)

Run from `<repo>` on the server. Snapshot commands are safe to run and change nothing in the
live file; restore commands need the human owner's approval.

```bash
# 1. What is there: live DB, sidecars, size, free space, existing snapshots
ls -l <DATABASE_PATH>*
df -h <data-dir>
ls -l <backup-dir>/ 2>/dev/null

# 2. Is the service running? (VACUUM INTO works online; a file copy must not race the process)
ss -ltnp | grep ':3001'

# 3. Is the live database currently sound? Read-only; takes time on a large file.
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log(db.prepare('PRAGMA quick_check').get());console.log(db.prepare('SELECT COUNT(*) n FROM sqlite_master WHERE type=\'table\'').get());db.close();" <DATABASE_PATH>
```

A snapshot can be taken two ways. Pick one:

```bash
# A. Online single-file snapshot — VACUUM INTO (verified on Node 24.21.0; the target must NOT exist).
#    Works while the service runs (it reads a consistent view; it briefly needs a read lock).
mkdir -p <backup-dir>
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1]); db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\"); db.close();" <DATABASE_PATH> "<backup-dir>/app-<YYYYMMDDTHHMMSSZ>.db"
# Result is one consistent, already-checkpointed file (journal_mode=delete); no sidecars needed.

# B. Stopped copy — only with the service stopped (SIGTERM, wait for exit, confirm no holder)
cp -p <DATABASE_PATH> "<backup-dir>/app-<YYYYMMDDTHHMMSSZ>.db"
cp -p <DATABASE_PATH>-wal "<backup-dir>/app-<YYYYMMDDTHHMMSSZ>.db-wal" 2>/dev/null || true
cp -p <DATABASE_PATH>-shm "<backup-dir>/app-<YYYYMMDDTHHMMSSZ>.db-shm" 2>/dev/null || true
# Restore a stopped copy as a set of three files, never the main file alone while its -wal exists.
```

Verify every snapshot before relying on it (exit 0 and the OK line; read the first line too,
a wrong path prints "no database … treating as clean" and still exits 0):

```bash
DATABASE_PATH="<backup-dir>/app-<YYYYMMDDTHHMMSSZ>.db" npm run invariants; echo "exit=$?"
# Expected: invariants: OK — 0 violations (I1–I5)   exit=0
# Note: the CLI opens the snapshot read-write, so checking it converts it from journal_mode=delete
# to WAL mode (harmless; still one consistent file). With 0 violations it deletes nothing.
```

## Mitigation

**Restore (needs the human owner's explicit approval; record the data-loss window).**

1. Take one more snapshot of the current (bad or suspect) state for evidence:
   `VACUUM INTO` command A to `<backup-dir>/pre-restore-<timestamp>.db` (if the file still opens).
2. Stop the service gracefully (`sudo systemctl stop <service-name>` or `SIGTERM`; exits in
   ≤ 5 s; a hung process is force-killed after 5 s and logs `forced shutdown after timeout`).
   Confirm no process holds the file: `lsof <DATABASE_PATH>` empty.
3. Move the current database and its sidecars aside as one set (do not delete them):
   `mv <DATABASE_PATH> <backup-dir>/post-deploy-<timestamp>.db` and the same for `-wal`, `-shm`
   if they exist. The `-wal`/`-shm` removal is only safe here, with the process stopped, as part
   of replacing the database.
4. Put the snapshot in place: `cp -p "<snapshot.db>" <DATABASE_PATH>`. A `VACUUM INTO` snapshot
   is a single file — copy nothing else. For a stopped three-file copy, copy all three to the
   same names (`<db>`, `<db>-wal`, `<db>-shm`). Preserve permissions and ownership.
5. Start the service (`sudo systemctl start <service-name>` or `npm start` under the
   supervisor). Confirm `"msg":"API server listening"` and an `"msg":"expiry sweep"` line in the
   log within 30 s.
6. Verify: `curl -sS https://<domain>/api/health`, `https://<domain>/api/events`,
   `DATABASE_PATH=<DATABASE_PATH> npm run invariants`, then one full user flow.
7. Record: snapshot timestamp, restore time, data-loss window, who approved.

**Application rollback (code) — follow `docs/release/rollback-plan.md` §4–§6.** For this release
(schema v1, no migrations) a code-only rollback to a previous build of the same release needs
no database restore. The database snapshot is needed only if the schema or data changed. Max 2
rollback or deploy attempts, then escalate. No automatic rollback exists; the human owner
decides.

**Retention:** keep the pre-deploy snapshot and the post-deploy database aside until the
release has been stable for a period the human owner sets. Never delete the only snapshot.

## Escalation

- Human owner (data): approves every restore and destructive step; owns the data-loss window.
- Rollback decider: `docs/release/rollback-plan.md` §5 triggers (health not 200, smoke URLs,
  sustained 5xx, invariants exit 1, security incident).
- App owner: if `VACUUM INTO` fails on the live file (e.g. `database is locked` under load —
  the command's connection has the default `busy_timeout` of 0) or the snapshot fails the
  invariant check — fall back to the stopped copy; do not retry blindly.

## Post-incident follow-ups

- Attach to the incident record: commands run, outputs (`invariants` first line, `quick_check`),
  snapshot paths and timestamps, who approved.
- Follow-ups: schedule an automated snapshot (e.g. hourly `VACUUM INTO` plus a daily off-host
  copy) with an alert on backup age and failure (`alerts-to-add.md`); add `PRAGMA
  busy_timeout=5000` to the snapshot connection if online snapshots are used under load; test a
  restore on a copy of the data before relying on it.
