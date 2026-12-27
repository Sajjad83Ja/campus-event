// Invariant SQL I1–I5 (design §4.2): clean databases report zero rows; each crafted
// direct-SQL violation is reported by the matching labelled check. Where a DB constraint
// already blocks the violation (ux_active_claim, UNIQUE(seat_id)), the test asserts the
// constraint blocks it and crafts an allowed variant so the invariant query itself is
// still exercised.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { seedDatabase } from '../../../db/seed';
import { DbError, isDbError, openDatabase, type Db } from '../../../src/api/db/connection';
import {
  checkInvariants,
  runInvariantsCli,
  type InvariantViolation,
} from '../../../src/api/db/invariants';
import { applySchema } from '../../../src/api/db/schema';
import {
  ACTIVE_HOLD_EXPIRES,
  FIXED_NOW,
  PAST_EXPIRES,
  createTempDb,
  insertEvent,
  insertHold,
  insertHoldSeat,
  insertOrder,
  insertTicket,
  insertUser,
  setSeatStatus,
  tempDirPath,
  type EventFixture,
  type TempDb,
  type UserRow,
} from './helpers';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const INVARIANTS_SCRIPT = join(REPO_ROOT, 'src', 'api', 'db', 'invariants.ts');
const TSX_CLI = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

const cleanups: Array<() => void> = [];

function track(temp: TempDb): TempDb {
  cleanups.push(() => temp.cleanup());
  return temp;
}

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

interface BaseFixture {
  user: UserRow;
  event: EventFixture;
  /** A-1, A-2, A-3 (all available). */
  seat1: string;
  seat2: string;
  seat3: string;
}

function baseFixture(db: Db): BaseFixture {
  const user = insertUser(db);
  const event = insertEvent(db, { rows: 1, seatsPerRow: 3 });
  const [s1, s2, s3] = event.seats;
  if (!s1 || !s2 || !s3) throw new Error('fixture: expected three seats');
  return { user, event, seat1: s1.id, seat2: s2.id, seat3: s3.id };
}

/** Marks a seat as sold through a fully consistent paid order + ticket (optional refund). */
function sellSeatConsistently(
  db: Db,
  fx: BaseFixture,
  seatId: string,
  options: { refunded?: boolean } = {},
): { holdId: string; orderId: string; ticketId: string } {
  const holdId = insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'converted' });
  insertHoldSeat(db, { holdId, seatId, eventId: fx.event.id, active: 0 });
  const orderId = insertOrder(db, {
    userId: fx.user.id,
    holdId,
    eventId: fx.event.id,
    status: options.refunded ? 'refunded' : 'paid',
    totalToman: 120000,
    seatCount: 1,
    refundAmount: options.refunded ? 120000 : null,
    refundedAt: options.refunded ? FIXED_NOW : null,
  });
  const ticketId = insertTicket(db, {
    orderId,
    userId: fx.user.id,
    seatId,
    eventId: fx.event.id,
    status: options.refunded ? 'refunded' : 'valid',
  });
  setSeatStatus(db, seatId, 'sold');
  return { holdId, orderId, ticketId };
}

function find(violations: InvariantViolation[], invariant: string, checkName: string): InvariantViolation | undefined {
  return violations.find((v) => v.invariant === invariant && v.check_name === checkName);
}

function expectDbError(fn: () => unknown, code: string): DbError {
  try {
    fn();
  } catch (err) {
    expect(isDbError(err), `expected a DbError, got: ${String(err)}`).toBe(true);
    expect((err as DbError).code).toBe(code);
    return err as DbError;
  }
  throw new Error(`expected the statement to throw ${code}`);
}

function causeMessage(err: DbError): string {
  return err.cause instanceof Error ? err.cause.message : '';
}

function cli(dbPath: string): { code: number; stdout: string; stderr: string } {
  const out: string[] = [];
  const err: string[] = [];
  const code = runInvariantsCli({
    databasePath: dbPath,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });
  return { code, stdout: out.join('\n'), stderr: err.join('\n') };
}

