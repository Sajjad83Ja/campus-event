// Shared fixtures for tests/integration/db/** (not a test file).
// Every test opens its own temp-file SQLite database under os.tmpdir() and removes it after.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { applySchema } from '../../../src/api/db/schema';

/** Synthetic timestamps: far future so "active" fixtures never expire while the tests run. */
export const FIXED_NOW = '2026-12-27T10:00:00.000Z';
export const FUTURE_START = '2099-01-02T15:30:00.000Z';
export const FUTURE_END = '2099-01-02T18:00:00.000Z';
export const ACTIVE_HOLD_EXPIRES = '2099-01-01T00:00:00.000Z';
export const PAST_EXPIRES = '2000-01-01T00:00:00.000Z';

export interface TempDb {
  dir: string;
  path: string;
  db: Db;
  cleanup(): void;
}

/** Creates a fresh temp-directory SQLite file database (schema applied unless `schema: false`). */
export function createTempDb(options: { schema?: boolean; path?: string } = {}): TempDb {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-db-'));
  const path = options.path ?? join(dir, 'test.db');
  const db = openDatabase(path);
  if (options.schema !== false) applySchema(db);
  return {
    dir,
    path,
    db,
    cleanup() {
      try {
        db.close();
      } catch {
        // already closed by the test (e.g. reopen test)
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A path inside a fresh temp directory that does not exist yet (for missing-DB cases). */
export function tempDirPath(filename = 'test.db'): { dir: string; path: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-db-'));
  return { dir, path: join(dir, filename), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'admin';
}

export function insertUser(
  db: Db,
  overrides: Partial<{ id: string; email: string; name: string; role: 'student' | 'admin'; passwordHash: string }> = {},
): UserRow {
  const id = overrides.id ?? randomUUID();
  const email = overrides.email ?? `user-${id.slice(0, 8)}@campus.test`;
  const name = overrides.name ?? 'دانشجوی آزمایشی';
  const role = overrides.role ?? 'student';
  db.run(
    'INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    name,
    email,
    overrides.passwordHash ?? '$2b$12$fixturefixturefixturefixturefixturefixturefixturefixturefi',
    role,
    FIXED_NOW,
  );
  return { id, email, name, role };
}

export interface SeatFixture {
  id: string;
  eventId: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  status: string;
}

export interface EventFixture {
  id: string;
  seats: SeatFixture[];
}

export function insertEvent(
  db: Db,
  overrides: Partial<{
    id: string;
    title: string;
    status: 'draft' | 'published' | 'cancelled';
    priceToman: number;
    rows: number;
    seatsPerRow: number;
    startAt: string;
    endAt: string;
  }> = {},
): EventFixture {
  const id = overrides.id ?? randomUUID();
  const rows = overrides.rows ?? 1;
  const seatsPerRow = overrides.seatsPerRow ?? 2;
  db.run(
    `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    overrides.title ?? 'رویداد آزمایشی',
    '',
    'سالن آزمایشی',
    overrides.startAt ?? FUTURE_START,
    overrides.endAt ?? FUTURE_END,
    overrides.priceToman ?? 120000,
    overrides.status ?? 'published',
    rows,
    seatsPerRow,
    FIXED_NOW,
    FIXED_NOW,
  );
  const seats: SeatFixture[] = [];
  const insertSeat = db.prepare(
    'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (let r = 0; r < rows; r += 1) {
    const rowLabel = String.fromCharCode(65 + r);
    for (let n = 1; n <= seatsPerRow; n += 1) {
      const seatId = randomUUID();
      const label = `${rowLabel}-${n}`;
      insertSeat.run(seatId, id, rowLabel, n, label, 'available');
      seats.push({ id: seatId, eventId: id, rowLabel, seatNumber: n, label, status: 'available' });
    }
  }
  return { id, seats };
}

export function insertHold(
  db: Db,
  opts: {
    userId: string;
    eventId: string;
    id?: string;
    status?: 'active' | 'converted' | 'released' | 'expired';
    expiresAt?: string;
  },
): string {
  const id = opts.id ?? randomUUID();
  db.run(
    'INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    opts.userId,
    opts.eventId,
    opts.status ?? 'active',
    opts.expiresAt ?? ACTIVE_HOLD_EXPIRES,
    FIXED_NOW,
    FIXED_NOW,
  );
  return id;
}

export function insertHoldSeat(
  db: Db,
  opts: { holdId: string; seatId: string; eventId: string; active: 0 | 1 },
): void {
  db.run(
    'INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?, ?, ?, ?)',
    opts.holdId,
    opts.seatId,
    opts.eventId,
    opts.active,
  );
}

export function setSeatStatus(db: Db, seatId: string, status: 'available' | 'held' | 'sold'): void {
  db.run('UPDATE seats SET status = ? WHERE id = ?', status, seatId);
}

export function insertOrder(
  db: Db,
  opts: {
    userId: string;
    holdId: string;
    eventId: string;
    status: 'pending_payment' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'refunded';
    id?: string;
    totalToman?: number;
    seatCount?: number;
    failureReason?: 'declined' | 'gateway_timeout' | null;
    refundAmount?: number | null;
    refundedAt?: string | null;
    paidAt?: string | null;
  },
): string {
  const id = opts.id ?? randomUUID();
  db.run(
    `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, refund_amount, refunded_at, failure_reason, created_at, paid_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    opts.userId,
    opts.holdId,
    opts.eventId,
    opts.status,
    opts.totalToman ?? 120000,
    opts.seatCount ?? 1,
    opts.refundAmount ?? null,
    opts.refundedAt ?? null,
    opts.failureReason ?? null,
    FIXED_NOW,
    opts.paidAt ?? (opts.status === 'paid' || opts.status === 'refunded' ? FIXED_NOW : null),
    FIXED_NOW,
  );
  return id;
}

let ticketCounter = 0;

/** 24-char base32 ticket code matching TICKET_CODE_REGEX, unique per call. */
export function nextTicketCode(): string {
  ticketCounter += 1;
  const base = ticketCounter.toString(32).toUpperCase().padStart(4, '0');
  return `${base}${'A'.repeat(24 - base.length)}`;
}

export function insertTicket(
  db: Db,
  opts: {
    orderId: string;
    userId: string;
    seatId: string;
    eventId: string;
    status?: 'valid' | 'refunded';
    code?: string;
    id?: string;
  },
): string {
  const id = opts.id ?? randomUUID();
  db.run(
    'INSERT INTO tickets (id, code, order_id, user_id, seat_id, event_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    opts.code ?? nextTicketCode(),
    opts.orderId,
    opts.userId,
    opts.seatId,
    opts.eventId,
    opts.status ?? 'valid',
    FIXED_NOW,
  );
  return id;
}
