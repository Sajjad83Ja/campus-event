// End-to-end invariant tests (design §4.2; @R16 @R26 @R40) plus the sweep timeout path (@R19).
// Every flow goes through the real `createApp` assembly (all seven routers mounted) on a temp-file
// SQLite DB with an injected clock; after each phase `checkInvariants(db)` must return zero rows
// (I1–I5). Base time is in 2030 so active holds never look "past expires_at" to SQLite's real-time
// `now` (invariant I5), while all API times come from the injected clock.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { createApp } from '../../../src/api/app';
import { hashPassword } from '../../../src/api/auth/passwords';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { checkInvariants } from '../../../src/api/db/invariants';
import { applySchema } from '../../../src/api/db/schema';
import { createLogger } from '../../../src/api/lib/logger';
import { runSweep } from '../../../src/api/modules/expiry/sweep';
import {
  ORIGIN,
  loginViaApi,
  registerViaApi,
  setCookieValue,
  withCsrf,
  type RegisteredStudent,
} from '../auth/helpers';

const NOW_MS = Date.UTC(2030, 0, 1, 10, 0, 0); // 2030-01-01T10:00:00.000Z
const NOW_ISO = '2030-01-01T10:00:00.000Z';
const FUTURE_START = '2030-01-05T12:00:00.000Z';
const FUTURE_END = '2030-01-05T15:00:00.000Z';
const PRICE = 120_000;
const PAYMENT_TIMEOUT_SECONDS = '2';
const SUCCESS_CARD = {
  cardNumber: '4242 4242 4242 4242',
  expiry: '12/30',
  cvv2: '123',
  cardholderName: 'سارا محمدی',
};
const DECLINED_CARD = {
  cardNumber: '4000 0000 0000 0002',
  expiry: '12/30',
  cvv2: '123',
  cardholderName: 'سارا محمدی',
};
const TIMEOUT_CARD = {
  cardNumber: '4000 0000 0000 9995',
  expiry: '12/30',
  cvv2: '123',
  cardholderName: 'سارا محمدی',
};

interface TestClock {
  now: () => number;
  advance(ms: number): void;
}

interface InvariantsContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