describe('invariants I1–I5 @R16 @R26', () => {
  it('@R16 @R26 a clean seeded database reports zero violations', () => {
    const temp = track(createTempDb());
    const result = seedDatabase(temp.db, {
      adminEmail: 'admin@campus.local',
      adminPassword: 'StrongPass9x',
      demo: true,
      now: new Date(FIXED_NOW),
    });
    expect(result.counts.events).toBe(3);

    expect(checkInvariants(temp.db)).toEqual([]);
  });

  it('@R16 @R26 consistent held, paid and refunded states do not trigger any invariant', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);

    // A-1: actively held.
    const hold = insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'active' });
    insertHoldSeat(db, { holdId: hold, seatId: fx.seat1, eventId: fx.event.id, active: 1 });
    setSeatStatus(db, fx.seat1, 'held');
    // A-2: paid order, converted hold, sold seat, valid ticket (R26 success state).
    sellSeatConsistently(db, fx, fx.seat2);
    // A-3: refunded order + refunded ticket, seat stays sold (R40 cancellation semantics).
    sellSeatConsistently(db, fx, fx.seat3, { refunded: true });

    expect(checkInvariants(db)).toEqual([]);
  });

  it('@R16 I1: a second active claim is blocked by ux_active_claim; an active claim on a non-held seat is reported', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);
    const hold1 = insertHold(db, { userId: fx.user.id, eventId: fx.event.id });
    const hold2 = insertHold(db, { userId: fx.user.id, eventId: fx.event.id });
    insertHoldSeat(db, { holdId: hold1, seatId: fx.seat1, eventId: fx.event.id, active: 1 });
    setSeatStatus(db, fx.seat1, 'held');

    // Direct SQL second active claim for the same seat: blocked by the partial unique index,
    // so the duplicate-active-claim branch of I1 cannot be reached without dropping the index.
    const err = expectDbError(
      () => insertHoldSeat(db, { holdId: hold2, seatId: fx.seat1, eventId: fx.event.id, active: 1 }),
      'SEAT_UNAVAILABLE',
    );
    expect(causeMessage(err)).toContain('UNIQUE constraint failed: hold_seats.event_id, hold_seats.seat_id');
    expect(checkInvariants(db)).toEqual([]);

    // Allowed by constraints: an active claim whose seat is not 'held' (seat status drifted).
    setSeatStatus(db, fx.seat1, 'available');
    const violations = checkInvariants(db);
    expect(find(violations, 'I1', 'active_claim_on_non_held_seat')?.ref_id).toBe(fx.seat1);
    expect(find(violations, 'I1b', 'available_seat_with_active_claim')?.ref_id).toBe(fx.seat1);
  });

  it('@R16 I1b: a held seat without an active claim is reported', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);
    setSeatStatus(db, fx.seat1, 'held'); // no hold_seats row at all

    const violations = checkInvariants(db);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.invariant).toBe('I1b');
    expect(violations[0]?.check_name).toBe('held_seat_without_active_claim');
    expect(violations[0]?.ref_id).toBe(fx.seat1);
  });

  it('@R16 I2: a sold seat without a paid ticket and a paid ticket on a non-sold seat are reported', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);

    // Sold seat with no ticket/order at all.
    setSeatStatus(db, fx.seat1, 'sold');
    let violations = checkInvariants(db);
    expect(find(violations, 'I2', 'sold_seat_without_paid_ticket')?.ref_id).toBe(fx.seat1);
    // ...and I3 notices the same drift from the order side.
    expect(find(violations, 'I3', 'sold_seats_vs_paid_order_seats')?.ref_id).toBe(fx.event.id);

    // Sold seat whose ticket belongs to a pending (unpaid) order.
    setSeatStatus(db, fx.seat1, 'available');
    const hold = insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'active' });
    insertHoldSeat(db, { holdId: hold, seatId: fx.seat1, eventId: fx.event.id, active: 1 });
    setSeatStatus(db, fx.seat1, 'held');
    const pendingOrder = insertOrder(db, {
      userId: fx.user.id,
      holdId: hold,
      eventId: fx.event.id,
      status: 'pending_payment',
    });
    insertTicket(db, { orderId: pendingOrder, userId: fx.user.id, seatId: fx.seat1, eventId: fx.event.id });
    setSeatStatus(db, fx.seat1, 'sold');
    violations = checkInvariants(db);
    expect(find(violations, 'I2', 'sold_seat_without_paid_ticket')?.ref_id).toBe(fx.seat1);

    // Paid ticket on a seat that is not marked sold (I2 second branch).
    const temp2 = track(createTempDb());
    const db2 = temp2.db;
    const fx2 = baseFixture(db2);
    const hold2 = insertHold(db2, { userId: fx2.user.id, eventId: fx2.event.id, status: 'converted' });
    insertHoldSeat(db2, { holdId: hold2, seatId: fx2.seat2, eventId: fx2.event.id, active: 0 });
    const paidOrder = insertOrder(db2, {
      userId: fx2.user.id,
      holdId: hold2,
      eventId: fx2.event.id,
      status: 'paid',
      seatCount: 1,
    });
    insertTicket(db2, { orderId: paidOrder, userId: fx2.user.id, seatId: fx2.seat2, eventId: fx2.event.id });
    // Seat A-2 intentionally left 'available'.
    const violations2 = checkInvariants(db2);
    expect(find(violations2, 'I2', 'paid_ticket_on_non_sold_seat')?.ref_id).toBe(fx2.seat2);
  });

  it('@R16 @R26 I3: per-event sold seats differing from paid+refunded order seats are reported', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);

    // Direction 1: one paid order for 1 seat, but zero seats are marked sold.
    const hold = insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'converted' });
    insertHoldSeat(db, { holdId: hold, seatId: fx.seat1, eventId: fx.event.id, active: 0 });
    const orderId = insertOrder(db, {
      userId: fx.user.id,
      holdId: hold,
      eventId: fx.event.id,
      status: 'paid',
      seatCount: 1,
    });
    insertTicket(db, { orderId, userId: fx.user.id, seatId: fx.seat1, eventId: fx.event.id });

    let violations = checkInvariants(db);
    const mismatch = find(violations, 'I3', 'sold_seats_vs_paid_order_seats');
    expect(mismatch?.ref_id).toBe(fx.event.id);
    expect(mismatch?.detail).toContain('sold=0');
    expect(mismatch?.detail).toContain('paid_seats=1');

    // Direction 2: fix the seat to sold, then add a second sold seat with no order.
    setSeatStatus(db, fx.seat1, 'sold');
    expect(find(checkInvariants(db), 'I3', 'sold_seats_vs_paid_order_seats')).toBeUndefined();
    setSeatStatus(db, fx.seat2, 'sold');
    violations = checkInvariants(db);
    const mismatch2 = find(violations, 'I3', 'sold_seats_vs_paid_order_seats');
    expect(mismatch2?.detail).toContain('sold=2');
    expect(mismatch2?.detail).toContain('paid_seats=1');
  });

  it('@R26 I4: a ticket on an unpaid order or owned by another user is reported; duplicate tickets are blocked', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);

    // Ticket on a pending_payment order.
    const hold = insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'converted' });
    insertHoldSeat(db, { holdId: hold, seatId: fx.seat1, eventId: fx.event.id, active: 0 });
    const pendingOrder = insertOrder(db, {
      userId: fx.user.id,
      holdId: hold,
      eventId: fx.event.id,
      status: 'pending_payment',
    });
    const ticketOnPending = insertTicket(db, {
      orderId: pendingOrder,
      userId: fx.user.id,
      seatId: fx.seat1,
      eventId: fx.event.id,
    });
    setSeatStatus(db, fx.seat1, 'sold');
    let violations = checkInvariants(db);
    expect(find(violations, 'I4', 'ticket_order_not_paid_or_owner_mismatch')?.ref_id).toBe(ticketOnPending);

    // Duplicate ticket for the same seat is blocked by UNIQUE(seat_id) (I4 DB backstop).
    const otherUser = insertUser(db);
    const hold2 = insertHold(db, { userId: otherUser.id, eventId: fx.event.id, status: 'converted' });
    const order2 = insertOrder(db, {
      userId: otherUser.id,
      holdId: hold2,
      eventId: fx.event.id,
      status: 'paid',
      seatCount: 1,
    });
    const dupErr = expectDbError(
      () => insertTicket(db, { orderId: order2, userId: otherUser.id, seatId: fx.seat1, eventId: fx.event.id }),
      'SEAT_UNAVAILABLE',
    );
    expect(causeMessage(dupErr)).toContain('UNIQUE constraint failed: tickets.seat_id');

    // Ticket whose order belongs to another user.
    const temp2 = track(createTempDb());
    const db2 = temp2.db;
    const fx2 = baseFixture(db2);
    const owner = insertUser(db2);
    const intruder = insertUser(db2);
    const holdA = insertHold(db2, { userId: owner.id, eventId: fx2.event.id, status: 'converted' });
    insertHoldSeat(db2, { holdId: holdA, seatId: fx2.seat2, eventId: fx2.event.id, active: 0 });
    const paidOrder = insertOrder(db2, {
      userId: owner.id,
      holdId: holdA,
      eventId: fx2.event.id,
      status: 'paid',
      seatCount: 1,
    });
    const mismatched = insertTicket(db2, {
      orderId: paidOrder,
      userId: intruder.id,
      seatId: fx2.seat2,
      eventId: fx2.event.id,
    });
    setSeatStatus(db2, fx2.seat2, 'sold');
    const violations2 = checkInvariants(db2);
    expect(find(violations2, 'I4', 'ticket_order_not_paid_or_owner_mismatch')?.ref_id).toBe(mismatched);
    expect(find(violations2, 'I4', 'ticket_order_not_paid_or_owner_mismatch')?.detail).toContain(
      'ticket_user_matches_order=0',
    );
  });

  it('@R16 I5: an active hold past its expires_at is reported; released/expired holds are not', () => {
    const temp = track(createTempDb());
    const db = temp.db;
    const fx = baseFixture(db);

    // Non-active holds with past expiry are legitimate history.
    insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'expired', expiresAt: PAST_EXPIRES });
    insertHold(db, { userId: fx.user.id, eventId: fx.event.id, status: 'released', expiresAt: PAST_EXPIRES });
    expect(checkInvariants(db)).toEqual([]);

    // Active hold with a future expiry is fine; the same hold in the past is a violation.
    const dueSoon = insertHold(db, {
      userId: fx.user.id,
      eventId: fx.event.id,
      status: 'active',
      expiresAt: ACTIVE_HOLD_EXPIRES,
    });
    expect(checkInvariants(db)).toEqual([]);

    db.run('UPDATE holds SET expires_at = ? WHERE id = ?', PAST_EXPIRES, dueSoon);
    const violations = checkInvariants(db);
    const violation = find(violations, 'I5', 'active_hold_past_expiry');
    expect(violation?.ref_id).toBe(dueSoon);
    expect(violation?.detail).toContain(`expires_at=${PAST_EXPIRES}`);
  });

  it('@R16 CLI: exits 0 when clean or when the database does not exist yet, and 1 when violated', () => {
    // Missing file -> clean (exit 0) with an explanatory line.
    const missing = tempDirPath();
    cleanups.push(missing.cleanup);
    const missingRun = cli(missing.path);
    expect(missingRun.code).toBe(0);
    expect(missingRun.stdout).toContain('no database');
    expect(missingRun.stderr).toBe('');

    // Existing file without schema -> clean (exit 0).
    const empty = tempDirPath();
    cleanups.push(empty.cleanup);
    const emptyDb = openDatabase(empty.path);
    emptyDb.close();
    const emptyRun = cli(empty.path);
    expect(emptyRun.code).toBe(0);
    expect(emptyRun.stdout).toContain('has no schema yet');

    // Clean seeded database -> exit 0.
    const cleanTemp = track(createTempDb());
    seedDatabase(cleanTemp.db, {
      adminEmail: 'admin@campus.local',
      adminPassword: 'StrongPass9x',
      demo: false,
      now: new Date(FIXED_NOW),
    });
    cleanTemp.db.close();
    const cleanRun = cli(cleanTemp.path);
    expect(cleanRun.code).toBe(0);
    expect(cleanRun.stdout).toContain('OK — 0 violations');

    // Violated database -> exit 1 with the labelled rows on stderr.
    const badTemp = track(createTempDb());
    const fx = baseFixture(badTemp.db);
    setSeatStatus(badTemp.db, fx.seat1, 'held'); // I1b violation
    badTemp.db.close();
    const badRun = cli(badTemp.path);
    expect(badRun.code).toBe(1);
    expect(badRun.stderr).toContain('FAIL — 1 violation row(s)');
    expect(badRun.stderr).toContain('[I1b] held_seat_without_active_claim');
    expect(badRun.stderr).toContain(fx.seat1);
  });

  it('@R16 CLI: the script wired to `npm run invariants` exits 1 on a violated database', () => {
    expect(existsSync(INVARIANTS_SCRIPT)).toBe(true);
    expect(existsSync(TSX_CLI)).toBe(true);
    const dir = tempDirPath();
    cleanups.push(dir.cleanup);
    const db = openDatabase(dir.path);
    applySchema(db);
    const fx = baseFixture(db);
    setSeatStatus(db, fx.seat2, 'held'); // held seat without an active claim (I1b)
    db.close();

    const baseEnv: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) baseEnv[key] = value;
    }
    const run = spawnSync(
      process.execPath,
      [TSX_CLI, '--tsconfig', 'src/api/tsconfig.json', 'src/api/db/invariants.ts'],
      {
        cwd: REPO_ROOT,
        env: { ...baseEnv, DATABASE_PATH: dir.path },
        encoding: 'utf8',
        timeout: 60_000,
      },
    );
    expect(run.status, `stdout: ${run.stdout}\nstderr: ${run.stderr}`).toBe(1);
    expect(run.stderr).toContain('[I1b] held_seat_without_active_claim');
  });
});
