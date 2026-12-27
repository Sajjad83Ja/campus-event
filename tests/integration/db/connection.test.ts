// Connection adapter tests: transaction helper, nested savepoints, error mapping, singleton.
// Atomicity is part of the R16 (no-double-booking) and R26 (one-transaction payment success) guarantees.
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDb,
  DbError,
  getDb,
  isDbError,
  mapSqliteError,
  REPO_ROOT,
  resolveDatabasePath,
  tx,
} from '../../../src/api/db/connection';
import { applySchema } from '../../../src/api/db/schema';
import { createTempDb, insertEvent, insertHold, insertHoldSeat, insertUser, tempDirPath, type TempDb } from './helpers';

const cleanups: Array<() => void> = [];

function track(temp: TempDb): TempDb {
  cleanups.push(() => temp.cleanup());
  return temp;
}

afterEach(() => {
  closeDb();
  while (cleanups.length > 0) cleanups.pop()?.();
});

function countUsers(temp: TempDb): number {
  return temp.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n ?? 0;
}

function fakeSqliteError(errcode: number, message: string): Error {
  return Object.assign(new Error(message), { code: 'ERR_SQLITE_ERROR', errcode, errstr: 'constraint failed' });
}

describe('connection tx() and mapSqliteError @R16 @R26', () => {
  it('@R16 tx() commits on success and reports inTransaction while active', () => {
    const temp = track(createTempDb());
    const { db } = temp;
    expect(db.inTransaction).toBe(false);

    const result = tx(db, () => {
      expect(db.inTransaction).toBe(true);
      insertUser(db, { email: 'tx-commit@campus.test' });
      return 'committed';
    });

    expect(result).toBe('committed');
    expect(db.inTransaction).toBe(false);
    expect(countUsers(temp)).toBe(1);
  });

  it('@R16 tx() rolls back every prior write when the callback throws and rethrows the domain error', () => {
    const temp = track(createTempDb());
    const { db } = temp;
    const domainError = Object.assign(new Error('domain failure'), { code: 'SEAT_UNAVAILABLE', status: 409 });

    let caught: unknown;
    try {
      tx(db, () => {
        insertUser(db, { email: 'tx-rollback@campus.test' });
        throw domainError;
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBe(domainError); // non-SQLite errors pass through mapSqliteError unchanged
    expect(db.inTransaction).toBe(false);
    expect(countUsers(temp)).toBe(0);
  });

  it('@R16 tx() maps SQLite constraint errors to typed DbError and rolls back prior writes', () => {
    const temp = track(createTempDb());
    const { db } = temp;
    insertUser(db, { email: 'taken@campus.test' });

    let caught: unknown;
    try {
      tx(db, () => {
        insertUser(db, { email: 'rolled-back@campus.test' });
        insertUser(db, { email: 'taken@campus.test' }); // UNIQUE(users.email)
      });
    } catch (err) {
      caught = err;
    }

    expect(isDbError(caught)).toBe(true);
    expect((caught as DbError).code).toBe('EMAIL_TAKEN');
    expect((caught as DbError).status).toBe(409);
    expect(db.inTransaction).toBe(false);
    // Only the pre-existing user remains: the first insert inside the tx was rolled back.
    expect(countUsers(temp)).toBe(1);
    expect(db.get('SELECT id FROM users WHERE email = ?', 'rolled-back@campus.test')).toBeUndefined();
  });

  it('@R16 tx() maps a ux_active_claim violation to 409 SEAT_UNAVAILABLE and leaves no partial hold', () => {
    const temp = track(createTempDb());
    const { db } = temp;
    const user = insertUser(db);
    const event = insertEvent(db);
    const seat = event.seats[0];
    if (!seat) throw new Error('fixture: expected a seat');
    const hold1 = insertHold(db, { userId: user.id, eventId: event.id });
    insertHoldSeat(db, { holdId: hold1, seatId: seat.id, eventId: event.id, active: 1 });

    let caught: unknown;
    try {
      tx(db, () => {
        const hold2 = insertHold(db, { userId: user.id, eventId: event.id });
        insertHoldSeat(db, { holdId: hold2, seatId: seat.id, eventId: event.id, active: 1 });
      });
    } catch (err) {
      caught = err;
    }

    expect(isDbError(caught)).toBe(true);
    expect((caught as DbError).code).toBe('SEAT_UNAVAILABLE');
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds')?.n).toBe(1);
  });

  it('@R16 tx() rejects async callbacks (DatabaseSync transactions cannot span awaits) and rolls back', () => {
    const temp = track(createTempDb());
    const { db } = temp;

    expect(() =>
      tx(db, () => {
        insertUser(db, { email: 'async-rollback@campus.test' });
        return Promise.resolve('too late');
      }),
    ).toThrow(/synchronous/);

    expect(db.inTransaction).toBe(false);
    expect(countUsers(temp)).toBe(0);
  });

  it('@R26 nested tx() uses a savepoint: a caught inner failure rolls back only the inner writes', () => {
    const temp = track(createTempDb());
    const { db } = temp;

    const result = tx(db, () => {
      insertUser(db, { email: 'outer-1@campus.test' });
      try {
        tx(db, () => {
          insertUser(db, { email: 'inner@campus.test' });
          throw new Error('inner failure');
        });
      } catch {
        // Outer transaction deliberately continues.
      }
      insertUser(db, { email: 'outer-2@campus.test' });
      return 'ok';
    });

    expect(result).toBe('ok');
    expect(db.inTransaction).toBe(false);
    const emails = db
      .all<{ email: string }>('SELECT email FROM users ORDER BY email')
      .map((row) => row.email);
    expect(emails).toEqual(['outer-1@campus.test', 'outer-2@campus.test']);
  });

  it('@R16 mapSqliteError maps busy/locked to retryable INTERNAL_ERROR and leaves other errors unchanged', () => {
    const busy = mapSqliteError(fakeSqliteError(5, 'database is locked'));
    expect(isDbError(busy)).toBe(true);
    expect((busy as DbError).code).toBe('INTERNAL_ERROR');
    expect((busy as DbError).status).toBe(500);
    expect((busy as DbError).retryable).toBe(true);
    expect((busy as DbError).cause).toBeInstanceOf(Error);

    const locked = mapSqliteError(fakeSqliteError(6, 'database table is locked'));
    expect((locked as DbError).retryable).toBe(true);

    const check = mapSqliteError(fakeSqliteError(275, 'CHECK constraint failed: n > 0'));
    expect((check as DbError).code).toBe('INTERNAL_ERROR');
    expect((check as DbError).retryable).toBe(false);

    const fk = mapSqliteError(fakeSqliteError(787, 'FOREIGN KEY constraint failed'));
    expect((fk as DbError).code).toBe('INTERNAL_ERROR');
    expect((fk as DbError).retryable).toBe(false);

    // Already-mapped and non-SQLite errors pass through untouched.
    const existing = new DbError('HOLD_EXPIRED');
    expect(mapSqliteError(existing)).toBe(existing);
    const plain = new Error('plain domain error');
    expect(mapSqliteError(plain)).toBe(plain);
    const stringy = 'not an error';
    expect(mapSqliteError(stringy)).toBe(stringy);
  });

  it('@R16 getDb() returns a process-wide singleton for one path and refuses a different path', () => {
    const dir = tempDirPath();
    cleanups.push(dir.cleanup);
    const other = tempDirPath();
    cleanups.push(other.cleanup);

    const first = getDb(dir.path);
    applySchema(first);
    insertUser(first, { email: 'singleton@campus.test' });

    expect(getDb(dir.path)).toBe(first);
    expect(() => getDb(other.path)).toThrow(/already open for a different database path/);

    closeDb();
    expect(first.isOpen).toBe(false);

    // After closeDb() a fresh connection is opened and the data persisted.
    const reopened = getDb(dir.path);
    expect(reopened).not.toBe(first);
    expect(reopened.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n).toBe(1);
    closeDb();
  });

  it('@R16 resolveDatabasePath resolves relative paths against the repo root', () => {
    expect(resolveDatabasePath(':memory:')).toBe(':memory:');
    expect(resolveDatabasePath(join(REPO_ROOT, 'db', 'data', 'app.db'))).toBe(join(REPO_ROOT, 'db', 'data', 'app.db'));
    expect(resolveDatabasePath('db/data/app.db')).toBe(join(REPO_ROOT, 'db', 'data', 'app.db'));
  });
});