const contexts: InvariantsContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}): InvariantsContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-invariants-'));
  const dbPath = join(dir, 'test.db');
  const db = openDatabase(dbPath);
  applySchema(db);
  const cfg = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DATABASE_PATH: dbPath,
    PAYMENT_TIMEOUT_SECONDS,
    ...env,
  });
  let current = NOW_MS;
  const clock: TestClock = {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
  };
  const app = createApp(cfg, {
    db,
    now: clock.now,
    logger: createLogger({ write: () => {} }),
  });
  const ctx: InvariantsContext = {
    dir,
    dbPath,
    db,
    cfg,
    app,
    clock,
    cleanup() {
      try {
        db.close();
      } catch {
        // already closed
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

// --- Response body shapes (api/openapi.yaml) ---

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: { conflicts?: string[] };
  };
}

interface AdminIdentity {
  sid: string;
  csrf: string;
  id: string;
}

interface AdminEventRow {
  id: string;
  status: string;
  totalSeats: number;
  heldSeats: number;
  soldSeats: number;
  availableSeats: number;
  simulatedRevenueToman: number;
}

interface SeatView {
  id: string;
  label: string;
  status: string;
}

interface HoldBody {
  id: string;
  status: string;
}

interface OrderBody {
  id: string;
  status: string;
  holdId: string;
  totalToman: number;
}

interface AttemptBody {
  id: string;
  outcome: string;
  last4: string;
  deadlineAt: string;
}

// --- Auth / request helpers ---

async function createAdmin(app: Express, db: Db, email = 'admin-invariants@campus.edu'): Promise<AdminIdentity> {
  const id = randomUUID();
  const password = 'AdminPass1!';
  db.run(
    "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    id,
    'مدیر آزمایشی',
    email,
    hashPassword(password, 4),
    NOW_ISO,
  );
  const res = await loginViaApi(app, email, password);
  const sid = setCookieValue(res, 'sid');
  const csrf = setCookieValue(res, 'csrf');
  if (res.status !== 200 || sid === undefined || csrf === undefined) {
    throw new Error(`admin login failed: ${res.status} ${res.text}`);
  }
  return { sid, csrf, id };
}

function postHoldReq(
  app: Express,
  who: { sid: string; csrf: string },
  eventId: string,
  seatIds: string[],
): request.Test {
  return withCsrf(request(app).post('/api/holds'), who.sid, who.csrf).send({ eventId, seatIds });
}

async function createHold(
  app: Express,
  who: { sid: string; csrf: string },
  eventId: string,
  seatIds: string[],
): Promise<HoldBody> {
  const res = await postHoldReq(app, who, eventId, seatIds);
  if (res.status !== 201) throw new Error(`create hold failed: ${res.status} ${res.text}`);
  return res.body as HoldBody;
}

async function createEvent(
  app: Express,
  admin: AdminIdentity,
  overrides: Record<string, unknown> = {},
): Promise<AdminEventRow> {
  const body = {
    title: 'رویداد اینواریانت',
    description: 'توضیح رویداد آزمایشی',
    venue: 'سالن اصلی',
    startAt: FUTURE_START,
    endAt: FUTURE_END,
    priceToman: PRICE,
    status: 'published',
    rows: 2,
    seatsPerRow: 4,
    ...overrides,
  };
  const res = await withCsrf(request(app).post('/api/admin/events'), admin.sid, admin.csrf).send(body);
  if (res.status !== 201) throw new Error(`create event failed: ${res.status} ${res.text}`);
  return res.body as AdminEventRow;
}

/** Reads the public event detail and maps seat label -> seat (id/status). */
async function getSeats(app: Express, eventId: string): Promise<Map<string, SeatView>> {
  const res = await request(app).get(`/api/events/${eventId}`);
  if (res.status !== 200) throw new Error(`event detail failed: ${res.status} ${res.text}`);
  const detail = res.body as { seats: SeatView[] };
  return new Map(detail.seats.map((seat) => [seat.label, seat]));
}

function seatId(seats: Map<string, SeatView>, label: string): string {
  const seat = seats.get(label);
  if (seat === undefined) throw new Error(`fixture: no seat ${label}`);
  return seat.id;
}

async function checkout(app: Express, who: RegisteredStudent, holdId: string): Promise<OrderBody> {
  const res = await withCsrf(request(app).post(`/api/holds/${holdId}/checkout`), who.sid, who.csrf);
  if (res.status !== 201) throw new Error(`checkout failed: ${res.status} ${res.text}`);
  return (res.body as { order: OrderBody }).order;
}

async function createAttempt(
  app: Express,
  who: RegisteredStudent,
  orderId: string,
  card: Record<string, string>,
): Promise<AttemptBody> {
  const res = await withCsrf(
    request(app).post(`/api/orders/${orderId}/payment-attempts`),
    who.sid,
    who.csrf,
  ).send(card);
  if (res.status !== 201) throw new Error(`attempt failed: ${res.status} ${res.text}`);
  return res.body as AttemptBody;
}

async function confirmPayment(
  app: Express,
  who: RegisteredStudent,
  orderId: string,
  attemptId: string,
  amountToman: number,
): Promise<request.Response> {
  return withCsrf(request(app).post(`/api/orders/${orderId}/payment-confirm`), who.sid, who.csrf)
    .set('Idempotency-Key', randomUUID())
    .send({ attemptId, amountToman });
}

// --- DB helpers ---

function seatStatus(db: Db, seatIdValue: string): string {
  return db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seatIdValue)?.status ?? 'missing';
}

function holdStatus(db: Db, holdIdValue: string): string {
  return db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', holdIdValue)?.status ?? 'missing';
}

function activeHoldSeats(db: Db, holdIdValue: string): number {
  return (
    db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE hold_id = ? AND active = 1', holdIdValue)?.n ?? -1
  );
}

function orderRow(
  db: Db,
  orderIdValue: string,
): { status: string; failure_reason: string | null; refund_amount: number | null; refunded_at: string | null } | undefined {
  return db.get(
    'SELECT status, failure_reason, refund_amount, refunded_at FROM orders WHERE id = ?',
    orderIdValue,
  );
}

