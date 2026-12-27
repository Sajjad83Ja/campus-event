# Spec 001 — Design: Campus Event (Persian RTL ticket booking)

- Status: **approved at G2** (2026-12-27); contract frozen. Inputs: `specs/001/spec.md` (approved at G1), `specs/001/research-notes.md`, `specs/001/intake.md`, `docs/ux/*` (stage 2, in parallel).
- Contract: `api/openapi.yaml` (23 operations, OpenAPI 3.1.0) is the **frozen** API contract (G2 approved 2026-12-27).
- Decisions: `docs/adr/0001`–`0006`. Security: `specs/001/threat-model.md`, `specs/001/permission-matrix.md`. Tests: `specs/001/test-strategy.md`.
- Internal docs are English; every user-facing string (API `message`, UI copy) is Persian (`fa-IR`). All timestamps are stored and transmitted as ISO-8601 UTC (`YYYY-MM-DDTHH:mm:ss.sssZ` from `Date.prototype.toISOString()` — fixed-width, so TEXT comparison is chronological).

## 1. Architecture overview

One Node 24 process runs the Express 5 REST API; in production it also serves the built React SPA from `src/web/dist` on the same origin. In development Vite serves the SPA on `:5173` and proxies `/api` to `:3001`. SQLite (file under `db/data/`, gitignored) is accessed through Node's built-in `node:sqlite` `DatabaseSync` (ADR 0002). The simulated card gateway is **server-side** (routes under `/api/orders/{id}/payment-*`); the "gateway page" is an SPA route that renders a card-like form and drives those routes. No other services exist (no email, no queue, no cache, no WebSocket).

```mermaid
flowchart LR
  B["Browser: React SPA (Vite, CSR)"] -->|"same-origin fetch, JSON, cookie sid + X-CSRF-Token"| A["Express 5 API (/api/*)"]
  A --> MW["middleware: security headers -> JSON parse -> Origin/CSRF -> session -> rate limit -> zod validate"]
  MW --> S["services: auth, events, holds, orders, payments, tickets, admin, expiry"]
  S --> DB[("SQLite (WAL, node:sqlite DatabaseSync)")]
  S --> SW["expiry: lazy on every read/claim + 30 s sweep"]
  SW --> DB
  A -->|"prod only"| ST["static SPA (src/web/dist) + SPA fallback"]
```

Top 3 risks and mitigations (details in §15 and `threat-model.md`):

| # | Risk | Mitigation |
|---|---|---|
| 1 | Double-booking / double-sale under concurrency (R16, I1–I5) | Single `BEGIN IMMEDIATE` claim transaction, conditional `UPDATE ... WHERE status='available'` + `changes === requested.length`, plus a DB partial unique index `ux_active_claim` so even a buggy query cannot create a second active claim (ADR 0002). |
| 2 | Payment replay / amount tampering / terminal-order re-entry (R25–R31) | Server-computed total snapshot, `Idempotency-Key` store with request hash, single-use `payment_attempts`, and all transitions in one transaction guarded by `WHERE status='pending_payment'` (ADR 0004). |
| 3 | Session theft / CSRF / privilege escalation (R5–R9, R42, R46) | Opaque 256-bit token, only SHA-256 hash stored, `HttpOnly; SameSite=Lax; Secure(prod)`, Origin check + double-submit CSRF header on all state-changing routes, deny-by-default route policy with explicit `x-authz` (ADR 0003). |

## 2. Directory layout

```text
campus-event/
  api/openapi.yaml              # frozen contract (this stage)
  docs/adr/0001..0006-*.md      # decisions
  docs/ux/                      # stage 2 outputs (tokens, flows) — consumed, not duplicated here
  specs/001/{spec,design,threat-model,permission-matrix,test-strategy,tasks}.md
  db/schema.sql                 # DDL below (source of truth for schema)
  db/seed.ts                    # admin seed (R37) + optional demo events; reads .env
  db/data/                      # SQLite file (gitignored)
  src/shared/                   # pure TS shared by api and web: enums, error codes, validation rules, formatting helpers
  src/api/
    server.ts                   # app factory + listen; starts sweep timer
    app.ts                      # middleware chain + router mounting
    db/{connection.ts,schema.ts,invariants.ts}
    middleware/{security-headers,csrf,session,rate-limit,validate,errors}.ts
    modules/
      auth/{routes,service}.ts
      events/{routes,service}.ts
      holds/{routes,service}.ts
      orders/{routes,service}.ts
      payments/{routes,service,gateway}.ts
      tickets/{routes,service}.ts
      admin/{routes,service}.ts
      expiry/{lazy.ts,sweep.ts}
    lib/{ids,time,cookies,logger,csrf-token}.ts
    tests/{unit,integration,e2e-api}/...
  src/web/
    index.html                  # <html lang="fa" dir="rtl">
    src/{main.tsx,App.tsx,routes.tsx}
    src/api/{client.ts,types.gen.ts,queries.ts}
    src/features/{events,seats,holds,checkout,payment,tickets,auth,admin}/
    src/components/{SeatMap,Countdown,ErrorSummary,StateView,Header,Footer}.tsx
    src/lib/{format.ts,digits.ts,jalali.ts,countdown.ts,a11y.ts}
    src/styles/{tokens.css,base.css,components.css}
  tests/e2e/                    # Playwright specs (incl. axe)
  tests/perf/                   # concurrency + latency scripts (vitest/node scripts)
  package.json, tsconfig*.json, vite.config.ts, vitest.config.ts, playwright.config.ts, .env.example
```

Rules: `src/web` never imports from `src/api`; only `src/shared` is shared. All SQL lives in `src/api/**/service.ts` or `db/schema.sql` — no SQL in routes or in the web bundle. Parameterized statements only (`?` placeholders).

## 3. Data model (DDL, `db/schema.sql`)

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;

CREATE TABLE users (
  id            TEXT PRIMARY KEY,                         -- uuid v4 (crypto.randomUUID)
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  email         TEXT NOT NULL COLLATE NOCASE UNIQUE,     -- stored trimmed + lowercased
  password_hash TEXT NOT NULL,                            -- bcryptjs $2b$12$...
  role          TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','admin')),
  created_at    TEXT NOT NULL
);

CREATE TABLE sessions (
  id            TEXT PRIMARY KEY,                         -- sha256(token) hex; raw token only in cookie
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL,                            -- login time (absolute expiry base)
  last_seen_at  TEXT NOT NULL,                            -- idle expiry base; touched at most every 60 s
  expires_at    TEXT NOT NULL                             -- created_at + SESSION_ABSOLUTE_HOURS
);
CREATE INDEX ix_sessions_user ON sessions(user_id);

CREATE TABLE login_attempts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL CHECK (kind IN ('login_fail','login_ip','register_ip')),
  email       TEXT,                                       -- lowercased; NULL for IP-only rows
  ip          TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX ix_login_attempts_email ON login_attempts(email, created_at);
CREATE INDEX ix_login_attempts_ip ON login_attempts(ip, kind, created_at);

