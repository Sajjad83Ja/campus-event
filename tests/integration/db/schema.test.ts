// Schema, PRAGMA and DB-constraint tests (design §3, §4; R16, R26).
// Direct SQL proves the constraints hold even if application code regresses.
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ErrorCode } from '@shared/error-codes';
import { DbError, isDbError, openDatabase, type Db } from '../../../src/api/db/connection';
import { applySchema, listTables, SCHEMA_TABLES } from '../../../src/api/db/schema';
import {
  FIXED_NOW,
  createTempDb,
  insertEvent,
  insertHold,
  insertHoldSeat,
  insertOrder,
  insertTicket,
  insertUser,
  nextTicketCode,
  tempDirPath,
  type TempDb,
} from './helpers';

const cleanups: Array<() => void> = [];

function track(temp: TempDb): TempDb {
  cleanups.push(() => temp.cleanup());
  return temp;
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function expectDbError(fn: () => unknown, code: ErrorCode): DbError {
  try {
    fn();
  } catch (err) {
    expect(isDbError(err), `expected a DbError, got: ${String(err)}`).toBe(true);
    const dbErr = err as DbError;
    expect(dbErr.code).toBe(code);
    return dbErr;
  }
  throw new Error(`expected the statement to throw ${code}`);
}

function causeMessage(err: DbError): string {
  return err.cause instanceof Error ? err.cause.message : '';
}

function pragma<T extends Record<string, unknown>>(db: Db, name: string): T {
  const row = db.get<T>(`PRAGMA ${name}`);
  if (!row) throw new Error(`PRAGMA ${name} returned no row`);
  return row;
}

describe('schema @R16', () => {
  it('@R16 applySchema creates every table and index from design §3 and is safe to apply twice', () => {
    const temp = track(createTempDb({ schema: false }));
    applySchema(temp.db);

    expect(listTables(temp.db)).toEqual([...SCHEMA_TABLES].sort());

    // Applying again must be a harmless no-op (IF NOT EXISTS everywhere).
    expect(() => applySchema(temp.db)).not.toThrow();
    expect(listTables(temp.db)).toEqual([...SCHEMA_TABLES].sort());

    const indexes = temp.db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'")
      .map((row) => row.name)
      .sort();
    expect(indexes).toEqual(
      [
        'ix_hold_seats_seat',
        'ix_holds_event_status',
        'ix_holds_user_status',
        'ix_idempotency_created',
        'ix_login_attempts_email',
        'ix_login_attempts_ip',
        'ix_orders_event_status',
        'ix_orders_hold',
        'ix_orders_user_created',
        'ix_payment_attempts_order',
        'ix_seats_event_status',
        'ix_sessions_user',
        'ix_tickets_order',
        'ix_tickets_user',
        'ux_active_claim',
      ].sort(),
    );

    // The partial unique index must keep its WHERE clause (the I1 backstop).
    const activeClaim = temp.db.get<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'ux_active_claim'",
    );
    expect(activeClaim?.sql).toMatch(/CREATE UNIQUE INDEX .*ux_active_claim.*ON hold_seats\(event_id, seat_id\)\s+WHERE active = 1/i);
  });

  it('@R16 sets per-connection PRAGMAs: journal_mode=wal, foreign_keys=1, busy_timeout=5000, synchronous=NORMAL', () => {
    const temp = track(createTempDb());

    expect(pragma<{ journal_mode: string }>(temp.db, 'journal_mode').journal_mode).toBe('wal');
    expect(pragma<{ foreign_keys: number }>(temp.db, 'foreign_keys').foreign_keys).toBe(1);
    expect(pragma<{ timeout: number }>(temp.db, 'busy_timeout').timeout).toBe(5000);
    // synchronous = 1 is NORMAL (0 OFF, 1 NORMAL, 2 FULL, 3 EXTRA).
    expect(pragma<{ synchronous: number }>(temp.db, 'synchronous').synchronous).toBe(1);
  });

  it('@R16 supports an in-memory database for fast unit-style tests', () => {
    const db = openDatabase(':memory:');
    cleanups.push(() => db.close());
    applySchema(db);

    // SQLite cannot use WAL for :memory:; it stays in 'memory' mode without error.
    expect(pragma<{ journal_mode: string }>(db, 'journal_mode').journal_mode).toBe('memory');
    expect(pragma<{ foreign_keys: number }>(db, 'foreign_keys').foreign_keys).toBe(1);
    expect(pragma<{ timeout: number }>(db, 'busy_timeout').timeout).toBe(5000);
    expect(listTables(db)).toEqual([...SCHEMA_TABLES].sort());
  });

  it('@R16 ux_active_claim partial unique index rejects a second active claim for the same seat', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const user = insertUser(db);
    const event = insertEvent(db);
    const [seatA, seatB] = event.seats;
    if (!seatA || !seatB) throw new Error('fixture: expected two seats');

    const hold1 = insertHold(db, { userId: user.id, eventId: event.id });
    const hold2 = insertHold(db, { userId: user.id, eventId: event.id });
    insertHoldSeat(db, { holdId: hold1, seatId: seatA.id, eventId: event.id, active: 1 });

    // Second ACTIVE claim on the same (event_id, seat_id) -> UNIQUE violation -> 409 SEAT_UNAVAILABLE.
    const err = expectDbError(
      () => insertHoldSeat(db, { holdId: hold2, seatId: seatA.id, eventId: event.id, active: 1 }),
      'SEAT_UNAVAILABLE',
    );
    expect(err.status).toBe(409);
    expect(causeMessage(err)).toContain('UNIQUE constraint failed: hold_seats.event_id, hold_seats.seat_id');

    // Inactive history rows for the same seat are allowed (active = 0 is outside the partial index).
    expect(() => insertHoldSeat(db, { holdId: hold2, seatId: seatA.id, eventId: event.id, active: 0 })).not.toThrow();
    // A different seat can still be actively claimed.
    expect(() => insertHoldSeat(db, { holdId: hold2, seatId: seatB.id, eventId: event.id, active: 1 })).not.toThrow();
  });

  it('@R16 tickets UNIQUE(seat_id) rejects a second ticket for the same seat', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const user = insertUser(db);
    const event = insertEvent(db);
    const [seatA, seatB] = event.seats;
    if (!seatA || !seatB) throw new Error('fixture: expected two seats');

    const hold1 = insertHold(db, { userId: user.id, eventId: event.id });
    const order1 = insertOrder(db, { userId: user.id, holdId: hold1, eventId: event.id, status: 'paid' });
    const hold2 = insertHold(db, { userId: user.id, eventId: event.id });
    const order2 = insertOrder(db, { userId: user.id, holdId: hold2, eventId: event.id, status: 'paid' });

    const code1 = nextTicketCode();
    insertTicket(db, { orderId: order1, userId: user.id, seatId: seatA.id, eventId: event.id, code: code1 });

    const err = expectDbError(
      () => insertTicket(db, { orderId: order2, userId: user.id, seatId: seatA.id, eventId: event.id }),
      'SEAT_UNAVAILABLE',
    );
    expect(causeMessage(err)).toContain('UNIQUE constraint failed: tickets.seat_id');

    // The ticket code itself is unique too.
    const codeErr = expectDbError(
      () => insertTicket(db, { orderId: order2, userId: user.id, seatId: seatB.id, eventId: event.id, code: code1 }),
      'INTERNAL_ERROR',
    );
    expect(causeMessage(codeErr)).toContain('UNIQUE constraint failed: tickets.code');
  });

  it('@R16 orders UNIQUE(hold_id) allows only one order per hold', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const user = insertUser(db);
    const event = insertEvent(db);
    const hold = insertHold(db, { userId: user.id, eventId: event.id });
    insertOrder(db, { userId: user.id, holdId: hold, eventId: event.id, status: 'pending_payment' });

    const err = expectDbError(
      () => insertOrder(db, { userId: user.id, holdId: hold, eventId: event.id, status: 'pending_payment' }),
      'INTERNAL_ERROR',
    );
    expect(causeMessage(err)).toContain('UNIQUE constraint failed: orders.hold_id');
  });

  it('@R16 users.email is unique case-insensitively (COLLATE NOCASE) and maps to EMAIL_TAKEN', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    insertUser(db, { email: 'sara@campus.test' });

    const err = expectDbError(() => insertUser(db, { email: 'SARA@Campus.Test' }), 'EMAIL_TAKEN');
    expect(err.status).toBe(409);
    expect(causeMessage(err)).toContain('UNIQUE constraint failed: users.email');
  });

  it('@R16 CHECK constraints reject bad status, price, time, layout and refund rows', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const user = insertUser(db);
    const event = insertEvent(db);
    const seat = event.seats[0];
    if (!seat) throw new Error('fixture: expected a seat');
    const hold = insertHold(db, { userId: user.id, eventId: event.id });
    const order = insertOrder(db, { userId: user.id, holdId: hold, eventId: event.id, status: 'pending_payment' });

    const cases: Array<[string, () => unknown]> = [
      [
        'user role outside student/admin',
        () =>
          db.run(
            'INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            'u-bad-role',
            'نام معتبر',
            'bad-role@campus.test',
            'hash',
            'superadmin',
            FIXED_NOW,
          ),
      ],
      [
        'user name shorter than 2 chars',
        () =>
          db.run(
            'INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            'u-bad-name',
            'A',
            'bad-name@campus.test',
            'hash',
            'student',
            FIXED_NOW,
          ),
      ],
      [
        'event status outside draft/published/cancelled',
        () =>
          db.run(
            `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
             VALUES ('e-bad-status', 'عنوان معتبر', '', 'سالن', ?, ?, 1000, 'open', 1, 1, ?, ?)`,
            '2099-01-02T15:30:00.000Z',
            '2099-01-02T18:00:00.000Z',
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'negative price_toman',
        () =>
          db.run(
            `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
             VALUES ('e-bad-price', 'عنوان معتبر', '', 'سالن', ?, ?, -1, 'draft', 1, 1, ?, ?)`,
            '2099-01-02T15:30:00.000Z',
            '2099-01-02T18:00:00.000Z',
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'end_at not after start_at',
        () =>
          db.run(
            `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
             VALUES ('e-bad-time', 'عنوان معتبر', '', 'سالن', ?, ?, 1000, 'draft', 1, 1, ?, ?)`,
            '2099-01-02T18:00:00.000Z',
            '2099-01-02T18:00:00.000Z',
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'rows * seats_per_row above 500',
        () =>
          db.run(
            `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
             VALUES ('e-too-many', 'عنوان معتبر', '', 'سالن', ?, ?, 1000, 'draft', 501, 1, ?, ?)`,
            '2099-01-02T15:30:00.000Z',
            '2099-01-02T18:00:00.000Z',
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      ['seat status outside available/held/sold', () => db.run("UPDATE seats SET status = 'reserved' WHERE id = ?", seat.id)],
      [
        'seat_number below 1',
        () =>
          db.run(
            'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
            's-bad-number',
            event.id,
            'Z',
            0,
            'Z-0',
            'available',
          ),
      ],
      [
        'hold status outside active/converted/released/expired',
        () =>
          db.run(
            'INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
            'h-bad-status',
            user.id,
            event.id,
            'pending',
            '2099-01-01T00:00:00.000Z',
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'hold_seats.active outside 0/1',
        () =>
          db.run(
            'INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?, ?, ?, ?)',
            hold,
            seat.id,
            event.id,
            2,
          ),
      ],
      [
        'order failed without failure_reason',
        () =>
          db.run(
            `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, created_at, updated_at)
             VALUES ('o-bad-failed', ?, ?, ?, 'failed', 1000, 1, ?, ?)`,
            user.id,
            hold,
            event.id,
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'order refunded without refund_amount/refunded_at',
        () =>
          db.run("UPDATE orders SET status = 'refunded' WHERE id = ?", order),
      ],
      [
        'order seat_count above 6',
        () =>
          db.run("UPDATE orders SET seat_count = 7 WHERE id = ?", order),
      ],
      [
        'order failure_reason outside declined/gateway_timeout',
        () =>
          db.run("UPDATE orders SET status = 'failed', failure_reason = 'other' WHERE id = ?", order),
      ],
      [
        'payment attempt status outside the enum',
        () =>
          db.run(
            `INSERT INTO payment_attempts (id, order_id, status, last4, amount_toman, deadline_at, created_at, updated_at)
             VALUES ('pa-bad-status', ?, 'pending', '4242', 1000, ?, ?, ?)`,
            order,
            FIXED_NOW,
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'payment attempt last4 not 4 digits',
        () =>
          db.run(
            `INSERT INTO payment_attempts (id, order_id, status, last4, amount_toman, deadline_at, created_at, updated_at)
             VALUES ('pa-bad-last4', ?, 'created', '42a2', 1000, ?, ?, ?)`,
            order,
            FIXED_NOW,
            FIXED_NOW,
            FIXED_NOW,
          ),
      ],
      [
        'ticket status outside valid/refunded',
        () =>
          db.run(
            'INSERT INTO tickets (id, code, order_id, user_id, seat_id, event_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            't-bad-status',
            nextTicketCode(),
            order,
            user.id,
            seat.id,
            event.id,
            'used',
            FIXED_NOW,
          ),
      ],
    ];

    for (const [label, statement] of cases) {
      let caught: unknown;
      try {
        statement();
      } catch (err) {
        caught = err;
      }
      expect(caught, `${label} should be rejected`).toBeDefined();
      expect(isDbError(caught), `${label} should raise a mapped DbError`).toBe(true);
      expect((caught as DbError).code, label).toBe('INTERNAL_ERROR');
      expect(causeMessage(caught as DbError), label).toContain('CHECK constraint failed');
    }
  });

  it('@R16 foreign keys are enforced and ON DELETE CASCADE removes an event’s seats', () => {
    const temp = track(createTempDb());
    const db = temp.db;

    const fkSeat = expectDbError(
      () =>
        db.run(
          'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
          's-orphan',
          'no-such-event',
          'A',
          1,
          'A-1',
          'available',
        ),
      'INTERNAL_ERROR',
    );
    expect(causeMessage(fkSeat)).toContain('FOREIGN KEY constraint failed');

    const fkSession = expectDbError(
      () =>
        db.run(
          'INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)',
          'sess-orphan',
          'no-such-user',
          FIXED_NOW,
          FIXED_NOW,
          FIXED_NOW,
        ),
      'INTERNAL_ERROR',
    );
    expect(causeMessage(fkSession)).toContain('FOREIGN KEY constraint failed');

    const event = insertEvent(db, { rows: 2, seatsPerRow: 2 });
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats WHERE event_id = ?', event.id)?.n).toBe(4);
    db.run('DELETE FROM events WHERE id = ?', event.id);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats WHERE event_id = ?', event.id)?.n).toBe(0);
  });

  it('@R16 reopening a file database preserves data and re-applies per-connection PRAGMAs', () => {
    const temp = track(createTempDb());
    const first = insertUser(temp.db, { email: 'persist@campus.test' });
    temp.db.close();

    const reopened = openDatabase(temp.path);
    cleanups.push(() => reopened.close());

    // Per-connection PRAGMAs are set again by openDatabase (not only at schema creation).
    expect(pragma<{ foreign_keys: number }>(reopened, 'foreign_keys').foreign_keys).toBe(1);
    expect(pragma<{ timeout: number }>(reopened, 'busy_timeout').timeout).toBe(5000);
    expect(pragma<{ journal_mode: string }>(reopened, 'journal_mode').journal_mode).toBe('wal');

    const row = reopened.get<{ id: string; email: string }>('SELECT id, email FROM users WHERE id = ?', first.id);
    expect(row?.email).toBe('persist@campus.test');

    // Schema application on an existing database keeps data intact.
    applySchema(reopened);
    insertUser(reopened, { email: 'second@campus.test' });
    expect(reopened.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n).toBe(2);
  });

  it('openDatabase creates missing parent directories', () => {
    const dir = tempDirPath();
    cleanups.push(dir.cleanup);
    const nestedPath = join(dir.dir, 'nested', 'deeper', 'app.db');
    const db = openDatabase(nestedPath);
    cleanups.push(() => db.close());
    applySchema(db);
    expect(listTables(db)).toEqual([...SCHEMA_TABLES].sort());
    expect(pragma<{ journal_mode: string }>(db, 'journal_mode').journal_mode).toBe('wal');
  });
});