function attemptStatus(db: Db, attemptIdValue: string): string {
  return (
    db.get<{ status: string }>('SELECT status FROM payment_attempts WHERE id = ?', attemptIdValue)?.status ?? 'missing'
  );
}

function expectClean(db: Db): void {
  expect(checkInvariants(db)).toEqual([]);
}

// --- Tests ---

describe('end-to-end invariants I1–I5 @R16 @R26 @R40', () => {
  it('@R16 @R26 mixed flow: concurrent claim, success confirm, declined and cancelled paths keep I1–I5 clean', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const studentA = await registerViaApi(app);
    const studentB = await registerViaApi(app);
    const event = await createEvent(app, admin);
    const seats = await getSeats(app, event.id);
    const a1 = seatId(seats, 'A-1');
    const a2 = seatId(seats, 'A-2');
    const a3 = seatId(seats, 'A-3');

    // @R16 concurrent double-claim on A-1: exactly one 201, the other 409 SEAT_UNAVAILABLE.
    const [resA, resB] = await Promise.all([
      postHoldReq(app, studentA, event.id, [a1]),
      postHoldReq(app, studentB, event.id, [a1]),
    ]);
    const results = [
      { who: studentA, res: resA },
      { who: studentB, res: resB },
    ];
    const created = results.filter((entry) => entry.res.status === 201);
    const rejected = results.filter((entry) => entry.res.status === 409);
    expect(created).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const rejectedBody = rejected[0]!.res.body as ErrorBody;
    expect(rejectedBody.error.code).toBe('SEAT_UNAVAILABLE');
    expect(rejectedBody.error.message).toBe(ERROR_MESSAGES.SEAT_UNAVAILABLE);
    expect(rejectedBody.error.details?.conflicts).toContain('A-1');
    expectClean(db);

    // @R26 winner checks out, pays with the success card and gets a valid ticket; A-1 is sold.
    const winner = created[0]!.who;
    const hold = created[0]!.res.body as HoldBody;
    expect(hold.status).toBe('active');
    const order = await checkout(app, winner, hold.id);
    expect(order.totalToman).toBe(PRICE);
    const attempt = await createAttempt(app, winner, order.id, SUCCESS_CARD);
    expect(attempt.outcome).toBe('success');
    expect(attempt.last4).toBe('4242');
    const confirmed = await confirmPayment(app, winner, order.id, attempt.id, order.totalToman);
    expect(confirmed.status).toBe(200);
    const confirmBody = confirmed.body as {
      orderId: string;
      status: string;
      tickets?: Array<{ code: string; status: string; seatLabel: string }>;
    };
    expect(confirmBody.orderId).toBe(order.id);
    expect(confirmBody.status).toBe('paid');
    expect(confirmBody.tickets).toHaveLength(1);
    expect(confirmBody.tickets![0]!.status).toBe('valid');
    expect(confirmBody.tickets![0]!.seatLabel).toBe('A-1');
    expect(confirmBody.tickets![0]!.code).toMatch(/^[A-Z2-7]{24}$/);
    expect(seatStatus(db, a1)).toBe('sold');
    expect(holdStatus(db, hold.id)).toBe('converted');
    expect(activeHoldSeats(db, hold.id)).toBe(0);
    expect(orderRow(db, order.id)?.status).toBe('paid');
    expect(attemptStatus(db, attempt.id)).toBe('succeeded');
    const ticketsRes = await withCsrf(request(app).get('/api/tickets'), winner.sid, winner.csrf);
    expect(ticketsRes.status).toBe(200);
    const ticketItems = (ticketsRes.body as { items: Array<{ status: string; seatLabel: string }> }).items;
    expect(ticketItems).toEqual([expect.objectContaining({ status: 'valid', seatLabel: 'A-1' })]);
    expectClean(db);

    // @R27 declined path: failed order, released hold, seat available, no ticket.
    const other = winner === studentA ? studentB : studentA;
    const declinedHold = await createHold(app, other, event.id, [a2]);
    const declinedOrder = await checkout(app, other, declinedHold.id);
    const declinedAttempt = await createAttempt(app, other, declinedOrder.id, DECLINED_CARD);
    expect(declinedAttempt.outcome).toBe('declined');
    expect(declinedAttempt.last4).toBe('0002');
    const declined = await confirmPayment(app, other, declinedOrder.id, declinedAttempt.id, declinedOrder.totalToman);
    expect(declined.status).toBe(200);
    expect(declined.body).toEqual({ orderId: declinedOrder.id, status: 'failed', failureReason: 'declined' });
    expect(seatStatus(db, a2)).toBe('available');
    expect(holdStatus(db, declinedHold.id)).toBe('released');
    expect(orderRow(db, declinedOrder.id)?.status).toBe('failed');
    expect(attemptStatus(db, declinedAttempt.id)).toBe('declined');
    expectClean(db);

    // @R28 cancel path: cancelled order/attempt, released hold, seat available, no ticket.
    const cancelHold = await createHold(app, other, event.id, [a3]);
    const cancelOrder = await checkout(app, other, cancelHold.id);
    const cancelAttempt = await createAttempt(app, other, cancelOrder.id, SUCCESS_CARD);
    const cancelled = await withCsrf(
      request(app).post(`/api/orders/${cancelOrder.id}/payment-cancel`),
      other.sid,
      other.csrf,
    );
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toEqual({ orderId: cancelOrder.id, status: 'cancelled' });
    expect(seatStatus(db, a3)).toBe('available');
    expect(holdStatus(db, cancelHold.id)).toBe('released');
    expect(orderRow(db, cancelOrder.id)?.status).toBe('cancelled');
    expect(attemptStatus(db, cancelAttempt.id)).toBe('cancelled');
    expectClean(db);

    // Final mixed state: zero invariant rows (I1–I5).
    expect(checkInvariants(db)).toEqual([]);
  });

  it('@R19 sweep times out a due timeout-card attempt: failed order, released hold, available seats', async () => {
    const ctx = createContext();
    const { app, db, cfg, clock } = ctx;
    const admin = await createAdmin(app, db);
    const student = await registerViaApi(app);
    const event = await createEvent(app, admin);
    const seats = await getSeats(app, event.id);
    const b1 = seatId(seats, 'B-1');

    const hold = await createHold(app, student, event.id, [b1]);
    const order = await checkout(app, student, hold.id);
    const attempt = await createAttempt(app, student, order.id, TIMEOUT_CARD);
    expect(attempt.outcome).toBe('pending');
    expect(attempt.last4).toBe('9995');
    expect(attempt.deadlineAt).toBe('2030-01-01T10:00:02.000Z');

    // Before the deadline the sweep changes nothing.
    expect(runSweep(db, cfg, clock.now())).toEqual({
      timedOutOrders: 0,
      expiredHolds: 0,
      idempotencyKeys: 0,
      loginAttempts: 0,
    });
    expect(attemptStatus(db, attempt.id)).toBe('created');
    expect(orderRow(db, order.id)?.status).toBe('pending_payment');
    expect(seatStatus(db, b1)).toBe('held');

    clock.advance(2_500);
    const swept = runSweep(db, cfg, clock.now());
    expect(swept.timedOutOrders).toBe(1);
    expect(swept.expiredHolds).toBe(0);
    expect(attemptStatus(db, attempt.id)).toBe('timed_out');
    expect(orderRow(db, order.id)).toMatchObject({ status: 'failed', failure_reason: 'gateway_timeout' });
    expect(holdStatus(db, hold.id)).toBe('released');
    expect(activeHoldSeats(db, hold.id)).toBe(0);
    expect(seatStatus(db, b1)).toBe('available');

    // Idempotent second sweep.
    expect(runSweep(db, cfg, clock.now()).timedOutOrders).toBe(0);
    expectClean(db);
  });

  it('@R40 @R16 admin cancel event keeps sold seats sold, refunds paid orders and tickets, releases holds; I1–I5 clean', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const buyer = await registerViaApi(app);
    const holder = await registerViaApi(app);
    const pendingStudent = await registerViaApi(app);
    const event = await createEvent(app, admin, { rows: 2, seatsPerRow: 3 });
    const seats = await getSeats(app, event.id);
    const a1 = seatId(seats, 'A-1');
    const a2 = seatId(seats, 'A-2');
    const a3 = seatId(seats, 'A-3');

    // A-1: paid order + valid ticket.
    const paidHold = await createHold(app, buyer, event.id, [a1]);
    const paidOrder = await checkout(app, buyer, paidHold.id);
    const paidAttempt = await createAttempt(app, buyer, paidOrder.id, SUCCESS_CARD);
    const paid = await confirmPayment(app, buyer, paidOrder.id, paidAttempt.id, paidOrder.totalToman);
    expect(paid.status).toBe(200);
    expect((paid.body as { status: string }).status).toBe('paid');

    // A-2: active hold (never checked out).
    const activeHold = await createHold(app, holder, event.id, [a2]);

    // A-3: pending_payment order.
    const pendingHold = await createHold(app, pendingStudent, event.id, [a3]);
    const pendingOrder = await checkout(app, pendingStudent, pendingHold.id);
    expect(pendingOrder.status).toBe('pending_payment');

    const seatsBefore = await getSeats(app, event.id);
    expect(seatsBefore.get('A-1')?.status).toBe('sold');
    expect(seatsBefore.get('A-2')?.status).toBe('held');
    expect(seatsBefore.get('A-3')?.status).toBe('held');
    expectClean(db);

    clock.advance(5_000);
    const cancelAt = '2030-01-01T10:00:05.000Z';
    const res = await withCsrf(
      request(app).post(`/api/admin/events/${event.id}/cancel`),
      admin.sid,
      admin.csrf,
    );
    expect(res.status).toBe(200);
    const cancelled = res.body as AdminEventRow;
    expect(cancelled).toMatchObject({
      id: event.id,
      status: 'cancelled',
      soldSeats: 1,
      heldSeats: 0,
      availableSeats: 5,
      simulatedRevenueToman: 0,
    });

    // Sold seat stays sold; refund recorded on the paid order and its ticket.
    expect(seatStatus(db, a1)).toBe('sold');
    expect(orderRow(db, paidOrder.id)).toMatchObject({
      status: 'refunded',
      refund_amount: PRICE,
      refunded_at: cancelAt,
    });
    expect(db.all<{ status: string }>('SELECT status FROM tickets WHERE order_id = ?', paidOrder.id)).toEqual([
      { status: 'refunded' },
    ]);

    // Active hold released; pending order cancelled; both seats available.
    expect(seatStatus(db, a2)).toBe('available');
    expect(holdStatus(db, activeHold.id)).toBe('released');
    expect(activeHoldSeats(db, activeHold.id)).toBe(0);
    expect(seatStatus(db, a3)).toBe('available');
    expect(orderRow(db, pendingOrder.id)?.status).toBe('cancelled');
    expect(holdStatus(db, pendingHold.id)).toBe('released');

    // New holds on the cancelled event are rejected with 409 EVENT_CANCELLED.
    const newHold = await postHoldReq(app, holder, event.id, [a2]);
    expect(newHold.status).toBe(409);
    expect((newHold.body as ErrorBody).error.code).toBe('EVENT_CANCELLED');
    expect((newHold.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.EVENT_CANCELLED);

    // Buyer sees the refunded ticket via the API.
    const ticketsRes = await withCsrf(request(app).get('/api/tickets'), buyer.sid, buyer.csrf);
    expect(ticketsRes.status).toBe(200);
    const tickets = ticketsRes.body as {
      items: Array<{ status: string; refundAmount: number | null; seatLabel: string }>;
    };
    expect(tickets.items).toEqual([
      expect.objectContaining({ status: 'refunded', refundAmount: PRICE, seatLabel: 'A-1' }),
    ]);

    // I1–I5 clean after cancellation: sold seats == refunded order seats, refunded ticket, no active hold.
    expect(checkInvariants(db)).toEqual([]);
  });
});