CREATE TABLE events (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 120),
  description    TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  venue          TEXT NOT NULL CHECK (length(venue) BETWEEN 2 AND 120),
  start_at       TEXT NOT NULL,
  end_at         TEXT NOT NULL,
  price_toman    INTEGER NOT NULL CHECK (price_toman >= 0),
  status         TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled')),
  rows           INTEGER NOT NULL CHECK (rows >= 1),
  seats_per_row  INTEGER NOT NULL CHECK (seats_per_row >= 1),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK (end_at > start_at),
  CHECK (rows * seats_per_row BETWEEN 1 AND 500)
);

CREATE TABLE seats (
  id          TEXT PRIMARY KEY,
  event_id    TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  row_label   TEXT NOT NULL,                              -- 'A','B',... ('الف','ب',... optional; ASCII label in DB)
  seat_number INTEGER NOT NULL CHECK (seat_number >= 1),
  label       TEXT NOT NULL,                              -- 'A-1' (displayed as 'ردیف ۱، صندلی ۱')
  status      TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','held','sold')),
  UNIQUE (event_id, row_label, seat_number),
  UNIQUE (event_id, label)
);
CREATE INDEX ix_seats_event_status ON seats(event_id, status);

CREATE TABLE holds (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  event_id    TEXT NOT NULL REFERENCES events(id),
  status      TEXT NOT NULL CHECK (status IN ('active','converted','released','expired')),
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX ix_holds_user_status ON holds(user_id, status);
CREATE INDEX ix_holds_event_status ON holds(event_id, status, expires_at);

CREATE TABLE hold_seats (
  hold_id   TEXT NOT NULL REFERENCES holds(id) ON DELETE CASCADE,
  seat_id   TEXT NOT NULL REFERENCES seats(id),
  event_id  TEXT NOT NULL REFERENCES events(id),          -- denormalized for the unique index
  active    INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  PRIMARY KEY (hold_id, seat_id)
);

-- I1 enforced by the database: at most one active claim (held or sold) per seat.
CREATE UNIQUE INDEX ux_active_claim ON hold_seats(event_id, seat_id) WHERE active = 1;
CREATE INDEX ix_hold_seats_seat ON hold_seats(seat_id);

CREATE TABLE orders (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id),
  hold_id         TEXT NOT NULL UNIQUE REFERENCES holds(id),   -- one order per hold (R23 idempotent checkout)
  event_id        TEXT NOT NULL REFERENCES events(id),
  status          TEXT NOT NULL CHECK (status IN ('pending_payment','paid','failed','cancelled','expired','refunded')),
  total_toman     INTEGER NOT NULL CHECK (total_toman >= 0),   -- snapshot: price_toman x seat count
  seat_count      INTEGER NOT NULL CHECK (seat_count BETWEEN 1 AND 6),
  refund_amount   INTEGER,
  refunded_at     TEXT,
  failure_reason  TEXT CHECK (failure_reason IS NULL OR failure_reason IN ('declined','gateway_timeout')),
  created_at      TEXT NOT NULL,
  paid_at         TEXT,
  updated_at      TEXT NOT NULL,
  CHECK (status <> 'failed' OR failure_reason IS NOT NULL),
  CHECK (status <> 'refunded' OR (refund_amount IS NOT NULL AND refunded_at IS NOT NULL))
);
CREATE INDEX ix_orders_user_created ON orders(user_id, created_at DESC);
CREATE INDEX ix_orders_event_status ON orders(event_id, status);
CREATE INDEX ix_orders_hold ON orders(hold_id);

