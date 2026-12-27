-- Campus Event — SQLite schema (source of truth: specs/001/design.md §3).
-- Applied by src/api/db/schema.ts (applySchema) and safe to run more than once:
-- every object uses IF NOT EXISTS. Never uses INSERT OR REPLACE (see ADR 0002).
--
-- Seed vs. runtime pragmas (design §3 notes):
--   * journal_mode = WAL is persistent in the database file (set once at creation).
--   * foreign_keys, busy_timeout and synchronous are per-connection; connection.ts
--     sets them on every open as well.
-- For an in-memory database (:memory:), SQLite keeps journal_mode = 'memory'
-- and ignores the WAL request without error.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,                         -- uuid v4 (crypto.randomUUID)
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  email         TEXT NOT NULL COLLATE NOCASE UNIQUE,     -- stored trimmed + lowercased
  password_hash TEXT NOT NULL,                            -- bcryptjs $2b$12$...
  role          TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','admin')),
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id            TEXT PRIMARY KEY,                         -- sha256(token) hex; raw token only in cookie
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL,                            -- login time (absolute expiry base)
  last_seen_at  TEXT NOT NULL,                            -- idle expiry base; touched at most every 60 s
  expires_at    TEXT NOT NULL                             -- created_at + SESSION_ABSOLUTE_HOURS
);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL CHECK (kind IN ('login_fail','login_ip','register_ip')),
  email       TEXT,                                       -- lowercased; NULL for IP-only rows
  ip          TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_login_attempts_email ON login_attempts(email, created_at);
CREATE INDEX IF NOT EXISTS ix_login_attempts_ip ON login_attempts(ip, kind, created_at);

CREATE TABLE IF NOT EXISTS events (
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

CREATE TABLE IF NOT EXISTS seats (
  id          TEXT PRIMARY KEY,
  event_id    TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  row_label   TEXT NOT NULL,                              -- 'A','B',... (ASCII label in DB)
  seat_number INTEGER NOT NULL CHECK (seat_number >= 1),
  label       TEXT NOT NULL,                              -- 'A-1' (displayed as 'ردیف ۱، صندلی ۱')
  status      TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','held','sold')),
  UNIQUE (event_id, row_label, seat_number),
  UNIQUE (event_id, label)
);
CREATE INDEX IF NOT EXISTS ix_seats_event_status ON seats(event_id, status);

CREATE TABLE IF NOT EXISTS holds (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  event_id    TEXT NOT NULL REFERENCES events(id),
  status      TEXT NOT NULL CHECK (status IN ('active','converted','released','expired')),
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_holds_user_status ON holds(user_id, status);
CREATE INDEX IF NOT EXISTS ix_holds_event_status ON holds(event_id, status, expires_at);

CREATE TABLE IF NOT EXISTS hold_seats (
  hold_id   TEXT NOT NULL REFERENCES holds(id) ON DELETE CASCADE,
  seat_id   TEXT NOT NULL REFERENCES seats(id),
  event_id  TEXT NOT NULL REFERENCES events(id),          -- denormalized for the unique index
  active    INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  PRIMARY KEY (hold_id, seat_id)
);

-- I1 enforced by the database: at most one active claim (held or sold) per seat.
CREATE UNIQUE INDEX IF NOT EXISTS ux_active_claim ON hold_seats(event_id, seat_id) WHERE active = 1;
CREATE INDEX IF NOT EXISTS ix_hold_seats_seat ON hold_seats(seat_id);

CREATE TABLE IF NOT EXISTS orders (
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
CREATE INDEX IF NOT EXISTS ix_orders_user_created ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_orders_event_status ON orders(event_id, status);
CREATE INDEX IF NOT EXISTS ix_orders_hold ON orders(hold_id);

CREATE TABLE IF NOT EXISTS payment_attempts (
  id            TEXT PRIMARY KEY,
  order_id      TEXT NOT NULL REFERENCES orders(id),
  status        TEXT NOT NULL CHECK (status IN ('created','used','succeeded','declined','cancelled','timed_out')),
  last4         TEXT CHECK (last4 IS NULL OR (length(last4) = 4 AND last4 GLOB '[0-9][0-9][0-9][0-9]')),
  amount_toman  INTEGER NOT NULL,                             -- copied from orders.total_toman at attempt creation
  deadline_at   TEXT NOT NULL,                                -- min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_payment_attempts_order ON payment_attempts(order_id, status);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key             TEXT PRIMARY KEY,                           -- client UUID v4 (<= 255 chars)
  order_id        TEXT NOT NULL REFERENCES orders(id),
  request_hash    TEXT NOT NULL,                              -- sha256 of canonical confirm payload
  response_status INTEGER NOT NULL,
  response_body   TEXT NOT NULL,                              -- JSON text of the stored response
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_idempotency_created ON idempotency_keys(created_at);

CREATE TABLE IF NOT EXISTS tickets (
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
CREATE INDEX IF NOT EXISTS ix_tickets_user ON tickets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_tickets_order ON tickets(order_id);
