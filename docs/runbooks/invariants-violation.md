# Runbook — data invariant violation (I1–I5)

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when
`npm run invariants` exits 1. There is no startup self-check: the check runs only when someone
runs it. `specs/001/design.md` §4.2 mentions a "startup self-check script"; it does not exist in
the code. `src/api/db/invariants.ts` is the CLI and `db/invariants.sql` is the query.

Exit codes and output (`src/api/db/invariants.ts:59-88`):

| Situation | Output | Exit |
| --- | --- | --- |
| Database file missing | `invariants: no database at <resolved path> yet — treating as clean (exit 0)` | 0 |
| File exists, schema incomplete (not all 11 tables) | `invariants: database at <path> has no schema yet — treating as clean (exit 0)` | 0 |
| Clean | `invariants: OK — 0 violations (I1–I5)` | 0 |
| Violations (stderr) | `invariants: FAIL — <N> violation row(s) (I1–I5)` then one line per row: `[<invariant>] <check_name> ref=<ref_id or -> <detail>` | 1 |

**A clean result can be vacuous.** If `DATABASE_PATH` points at the wrong path (a relative path
resolves against the repo root, not your shell's cwd) or the schema is missing, the CLI prints
"treating as clean (exit 0)" and checks nothing. Always read the first line of output, not just
the exit code.

What each invariant means (`db/invariants.sql`):

- **I1 — one active claim per seat.** `duplicate_active_claim` (more than one active
  `hold_seats` row for a seat; also blocked by the partial unique index `ux_active_claim`) and
  `active_claim_on_non_held_seat` (an active claim on a seat that is not `held`). **These are
  the double-booking invariants — treat any row as critical.**
- **I1b — every held seat has exactly its claim.** `held_seat_without_active_claim`,
  `available_seat_with_active_claim`.
- **I2 — sold means paid.** `sold_seat_without_paid_ticket` (seat `sold` with no ticket on a
  paid/refunded order), `paid_ticket_on_non_sold_seat`.
- **I3 — sold seats equal paid order seats per event.** `sold_seats_vs_paid_order_seats`
  (`sold=` vs `paid_seats=` in `detail`; counts seats of `paid` + `refunded` orders).
- **I4 — tickets.** `ticket_order_not_paid_or_owner_mismatch` (ticket's order not paid/refunded,
  or ticket user differs from order user), `duplicate_ticket_per_seat`.
- **I5 — no active hold is past `expires_at`.** `active_hold_past_expiry`. **Usually transient
  while the service is live:** the sweep runs every 30 s and lazy expiry runs on read paths, so
  a hold that just expired can still be `active` for up to 30 s. Re-run after > 30 s (or against
  a snapshot after the service is idle). A persistent I5 row is a real sweep failure — check for
  `"msg":"expiry sweep failed"` in the log and see `database-locked-or-corrupt.md`.

## First checks (commands)

Run from `<repo>`. `<DATABASE_PATH>` is the deployed value (default `db/data/app.db`).
The CLI opens the database read-write (it sets the WAL pragma; `busy_timeout` 5000), so on a
live service prefer a snapshot first (`backup-restore-and-rollback.md`).

```bash
# 1. Run the check against the deployed database — read the first line, not only the exit code
DATABASE_PATH=<DATABASE_PATH> npm run invariants; echo "exit=$?"

# 2. If the first line says "no database" or "has no schema": you are checking the wrong path
ls -l <DATABASE_PATH>
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log(db.prepare(\"SELECT count(*) AS tables FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'\").get());db.close();" <DATABASE_PATH>
# expect tables=11

# 3. Snapshot before touching any data (verified command, target must not exist)
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1]); db.exec(\"VACUUM INTO '\"+process.argv[2].replace(/'/g,\"''\")+\"'\"); db.close();" <DATABASE_PATH> <backup-dir>/pre-fix-<timestamp>.db
DATABASE_PATH=<backup-dir>/pre-fix-<timestamp>.db npm run invariants

# 4. Inspect the offending rows (read-only). Repeat for the ids printed in the violation lines.
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log('claims',db.prepare('SELECT event_id, seat_id, COUNT(*) n FROM hold_seats WHERE active=1 GROUP BY event_id, seat_id HAVING COUNT(*)>1').all());console.log('seat',db.prepare('SELECT id, event_id, label, status FROM seats WHERE id=?').get(process.argv[2]));console.log('claims',db.prepare('SELECT * FROM hold_seats WHERE seat_id=?').all(process.argv[2]));console.log('hold',db.prepare('SELECT h.id,h.status,h.expires_at,h.user_id FROM holds h JOIN hold_seats hs ON hs.hold_id=h.id WHERE hs.seat_id=?').all(process.argv[2]));console.log('tickets',db.prepare('SELECT t.id,t.code,t.status,t.order_id,o.status order_status,o.user_id order_user,t.user_id ticket_user FROM tickets t JOIN orders o ON o.id=t.order_id WHERE t.seat_id=?').all(process.argv[2]));db.close();" <DATABASE_PATH> <seat_id>
```

## Mitigation

Do not hand-edit tables to make the check pass. A manual `UPDATE`/`DELETE` without the
transaction, the claim release and the ticket rules will usually break a second invariant, and
it is a data action that needs the human owner's approval.

1. **I5 only, and it disappears on a re-run after 30–60 s:** transient, no action. If it
   persists, look for `"msg":"expiry sweep failed"` in the log → `database-locked-or-corrupt.md`.
2. **Any I1, I1b, I2, I3 or I4 row:** stop writes (stop the service after approval), keep the
   pre-fix snapshot from step 3, and escalate to the app owner before changing anything. I1 is
   a double-booking; users may already hold two tickets for one seat.
3. **Decide restore vs forward-fix.** Restoring the last known-good snapshot
   (`docs/release/rollback-plan.md` §4, `backup-restore-and-rollback.md`) discards every write
   after the snapshot — holds, orders, tickets, sessions. Forward-fix (cancel the affected
   order/tickets, re-run the check) needs the app owner to design the data change and a second
   person to review it (the writer never approves their own change).
4. **After any change**, re-run `DATABASE_PATH=<DATABASE_PATH> npm run invariants` → `invariants:
   OK — 0 violations (I1–I5)`, and check `GET /api/events` and the sweep log line.
5. Max 2 fix attempts, then stop and escalate with the violation lines and the snapshot path.

## Escalation

- App owner immediately for any I1/I1b/I2/I3/I4 row; include the violation lines, the snapshot
  path and when the last deploy happened.
- Human owner decides any restore or data edit (data-loss window must be recorded).
- Security owner if the affected seat/order pattern suggests abuse (e.g. the same user or IP
  racing claims) → `auth-and-rate-limit-abuse.md`.
- If the violation appeared right after a deploy, the rollback decider follows
  `docs/release/rollback-plan.md` §5 (invariants exit 1 is a listed trigger).

## Post-incident follow-ups

- Write the timeline in UTC and record the affected seat/order/ticket ids and the resolution.
- Re-run the invariant check on the live database after recovery; keep the output.
- Follow-up tasks: schedule `npm run invariants` (nightly or every 15 min against a snapshot)
  with an alert on exit 1 (`alerts-to-add.md`); add a read-only flag to the CLI so it cannot
  modify the live file; fix the stale "startup self-check script" wording in
  `specs/001/design.md` §4.2 or add the startup check; note the transient I5 window in docs.