CREATE TABLE payment_attempts (
  id            TEXT PRIMARY KEY,
  order_id      TEXT NOT NULL REFERENCES orders(id),
  status        TEXT NOT NULL CHECK (status IN ('created','used','succeeded','declined','cancelled','timed_out')),
  last4         TEXT CHECK (last4 IS NULL OR (length(last4) = 4 AND last4 GLOB '[0-9][0-9][0-9][0-9]')),
  amount_toman  INTEGER NOT NULL,                             -- copied from orders.total_toman at attempt creation
  deadline_at   TEXT NOT NULL,                                -- min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX ix_payment_attempts_order ON payment_attempts(order_id, status);

CREATE TABLE idempotency_keys (
  key             TEXT PRIMARY KEY,                           -- client UUID v4 (<= 255 chars)
  order_id        TEXT NOT NULL REFERENCES orders(id),
  request_hash    TEXT NOT NULL,                              -- sha256 of canonical confirm payload
  response_status INTEGER NOT NULL,
  response_body   TEXT NOT NULL,                              -- JSON text of the stored response
  created_at      TEXT NOT NULL
);
CREATE INDEX ix_idempotency_created ON idempotency_keys(created_at);

CREATE TABLE tickets (
  id         TEXT PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,                            -- 24-char base32 (>= 64 bits; ~120 bits) random
  order_id   TEXT NOT NULL REFERENCES orders(id),
  user_id    TEXT NOT NULL REFERENCES users(id),
  seat_id    TEXT NOT NULL REFERENCES seats(id),
  event_id   TEXT NOT NULL REFERENCES events(id),
  status     TEXT NOT NULL CHECK (status IN ('valid','refunded')),
  created_at TEXT NOT NULL,
  UNIQUE (seat_id)                                            -- I4: one ticket per seat
);
CREATE INDEX ix_tickets_user ON tickets(user_id, created_at DESC);
CREATE INDEX ix_tickets_order ON tickets(order_id);
```

Schema notes:
- **No partial unique index is relied on for the primary guarantee**; `ux_active_claim` is an extra DB-level backstop. The primary guarantee is the conditional `UPDATE seats ... WHERE status='available'` inside `BEGIN IMMEDIATE` (§4). `CREATE UNIQUE INDEX ... WHERE` is supported by SQLite (since 3.8.0); it remains an UNVERIFIED item from research notes until a Stage 5 migration test proves it on `node:sqlite` (the node:sqlite bundled SQLite is modern, so this is expected to pass).
- `hold_seats.active` is set to 0 when the hold leaves `active` (`converted`, `released`, `expired`). For `sold` seats, `seats.status='sold'` plus a ticket with `UNIQUE(seat_id)` is the durable claim; `ux_active_claim` only covers the held phase, which is the phase that can race. After conversion, `active=0` and the seat can never be claimed again because the claim predicate requires `seats.status='available'`.
- **Seed vs. runtime pragmas:** `journal_mode=WAL` is persistent in the database file and set once at creation; `foreign_keys` and `busy_timeout` are per-connection and are set in `connection.ts` on every open (not only in `schema.sql`).
- IDs are UUID v4 text; no auto-increment integers are exposed, so enumeration of ids is not possible by increment.

## 4. Concurrency and atomic no-double-booking

Single writer process, `DatabaseSync` (synchronous), one connection. `node:sqlite` executes synchronously on the Node event loop, so two requests cannot interleave *within* a synchronous handler; the transaction guard plus DB constraints still protect against bugs, future worker threads, and external writers (tests, scripts). `BEGIN IMMEDIATE` acquires the write lock up front, so a second connection (or a second process) waits up to `busy_timeout` (5000 ms) instead of failing with `SQLITE_BUSY` mid-transaction.

### 4.1 Claim transaction (R15, R16, R17, R18)

```ts
// holds/service.ts — createHold(userId, eventId, seatIds)
const now = nowIso();
db.exec('BEGIN IMMEDIATE');
try {
  expireDueHoldsInTx(now);                                  // lazy expiry (§5.4) before checking availability
  const event = getEventForUpdate(eventId);                 // SELECT ... WHERE id = ?
  if (!event) throw apiError(404, 'NOT_FOUND');
  if (event.status === 'cancelled') throw apiError(409, 'EVENT_CANCELLED');
  if (event.status !== 'published') throw apiError(404, 'NOT_FOUND');   // drafts are invisible (R10)
  if (event.start_at <= now) throw apiError(409, 'EVENT_STARTED');
  // seats must all belong to this event (R18)
  const placeholders = seatIds.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, status FROM seats WHERE event_id = ? AND id IN (${placeholders})`).all(eventId, ...seatIds);
  if (rows.length !== seatIds.length) throw apiError(422, 'SEAT_NOT_IN_EVENT', { field: 'seatIds' });
  // HOLD_LIMIT (R22): active, unexpired holds for this user
  const active = db.prepare(`SELECT COUNT(*) AS n FROM holds WHERE user_id = ? AND status = 'active' AND expires_at > ?`).get(userId, now).n;
  if (active >= HOLD_LIMIT) throw apiError(429, 'HOLD_LIMIT');
  // THE claim: one conditional write; succeeds only if every seat is still available
  const res = db.prepare(
    `UPDATE seats SET status = 'held' WHERE event_id = ? AND id IN (${placeholders}) AND status = 'available'`
  ).run(eventId, ...seatIds);
  if (res.changes !== seatIds.length) {
    // find conflicting seats for the 409 body (read-only, before rollback)
    const conflicts = db.prepare(`SELECT id, label, status FROM seats WHERE event_id = ? AND id IN (${placeholders}) AND status <> 'available'`).all(eventId, ...seatIds);
    throw apiError(409, 'SEAT_UNAVAILABLE', { conflicts });
  }
  // hold + hold_seats (active=1) -> ux_active_claim backstop; a violation here aborts and rolls back
  const holdId = randomUUID();
  const expiresAt = isoPlusSeconds(now, HOLD_TTL_SECONDS);
  db.prepare(`INSERT INTO holds (id,user_id,event_id,status,expires_at,created_at,updated_at) VALUES (?,?,?,'active',?,?,?)`).run(holdId, userId, eventId, expiresAt, now, now);
  const insHs = db.prepare(`INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?,?,?,1)`);
  for (const s of seatIds) insHs.run(holdId, s, eventId);
  db.exec('COMMIT');
  return { id: holdId, status: 'active', expiresAt, seats: rows };
} catch (e) {
  db.exec('ROLLBACK');                                       // explicit: ABORT does not roll back prior statements
  throw mapSqliteError(e);                                   // UNIQUE on ux_active_claim -> 409 SEAT_UNAVAILABLE
}
```

Properties: all-or-nothing (no partial holds, R17); losers hold nothing (the failing `UPDATE` changed 0 rows and the transaction is rolled back); `INSERT OR REPLACE` is never used anywhere (research notes, SQLite ON CONFLICT semantics).

### 4.2 Invariant SQL (checked in tests and by a startup self-check script)

```sql
-- I1: no seat has more than one active claim. (A) held seats <= 1 active hold_seat; (B) sold seats never active in hold_seats.
SELECT seat_id, COUNT(*) FROM hold_seats WHERE active = 1 GROUP BY seat_id HAVING COUNT(*) > 1;             -- expect 0 rows
SELECT hs.seat_id FROM hold_seats hs JOIN seats s ON s.id = hs.seat_id WHERE hs.active = 1 AND s.status <> 'held';  -- expect 0 rows
-- I1b: every 'held' seat has exactly one active hold_seat; no 'available' seat has one.
SELECT s.id FROM seats s WHERE s.status = 'held' AND NOT EXISTS (SELECT 1 FROM hold_seats hs WHERE hs.seat_id = s.id AND hs.active = 1); -- 0
SELECT s.id FROM seats s WHERE s.status = 'available' AND EXISTS (SELECT 1 FROM hold_seats hs WHERE hs.seat_id = s.id AND hs.active = 1); -- 0
-- I2: sold seats were sold through a paid/refunded order (ticket exists, order is paid/refunded, order.user_id = ticket.user_id).
SELECT s.id FROM seats s LEFT JOIN tickets t ON t.seat_id = s.id LEFT JOIN orders o ON o.id = t.order_id
 WHERE s.status = 'sold' AND (t.id IS NULL OR o.status NOT IN ('paid','refunded'));                         -- 0
SELECT s.id FROM seats s JOIN tickets t ON t.seat_id = s.id JOIN orders o ON o.id = t.order_id
 WHERE s.status <> 'sold' AND o.status IN ('paid','refunded');                                               -- 0
-- I3: per event, sold seats == seats across paid+refunded orders.
SELECT e.id, (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'sold') AS sold,
       (SELECT COALESCE(SUM(seat_count),0) FROM orders o WHERE o.event_id = e.id AND o.status IN ('paid','refunded')) AS paid_seats
  FROM events e
 WHERE sold <> paid_seats;                                                                                   -- 0
-- I4: one ticket per seat (UNIQUE(seat_id)); every ticket's order is paid/refunded and owns the ticket's user.
SELECT t.id FROM tickets t JOIN orders o ON o.id = t.order_id WHERE o.status NOT IN ('paid','refunded') OR o.user_id <> t.user_id; -- 0
SELECT seat_id FROM tickets GROUP BY seat_id HAVING COUNT(*) > 1;                                            -- 0
-- I5: no active hold is past its expires_at after any request handler completes.
SELECT id FROM holds WHERE status = 'active' AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now');         -- 0 (after lazy expiry ran)
```

## 5. State machines mapped to SQL

### 5.1 Seat status

| From → To | Trigger | SQL (inside the transaction) |
|---|---|---|
| available → held | hold created (R15) | `UPDATE seats SET status='held' WHERE event_id=? AND id IN (...) AND status='available'` (`changes = n`), `INSERT hold_seats(...,active=1)` |
| held → sold | payment success (R26) | `UPDATE seats SET status='sold' WHERE id IN (hold seats) AND status='held'` (`changes = n`) + `UPDATE hold_seats SET active=0 WHERE hold_id=?` |
| held → available | hold released (R20), expired (R19), payment declined/cancelled/timeout (R27–R29), event cancelled (R40) | `UPDATE seats SET status='available' WHERE id IN (hold seats) AND status='held'`; `UPDATE hold_seats SET active=0 WHERE hold_id=?` |
| sold → sold | terminal (event cancel keeps sold; simulated refund on order, R40) | no seat write |

### 5.2 Hold status

| From → To | Trigger | SQL guard |
|---|---|---|
| active → converted | payment success (R26) | `UPDATE holds SET status='converted', updated_at=? WHERE id=? AND status='active' AND expires_at > ?` (`changes=1` else 409 `HOLD_EXPIRED`) |
| active → released | owner DELETE (R20); payment declined/cancelled/timeout; event cancel (R40) | `UPDATE holds SET status='released' WHERE id=? AND status='active'`; seats back to `available`; `hold_seats.active=0` |
| active → expired | `expires_at <= now` (R19) | `UPDATE holds SET status='expired' WHERE status='active' AND expires_at <= ?` (set-based, covers lazy + sweep) |

Release is idempotent (R20): `DELETE /api/holds/{id}` when the hold is already `released`/`expired`/`converted` returns 200 with the current status and changes nothing.

### 5.3 Order status

| From → To | Trigger | SQL guard (always `WHERE id=? AND status='pending_payment'`, `changes=1` required) |
|---|---|---|
| (none) → pending_payment | checkout on active hold (R23) | `INSERT INTO orders (...)` after `SELECT` on active, unexpired hold; `UNIQUE(hold_id)` makes repeat checkout a read of the existing order (200) |
| pending_payment → paid | success confirm (R26) | `UPDATE orders SET status='paid', paid_at=?, updated_at=? WHERE id=? AND status='pending_payment'` |
| pending_payment → failed | declined / timeout (R27, R29) | `UPDATE orders SET status='failed', failure_reason='declined'|'gateway_timeout', updated_at=? WHERE id=? AND status='pending_payment'` |
| pending_payment → cancelled | student cancel (R28); event cancel (R40) | `UPDATE orders SET status='cancelled' WHERE id=? AND status='pending_payment'` |
| pending_payment → expired | hold TTL reached (R19, R30) | `UPDATE orders SET status='expired' WHERE status='pending_payment' AND hold_id IN (SELECT id FROM holds WHERE status='expired')` |
| paid → refunded | event cancel (R40) | `UPDATE orders SET status='refunded', refund_amount=total_toman, refunded_at=? WHERE event_id=? AND status='paid'`; `UPDATE tickets SET status='refunded' WHERE event_id=?` |

Terminal statuses (`failed`, `cancelled`, `expired`, `refunded`) are never updated by payment confirm; a confirm on a terminal order returns the original outcome with 200 (R25) or 409 `ORDER_NOT_PAYABLE` for a *new* attempt on a failed/expired order (R29) — the distinction is: same `Idempotency-Key` replay → stored response; new key on terminal order → 409 `ORDER_NOT_PAYABLE` unless the order is `paid`/`refunded` (then 200 with the current ticket state, no state change). Precisely:

- Same key, same payload → stored response (200/409/422 as first returned), no processing.
- Same key, different payload → 422 `IDEMPOTENCY_KEY_REUSED`.
- New key, order `paid` → 200 `{status:'paid', tickets:[...]}` (no second ticket; R25 "terminal order returns original outcome").
- New key, order `refunded` → 200 `{status:'refunded', tickets:[...]}`.
- New key, order `failed`/`cancelled`/`expired` → 409 `ORDER_NOT_PAYABLE` (R29).

### 5.4 Hold expiry: lazy + sweep (R19, I5)

`expireDueHolds(now)` is a single set of statements run in one `BEGIN IMMEDIATE` transaction:

```sql
UPDATE seats SET status='available'
 WHERE status='held' AND id IN (
   SELECT hs.seat_id FROM hold_seats hs JOIN holds h ON h.id=hs.hold_id
    WHERE hs.active=1 AND h.status='active' AND h.expires_at <= :now);
UPDATE hold_seats SET active=0 WHERE hold_id IN (SELECT id FROM holds WHERE status='active' AND expires_at <= :now);
UPDATE holds SET status='expired', updated_at=:now WHERE status='active' AND expires_at <= :now;
UPDATE orders SET status='expired', updated_at=:now
 WHERE status='pending_payment' AND hold_id IN (SELECT id FROM holds WHERE status='expired');
```

- **Lazy:** called at the start of `GET /api/events/{id}`, `GET /api/events`, `POST /api/holds`, `POST /api/holds/{id}/checkout`, `GET /api/holds/{id}`, `GET /api/orders*`, payment-confirm, and admin reads — so any read reflects truth even if the sweep has not run (R13). It is a cheap indexed `UPDATE` (no-op when nothing is due).
- **Sweep:** `setInterval(sweep, 30_000)` started in `server.ts` (not in tests unless enabled); it also purges `idempotency_keys` older than 24 h and `login_attempts` older than 15 min. On startup one sweep runs immediately; the interval is `.unref()`-ed so scripts can exit. Because expiry is derived from `expires_at` in the DB, a restart loses nothing.
- **Defence in depth:** every confirm path re-checks `holds.expires_at > now` inside its transaction and treats `<= now` as expired (R30).

### 5.5 Checkout (R23)

`POST /api/holds/{id}/checkout` (owner only): `BEGIN IMMEDIATE` → lazy expiry → load hold (`404 HOLD_NOT_FOUND` if missing; `403 FORBIDDEN` if not owner) → if `orders.hold_id` exists return it with 200 → if hold status is not `active` or `expires_at <= now` → 409 `HOLD_EXPIRED` → count seats via `hold_seats WHERE active=1` → `total_toman = event.price_toman * seat_count` (snapshot; never from the client) → `INSERT orders(status='pending_payment', total_toman, seat_count)` → COMMIT → 201 with order and `expires_at` as the payment deadline. Seats stay `held`; nothing becomes `sold` here.

### 5.6 Event cancellation (R40)

`POST /api/admin/events/{id}/cancel` in one `BEGIN IMMEDIATE` transaction: `UPDATE events SET status='cancelled', updated_at=? WHERE id=? AND status IN ('draft','published')` (re-cancel is idempotent 200) → lazy-expire first → release all active holds of the event (seats → available, hold_seats.active=0, holds → released) → orders `pending_payment` → `cancelled` → orders `paid` → `refunded` with `refund_amount = total_toman`, `refunded_at = now` → `tickets` → `refunded` → COMMIT. Sold seats stay `sold` (R40, Q3) so I3 still holds (`sold` seats == seats in `paid`+`refunded` orders).

## 6. Auth, sessions, CSRF, rate limiting

- **Password hashing:** `bcryptjs` cost 12 (pure JS, no native build on Windows; `bcryptjs` 3.x uses `$2b$`). Hash format `$2b$12$...` stored in `users.password_hash`. Login compares with `bcrypt.compare`; unknown email still runs a dummy compare against a fixed hash to equalise timing (R4). ADR 0003.
- **Session token:** `crypto.randomBytes(32)` → base64url (256 bits) in cookie `sid`; DB stores `sha256(token)` as `sessions.id`. Cookie: `HttpOnly; SameSite=Lax; Path=/; Secure` when `NODE_ENV=production`; no `Domain`; `Max-Age = SESSION_ABSOLUTE_HOURS*3600` (12 h). A new token is generated on every login (`INSERT` a fresh row) — no fixation (R5). Logout deletes the row and clears the cookie (R6).
- **Expiry (R9):** on each authenticated request: `now > expires_at` (absolute) or `now - last_seen_at > SESSION_IDLE_HOURS` (idle) → delete row, 401 `SESSION_EXPIRED`. Otherwise `last_seen_at` is updated at most once per 60 s to cut writes. Session lookup for *public* endpoints is optional (needed only for `/api/auth/me` and to show role in the UI).
- **CSRF (R8):** every state-changing request (`POST`, `PUT`, `PATCH`, `DELETE` except `POST /api/auth/login` and `POST /api/auth/register` which are unauthenticated) must (a) carry `Origin` equal to the configured site origin (`APP_ORIGIN`, e.g. `http://localhost:5173` dev / `http://localhost:3001` prod) or, when `Origin` is absent, `Referer` must start with it (non-browser clients in tests send the header explicitly); mismatch or missing both → 403 `CSRF_FAILED`; and (b) carry header `X-CSRF-Token` equal (timing-safe compare) to the `csrf` cookie value. The `csrf` cookie is a random 128-bit value set at login (and by `GET /api/auth/me` if missing), readable by JS, `SameSite=Lax`, not `HttpOnly` (double-submit). The SPA's fetch client reads `csrf` from `document.cookie` and sets the header on every mutating request. Why double-submit on top of Origin + SameSite: covers browsers/proxies that strip `Origin` on same-origin POSTs and is trivially testable with Supertest. On login the CSRF cookie is rotated (new value) and the SPA re-reads it.
- **Rate limiting (R7):** DB-backed (survives restart; no extra dependency).
  - Failed logins per email: `SELECT COUNT(*) FROM login_attempts WHERE kind='login_fail' AND email=? AND created_at > now-15min`; if ≥ 5 → 429 `RATE_LIMITED` with `Retry-After` = seconds until the oldest of those 5 falls out of the window — checked **before** password verification, so the correct password is also rejected. A successful login deletes that email's `login_fail` rows. Unknown email failures are also recorded under the submitted (lowercased) email so lockout is uniform.
  - IP limit for login+register: count `login_ip` + `register_ip` rows for the IP in the last 15 min; ≥ 20 → 429 with `Retry-After`. Successful and failed attempts both count. IP = `req.ip` (Express `trust proxy` off by default; `TRUST_PROXY=1` env if behind a reverse proxy at deploy time).
  - `POST /api/auth/register` also records `register_ip`.
  - `POST /api/auth/login` when already authenticated returns 200 with the current user (no new session) — matches spec matrix "n/a (already signed in)".
- **Register (R1–R3):** zod schema with `.strict()` — unknown fields (e.g. `role`, `isAdmin`) are **rejected** with 400 `VALIDATION_FAILED` (fields list), which is stronger than "ignored" and satisfies R3/R44. Role is hard-coded `'student'`. Email trimmed + lowercased; unique `COLLATE NOCASE` → SQLite `SQLITE_CONSTRAINT_UNIQUE` on `users.email` maps to 409 `EMAIL_TAKEN` with generic Persian message. On success: create user + session in one transaction, set `sid` and `csrf` cookies, 201 with user + `csrfToken`? No — the CSRF token lives in the cookie only; response body is the user profile.
- **Seeded admin (R37):** `db/seed.ts` reads `ADMIN_EMAIL` and `ADMIN_PASSWORD`; refuses (exit 1) if missing, email invalid, or password weaker than the registration rule (8–128, letter+digit) or equal to a known placeholder; upserts by email (insert if missing; if exists with role admin, update hash only when password changed; never prints the password; idempotent). No API route can set `role='admin'` or change roles.

## 7. Simulated payment gateway and idempotency (ADR 0004)

Routes: `POST /api/orders/{id}/payment-attempts` → `POST /api/orders/{id}/payment-confirm` (requires `Idempotency-Key` header) → `POST /api/orders/{id}/payment-cancel`. All owner-only (401/403/404, R32).

**Test-card table (documented in UI on the gateway page):**

| Card number (spaces ignored) | Outcome | Attempt status | Confirm effect |
|---|---|---|---|
| `4242 4242 4242 4242` | success | `succeeded` (on confirm) | order `paid`, hold `converted`, seats `sold`, tickets issued |
| `4000 0000 0000 0002` | declined | `declined` | order `failed` reason `declined`, hold `released`, seats available |
| `4000 0000 0000 9995` | timeout | `timed_out` | see timeout rule below |
| any other number | declined | `declined` | same as declined |

**Attempt creation** (`payment-attempts`): body `{ cardNumber, expiry: "MM/YY", cvv2, cardholderName }` — validated (digits, 16 digits after stripping spaces; expiry valid month, not in the past; CVV 2–4 digits; name 2–80) → 422 with field errors and **no attempt** created if invalid (R24). Inside `BEGIN IMMEDIATE`: lazy expiry → order must be `pending_payment` and owned → hold must be active and `expires_at > now` (else 409 `HOLD_EXPIRED`, order → `expired` per R30) → any existing `created` attempt for this order is set `cancelled` (a new attempt supersedes) → insert `payment_attempts` with `amount_toman = order.total_toman`, `deadline_at = min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)`, `last4` = last 4 digits. The response returns `{ id, outcome: 'pending', amountToman, last4, deadlineAt }`. The PAN, expiry and CVV exist only in request memory; they are never written to any table, log or error message (logger redacts keys `cardNumber`, `expiry`, `cvv2`, `password`, `token`; R24, R47). Luhn is not required.

**Confirm** (`payment-confirm`): header `Idempotency-Key` (UUID v4, ≤ 255 chars, else 400 `VALIDATION_FAILED`); body `{ attemptId, amountToman }` (amount is the client's *claim*; it is compared, never trusted, R31).
1. `BEGIN IMMEDIATE`.
2. Idempotency lookup: `SELECT ... FROM idempotency_keys WHERE key=?`. If found and `request_hash` equals `sha256(orderId + '|' + attemptId + '|' + amountToman)` → COMMIT and return the stored `response_status`/`response_body` verbatim (200 replay). If found and hash differs → 422 `IDEMPOTENCY_KEY_REUSED` (no state change; not stored).
3. Lazy expiry; load order (404 / 403). If `order.total_toman !== amountToman` → 422 `AMOUNT_MISMATCH`, nothing changes, nothing stored (validation-style error, research notes: failed validation is not stored).
4. If order is `paid` or `refunded` → 200 with current status + tickets; store under key; no state change.
5. If order is `failed`/`cancelled`/`expired` → 409 `ORDER_NOT_PAYABLE`; this response is deterministic from the order, so it is returned without storing (a later replay with the same key still returns 409 `ORDER_NOT_PAYABLE`). Stored responses are: every 200 outcome (paid, failed, cancelled, pending) and the 409 `HOLD_EXPIRED` expiry outcome.
6. Load attempt: must belong to the order and be `created` → else 409 `PAYMENT_ATTEMPT_USED` (single-use). If attempt is `timed_out` → 409 `ORDER_NOT_PAYABLE` after failing the order. If `now > attempt.deadline_at` and the attempt is a timeout-card attempt → proceed to timeout outcome.
7. Hold check: `holds.status='active' AND expires_at > now` required. If not → order → `expired`, release (idempotent), store the 409 `HOLD_EXPIRED` response under the key, COMMIT, return 409 (R30). Even if another student now owns the seat, nothing is sold.
8. Outcome by test card (stored only as `last4` + outcome on the attempt):
   - **success:** `UPDATE orders SET status='paid', paid_at=now WHERE id=? AND status='pending_payment'` (changes=1); `UPDATE holds SET status='converted'` (`WHERE status='active' AND expires_at > now`, changes=1); `UPDATE seats SET status='sold' WHERE id IN (...) AND status='held'` (changes = seat_count, else rollback → 409 `SEAT_UNAVAILABLE`); `UPDATE hold_seats SET active=0`; insert one ticket per seat (`code` = 24-char base32 from `crypto.randomBytes(15)` → ~120 bits; R26); attempt → `succeeded`. Store 200 response under the key. COMMIT. Return `{ status:'paid', tickets:[{id, code, seatLabel}] }`.
   - **declined:** attempt → `declined`; order → `failed`, `failure_reason='declined'`; hold → `released`; seats → `available`; hold_seats.active=0; store 200 response `{status:'failed', failureReason:'declined'}`.
   - **timeout:** attempt → `timed_out`; order → `failed`, `failure_reason='gateway_timeout'`; hold → `released`; seats → `available`; store 200 `{status:'failed', failureReason:'gateway_timeout'}`.
9. On any thrown error → ROLLBACK (idempotency row is inside the same transaction, so no partial store).

**Timeout rule (decided):** the timeout card is deterministic and testable without waiting: `POST /api/orders/{id}/payment-attempts` with `4000 0000 0000 9995` creates an attempt with `deadline_at = min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)`; until the deadline the order stays `pending_payment` and a confirm before the deadline returns 200 `{ status: 'pending_payment' }` without changing state (the client polls `GET /api/orders/{id}`); a confirm at/after `deadline_at`, the lazy expiry on any read, or the 30 s sweep marks the attempt `timed_out` and fails the order with `gateway_timeout`, releasing the hold and freeing the seats (returning 200 `{status:'failed', failureReason:'gateway_timeout'}`). A later success confirm for that order → 409 `ORDER_NOT_PAYABLE` (R29).

**Cancel** (`payment-cancel`): owner, order `pending_payment` → order `cancelled`, current `created` attempt → `cancelled`, hold → `released`, seats → `available`; idempotent if already `cancelled` (200). On terminal other status → 409 `ORDER_NOT_PAYABLE`.

**Retention:** `idempotency_keys` rows are kept ≥ 24 h (sweep deletes older than 24 h). Key is scoped per key globally (primary key) but the stored `order_id` is verified against the path id: a key used on order A then sent on order B has a different `request_hash` (includes orderId) → 422 `IDEMPOTENCY_KEY_REUSED`.

## 8. Validation and error catalogue (R44, R45)

- **Validation:** zod schemas in `src/shared/schemas.ts` used by the API (`validate` middleware for params/query/body) and by the SPA for client-side hints. Bodies are `.strict()` (unknown fields → 400 `VALIDATION_FAILED`). Path ids must match UUID v4 regex → 422 `VALIDATION_FAILED` with `fields` (e.g. `seatIds: "شناسه صندلی نامعتبر است"`). Query numbers coerced and bounded (`page` ≥ 1, `pageSize` 1–50 default 20; R14). Never accepted from the client: `role`, `status`, `price_toman`, `total_toman`, `seat_count`, `paid_at`, `user_id` (R44).
- **Error envelope:** `{ "error": { "code": "SEAT_UNAVAILABLE", "message": "صندلی انتخاب‌شده در دسترس نیست.", "fields"?: [{ "field": "seatIds", "message": "..." }], "details"?: { "conflicts": ["A-2"] } } }`. `details` is only used for `SEAT_UNAVAILABLE` (conflict labels) and `RATE_LIMITED` (`retryAfterSeconds`). Unknown routes under `/api/*` return the JSON envelope 404 `NOT_FOUND`; in production any non-`/api` GET serves the SPA (404 page for unknown client routes); in dev the SPA is on Vite. 500 `INTERNAL_ERROR` returns a generic Persian message; the stack is logged server-side with a request id only.
- **Catalogue:**

| Code | HTTP | When | Persian message (example) |
|---|---|---|---|
| `VALIDATION_FAILED` | 400 / 422 | schema violation; 422 when field-level `fields` present, 400 for malformed JSON/unknown fields | «اطلاعات ارسالی نامعتبر است.» |
| `INVALID_CREDENTIALS` | 401 | wrong email or password (same body both cases) | «ایمیل یا رمز عبور نادرست است.» |
| `EMAIL_TAKEN` | 409 | duplicate email at registration | «ثبت‌نام با این ایمیل امکان‌پذیر نیست.» |
| `UNAUTHENTICATED` | 401 | no/invalid session cookie | «برای ادامه باید وارد شوید.» |
| `SESSION_EXPIRED` | 401 | idle/absolute expiry | «نشست شما منقضی شده است؛ دوباره وارد شوید.» |
| `FORBIDDEN` | 403 | role/ownership violation | «دسترسی مجاز نیست.» |
| `CSRF_FAILED` | 403 | Origin/CSRF token mismatch | «درخواست نامعتبر است.» |
| `NOT_FOUND` | 404 | unknown route or resource | «موردی یافت نشد.» |
| `RATE_LIMITED` | 429 | login/registration limits | «تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کنید.» |
| `HOLD_LIMIT` | 429 | ≥ 3 active holds (R22) | «حداکثر تعداد رزرو هم‌زمان فعال است.» |
| `SEAT_UNAVAILABLE` | 409 | seat no longer available at claim | «صندلی انتخاب‌شده در دسترس نیست.» |
| `SEAT_NOT_IN_EVENT` | 422 | seat id not in event | «صندلی انتخاب‌شده متعلق به این رویداد نیست.» |
| `EVENT_CANCELLED` | 409 | hold on cancelled event | «این رویداد لغو شده است.» |
| `EVENT_STARTED` | 409 | hold on started event | «زمان این رویداد شروع شده است.» |
| `HOLD_EXPIRED` | 409 | checkout/confirm on expired/released hold | «مهلت رزرو صندلی به پایان رسید.» |
| `HOLD_NOT_FOUND` | 404 | unknown hold id | «رزرو یافت نشد.» |
| `ORDER_NOT_PAYABLE` | 409 | payment on failed/cancelled/expired order | «پرداخت این سفارش دیگر امکان‌پذیر نیست.» |
| `AMOUNT_MISMATCH` | 422 | confirm amount ≠ stored total | «مبلغ پرداخت با مبلغ سفارش هم‌خوانی ندارد.» |
| `IDEMPOTENCY_KEY_REUSED` | 422 | same key, different payload | «کلید درخواست تکراری با داده متفاوت است.» |
| `PAYMENT_ATTEMPT_USED` | 409 | attempt already used/not `created` | «این تلاش پرداخت قبلاً استفاده شده است.» |
| `SEAT_IN_USE` | 409 | admin edit removes/relabels held or sold seat | «صندلی فروخته‌شده یا رزروشده قابل حذف نیست.» |
| `INTERNAL_ERROR` | 500 | unexpected error | «خطای داخلی رخ داد؛ دوباره تلاش کنید.» |

## 9. Security headers and transport (R48)

`security-headers` middleware runs first on every response (API and SPA static):

```text
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
Cache-Control: no-store            (on /api/* responses)
Strict-Transport-Security: max-age=31536000; includeSubDomains   (NODE_ENV=production only)
```

Notes: Vite builds without inline scripts/styles (no `'unsafe-inline'`); the dev server does not send CSP (Vite HMR needs eval/websocket) — CSP is enforced in production build and verified by Supertest on the API in all modes. `x-powered-by` disabled. Cookies as in §6. JSON body limit 100 KB; `express.json({ strict: true })`.

## 10. Frontend architecture (ADR 0006)

- **Routing** (React Router v7 data mode, `createBrowserRouter`): `/` (event list), `/events/:id` (detail + seat map), `/checkout/:holdId`, `/payment/:orderId` (gateway page), `/payment/:orderId/result`, `/tickets`, `/login`, `/register`, `/admin/events`, `/admin/events/new`, `/admin/events/:id/edit`, `/admin/reservations`, `/403`, `*` → 404. Route guards: `RequireAuth` (redirects to `/login?next=<path>` on 401), `RequireRole('admin')` (renders 403 page for students — server still enforces, R42).
- **Data layer:** TanStack Query v5 + a thin typed `apiFetch` client generated-shaped from `api/openapi.yaml` (`src/api/types.gen.ts`, hand-maintained in stage 5, checked by `tsc`). Rationale: caching, retry, loading/error states, `onError` 401 → redirect to login with `next`, 403 → 403 page, `retry: (n, err) => err.status >= 500 && n < 2` (R56). Mutations: holds, checkout, payment attempt/confirm/cancel, admin CRUD. `X-CSRF-Token` header added automatically for non-GET from the `csrf` cookie. Confirm mutation generates `crypto.randomUUID()` as `Idempotency-Key` once per attempt (kept in component state so retries reuse it).
- **Rendering:** CSR; no SSR. Code-split admin routes (`React.lazy`) and the payment route. Initial JS budget ≤ 250 KB gz: React 19 + Router + TanStack Query + small helpers; `jalaali-js` (~4 KB) loaded lazily only when `Intl` persian check fails (it should not on modern browsers).
- **Formatting module** `src/lib/format.ts`: `toPersianDigits`, `normalizeDigits` (Persian/Arabic → Latin for numeric inputs, R50), `formatToman(n)` → `"۱۲۰٬۰۰۰ تومان"` (group separator U+066C), `formatJalaliDateTime(iso)` → `"شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰"` in `Asia/Tehran`. Jalali uses `Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', ... })` after a one-time capability check `resolvedOptions().calendar === 'persian'`; if not, `jalaali-js` `toJalaali` + Persian month/weekday tables (ADR 0005). All display goes through this module; API/DB stay ISO UTC. Unit tests cover Nowruz boundary (1405-12-29 → 1406-01-01) and leap year (1403).
- **Seat map** (`SeatMap.tsx`): `role="grid"` with `role="row"`/`role="gridcell"`; each seat is a `<button>` (inside gridcell) with `aria-label="ردیف ۲، صندلی ۵، در دسترس"` (or `رزروشده` / `فروخته‌شده`), `aria-pressed` for selected, `aria-disabled="true"` for held/sold, min 24×24 px target (actually 40×40 on desktop, ≥ 32 on mobile), roving tabindex with Arrow keys, Home/End, Enter/Space toggles, visible focus ring (2px + offset, contrast ≥ 3:1). Status also shown by icon/pattern, not colour only. Selection is client-side state until "ادامه و رزرو" calls `POST /api/holds`; 409 `SEAT_UNAVAILABLE` refreshes the map and announces via `role="alert"`.
- **Countdown** (`Countdown.tsx`): computes remaining from server `expires_at` (not local clock arithmetic alone; offset from `Date` header if needed); Persian digits; `aria-live="polite"` region announces at 2 min and 30 s thresholds once each; at zero shows a Persian alert and invalidates the event query so the map refreshes (R55); respects `prefers-reduced-motion` (no pulsing).
- **Styling:** plain CSS with logical properties (`margin-inline-start`, `padding-block`, `inset-inline-end`, `text-align: start`) and `dir`-agnostic components; tokens consumed from `docs/ux/design-tokens.md` as CSS custom properties in `src/styles/tokens.css` (a single `:root` block copied verbatim from the UX token table; no tokens are invented or redefined in this stage). Component CSS files co-located by feature. No CSS framework. Numeric/card inputs get `dir="ltr"` locally (R24). Fonts self-hosted (no external requests — CSP `default-src 'self'`).
- **Accessibility:** `<html lang="fa" dir="rtl">`; skip link; landmarks; `ErrorSummary` with `role="alert"` linking fields via `aria-describedby` + `aria-invalid`; show/hide password toggle; `autocomplete` attributes (`email`, `current-password`, `new-password`, `name`); no CAPTCHA (R53, R54).
- **States:** one `StateView` component renders loading (skeleton, `aria-busy`), empty (Persian copy + icon), error (Persian message + retry button) for every query (R56).

## 11. API surface summary (contract in `api/openapi.yaml`)

23 operations: auth (4: register, login, logout, me), events (2: list, detail), holds (4: create, get, delete/release, checkout), orders (2: list, get), payments (3: attempt, confirm, cancel), tickets (2: list, get), admin (5: events list, create, patch, cancel, reservations), health (1). Every operation has `operationId`, `tags`, `summary`, parameters, requestBody, responses, and `x-authz: { roles, ownership }`. Public: events list/detail, health, register, login. Student-owned: holds, orders, payments, tickets. Admin: `/api/admin/*` (also allowed for admin on student-owned endpoints, ownership bypassed). Full matrix in `specs/001/permission-matrix.md`.

Pagination: list endpoints return `{ items: [...], meta: { page, pageSize, total, totalPages } }`. Dates in filters (`from`, `to`) accept either Jalali `YYYY/MM/DD` (Persian or Latin digits) or ISO date `YYYY-MM-DD`; Jalali dates are converted to `Asia/Tehran` day boundaries (start 00:00:00+03:30, end 23:59:59.999+03:30, fixed +03:30 since Iran abolished DST in 2022) then compared with `start_at` (R11).

## 12. Rendering strategy per page

| Route | Data | Rendering | Notes |
|---|---|---|---|
| `/` | `GET /api/events?q&from&to&page` | CSR list; query params in URL (`useSearchParams`) | filters normalise digits; empty state |
| `/events/:id` | `GET /api/events/{id}` | CSR; seat grid; poll refresh on window focus + after hold/expiry | guests can select seats → prompted to login preserving selection? (no: selection lost; redirect to login with `next`) |
| `/checkout/:holdId` | `GET /api/holds/{id}` + event detail | CSR; countdown; confirm checkout | 409 `HOLD_EXPIRED` → Persian alert + back to event |
| `/payment/:orderId` | `GET /api/orders/{id}` | CSR; card form (`dir="ltr"` inputs), amount Persian digits, cancel | creates attempt on submit, then confirm with Idempotency-Key |
| `/payment/:orderId/result` | `GET /api/orders/{id}` | CSR; success/declined/timeout/cancelled/expired states | success lists ticket codes |
| `/tickets` | `GET /api/tickets` | CSR | paid + refunded with refund amount |
| `/login`, `/register` | mutations | CSR | redirect to `next` or `/` |
| `/admin/events`, `/admin/events/new`, `/admin/events/:id/edit`, `/admin/reservations` | admin API | lazy-loaded chunk | 403 page for students |

## 13. NFR plan

| Target | Design measure | Verification |
|---|---|---|
| p95 ≤ 300 ms reads, ≤ 500 ms writes (50 users) | synchronous SQLite with indexes; no N+1; lazy expiry is one indexed UPDATE; list queries limited | stage 6 autocannon/k6 script |
| ≥ 100 parallel double-claim per seat, 0 anomalies | `BEGIN IMMEDIATE` + conditional UPDATE + `ux_active_claim`; synchronous driver serialises writers; busy_timeout 5000 | test in `test-strategy.md` §concurrency + invariant SQL §4.2 |
| WAL, foreign_keys, busy_timeout, one tx per transition | `connection.ts` pragmas; services wrap transitions in `tx()` helper | integration test reads `PRAGMA` values; code review |
| Lighthouse mobile Perf ≥ 90, A11y ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1; initial JS ≤ 250 KB gz | route-level code splitting, no UI library, self-hosted subset font (`font-display: swap`), fixed seat grid dimensions | `vite build` size check (fail if > 250 KB gz), Lighthouse CI local |
| WCAG 2.2 AA, axe 0 critical/serious | §10 patterns; axe-core in Playwright on every page | E2E a11y spec |
| 401/403 on every protected route, IDOR matrix 100% | central `requireAuth`/`requireRole`/`requireOwner`; permission-matrix table-driven test | integration tests generated from `permission-matrix.md` |
| Privacy: PII limited; no card data | schema fields; logger redaction; no PII in URLs | log grep test (R47) + bundle scan |
| Reliability: restart preserves state | all state in SQLite; sweep derived from `expires_at` | integration test: close/reopen DB, expiry continues |
| Time: ISO UTC storage, Jalali display | §10 formatting module | unit tests Nowruz/leap |

## 14. Environment variables (`.env.example`)

| Var | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | API port |
| `NODE_ENV` | `development` | `production` enables Secure cookies, HSTS, static SPA |
| `DATABASE_PATH` | `db/data/app.db` | SQLite file |
| `APP_ORIGIN` | `http://localhost:5173` (dev) / `http://localhost:3001` (prod) | Origin check for CSRF |
| `HOLD_TTL_SECONDS` | `600` | hold TTL (R15) |
| `PAYMENT_TIMEOUT_SECONDS` | `120` | gateway timeout (R24, R29) |
| `SESSION_ABSOLUTE_HOURS` | `12` | R9 |
| `SESSION_IDLE_HOURS` | `2` | R9 |
| `HOLD_LIMIT` | `3` | R22 |
| `MAX_SEATS_PER_HOLD` | `6` | R15 |
| `LOGIN_MAX_FAILS` / `LOGIN_WINDOW_MINUTES` | `5` / `15` | R7 |
| `IP_MAX_AUTH_PER_WINDOW` | `20` | R7 |
| `IDEMPOTENCY_TTL_HOURS` | `24` | R25 |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | — | seed only (R37) |
| `TRUST_PROXY` | unset | set to `1` behind a proxy so `req.ip` is correct |

All TTLs are read once at startup into a config object (`src/api/config.ts`) and injected; tests override via env before importing the app.

## 15. Decisions, assumptions, unverified

Decisions (ADRs):
- ADR 0001 — Stack and layout: Node 24 + Express 5 + TypeScript API, React 19 + Vite SPA, `node:sqlite`, `api/openapi.yaml` contract-first.
- ADR 0002 — SQLite driver and no-double-booking: `node:sqlite` `DatabaseSync` over better-sqlite3 (no native build on Windows); `BEGIN IMMEDIATE` + conditional UPDATE + partial unique index; WAL; single process.
- ADR 0003 — Session auth: opaque 256-bit token, SHA-256 stored, bcryptjs cost 12, CSRF double-submit + Origin, DB-backed rate limits.
- ADR 0004 — Simulated payment gateway and idempotency: test-card table, single-use attempts, Idempotency-Key with request hash and stored response, server-side amounts, timeout rule.
- ADR 0005 — Jalali calendar and RTL formatting: `Intl` `fa-IR-u-ca-persian` with `resolvedOptions()` check, `jalaali-js` fallback, `Asia/Tehran`, Persian digits, CSS logical properties.
- ADR 0006 — Frontend state and styling: React Router + TanStack Query + typed fetch client, plain CSS with design tokens from `docs/ux/design-tokens.md`.

Assumptions:
- Single Node process, single SQLite file, no multi-node (matches out-of-scope).
- `Asia/Tehran` is fixed UTC+03:30 for all dates in scope (Iran DST abolished 2022); `Intl` with `timeZone: 'Asia/Tehran'` handles it regardless.
- `node:sqlite` `DatabaseSync` in Node 24.21 supports `prepare/run/get/all/exec` with `changes`/`lastInsertRowid` and `PRAGMA` via `exec`/`prepare().get()`. If any API differs, adapter shim in `connection.ts` isolates it.
- bcryptjs cost 12 hashing time ~200–300 ms on this machine (acceptable for login/register at 50 users; measured in stage 6).
- Vite dev proxy target `http://localhost:3001`; the SPA never calls a cross-origin URL in production.

Unverified (carry into stage 5/6):
- SQLite partial unique index `CREATE UNIQUE INDEX ... WHERE` on the `node:sqlite` bundled SQLite version — expected supported; confirm with a migration test.
- WAL + `busy_timeout` behaviour with 100+ concurrent claim attempts on Windows — measure in the concurrency test; synchronous single-connection design makes writer contention mostly moot, but the test still runs against the real driver.
- `node:sqlite` API surface details in Node 24.21 (exact `DatabaseSync` option names, `changes` property) — confirm when writing `connection.ts`.
- `Intl` `fa-IR-u-ca-persian` availability in the target browsers and Node — verified at runtime by `resolvedOptions()`, fallback tested.
- jalaali-js leap-year algorithm details — covered by unit tests across known leap years.
