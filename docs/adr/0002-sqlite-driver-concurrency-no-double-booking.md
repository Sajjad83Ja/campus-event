# ADR-0002: SQLite driver, concurrency model, and no-double-booking

Status: accepted at G2 (approved 2026-12-27)

## Context
Spec 001 requires (R16, I1–I5) that a seat can have at most one active claim (`held` or `sold`) at any time, enforced by a database unique constraint, and that two racing hold requests produce exactly one 201 and one 409 `SEAT_UNAVAILABLE` with no partial holds. The database is SQLite (human-chosen stack). Node v24.21 is installed on Windows 11, where native modules (`better-sqlite3`, `sqlite3`) need prebuilt binaries or a compiler toolchain. Research notes flagged SQLite partial unique indexes, WAL behaviour under concurrency, and vendor seat-hold patterns as UNVERIFIED. Target load: ~50 concurrent users, up to 500 seats per event, ≥100 parallel double-claim attempts per seat in the concurrency test.

## Options considered
1. **`node:sqlite` `DatabaseSync` (Node 24 built-in)** — synchronous SQLite API shipped with Node; no native build step, no dependency. Single connection, synchronous execution means a request handler's transaction runs to completion on the event loop without interleaving with another handler in the same process.
2. **`better-sqlite3`** — mature synchronous driver with a rich API, but a native addon: Windows installs rely on prebuilt binaries for the exact Node ABI (Node 24 ABI may lag) or on Visual Studio build tools. Fallback option if `node:sqlite` proves insufficient.
3. **`sqlite3` (node-sqlite3)** — asynchronous, callback-based, also native; adds callback/promise plumbing and another native dependency.
4. **PostgreSQL/MySQL** — out of scope: the stack is fixed and the MVP is single-node with ~50 concurrent users.

## Decision
- Use **`node:sqlite` `DatabaseSync`** as the driver. Wrap it in `src/api/db/connection.ts` with a tiny adapter (`exec`, `prepare().run/get/all`, `tx(fn)`) so switching to `better-sqlite3` is a one-file change if needed. Record any API differences discovered in stage 5.
- One process, one connection, synchronous handlers. PRAGMAs on every connection open: `journal_mode=WAL` (persistent, set once at creation), `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`.
- **Every claim and payment transition runs in `BEGIN IMMEDIATE` … `COMMIT` with an explicit `ROLLBACK` in the catch block** (SQLite ABORT semantics roll back only the failing statement, not prior statements in the transaction — research notes).
- **Claim algorithm (R15–R17):** in one transaction, lazy-expire due holds, verify event state, verify all seat ids belong to the event, enforce `HOLD_LIMIT`, then a single conditional write:
  `UPDATE seats SET status='held' WHERE event_id=? AND id IN (…) AND status='available'`; require `changes === seatIds.length`, else read conflicts, ROLLBACK, 409 `SEAT_UNAVAILABLE`. Then insert `holds` + `hold_seats(active=1)`.
- **DB-level backstop (I1):** partial unique index `CREATE UNIQUE INDEX ux_active_claim ON hold_seats(event_id, seat_id) WHERE active = 1;` plus `UNIQUE(seat_id)` on `tickets` (I4) and `UNIQUE(hold_id)` on `orders`. Never use `INSERT OR REPLACE` for seat claims (it deletes conflicting rows).
- **State is the `seats.status` column plus the unique index**; there is no separate `active_claims` table — `hold_seats.active` is the claim row during the held phase, and `tickets` is the durable claim after sale.
- **Expiry:** lazy `expireDueHolds(now)` at the start of every read/claim/checkout/payment transaction, plus a 30 s `setInterval` sweep; both are set-based SQL updates so restart loses nothing.
- Invariant queries I1–I5 live in `db/invariants.sql` (see `design.md` §4.2) and run after every concurrency test and in a startup self-check.

## Consequences
- Positive: zero native build friction on Windows; synchronous transactions make the claim atomic by construction; the conditional UPDATE + unique index makes double-booking impossible even if application logic regresses; WAL lets readers proceed while a write transaction runs.
- Negative: `node:sqlite` is newer and its API may still be marked experimental in Node 24 (expect an `ExperimentalWarning`; behaviour is stable for our use). A synchronous handler blocks the event loop for the duration of a transaction — acceptable at this scale (transactions are sub-millisecond to a few ms), but long queries would stall all requests. Single-writer means no multi-node deployment without revisiting this ADR.
- Risks carried to stage 6: verify partial unique index syntax on the bundled SQLite; measure WAL + `busy_timeout` under 100+ parallel claim attempts on Windows; confirm `DatabaseSync` exposes `changes` and `PRAGMA` reads as expected.
- Fallback: if `node:sqlite` is unavailable or lacks a needed feature, swap `connection.ts` to `better-sqlite3` (same SQL, same transaction logic, same partial index support).
