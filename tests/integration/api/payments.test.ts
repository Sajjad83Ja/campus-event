// Integration tests for the B3 simulated payment gateway: attempt creation, idempotent confirm,
// cancel, timeout expiry and hold-expiry handling (@R24–@R32). Each context opens a temp-file
// SQLite DB, injects a controllable clock and builds the real app via createApp(cfg, { db, now })
// with the orders router mounted at /api/orders (the B4 mount line).
//
// Base time is in 2030 so active holds never look "past expires_at" to SQLite's real-time `now`
// (invariant I5), while all API times come from the injected clock.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { VALIDATION_MESSAGES } from '@shared/schemas';
import { createApp } from '../../../src/api/app';
import { hashPassword } from '../../../src/api/auth/passwords';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, tx, type Db } from '../../../src/api/db/connection';
import { checkInvariants } from '../../../src/api/db/invariants';
import { applySchema } from '../../../src/api/db/schema';
import { createLogger, type LogLevel } from '../../../src/api/lib/logger';
import { runSweep } from '../../../src/api/modules/expiry/sweep';
import { createOrdersRouter } from '../../../src/api/modules/orders/routes';
import { expireTimedOutAttemptsInTx } from '../../../src/api/modules/payments/timeout';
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
const HOLD_TTL_MS = 600_000; // default HOLD_TTL_SECONDS = 600
const FUTURE_START = '2030-01-05T12:00:00.000Z';
const FUTURE_END = '2030-01-05T15:00:00.000Z';
const PRICE = 120_000;
const EXPIRY = '12/30';
const CARDHOLDER = 'سارا محمدی';

const SUCCESS_CARD = { cardNumber: '4242 4242 4242 4242', expiry: EXPIRY, cvv2: '123', cardholderName: CARDHOLDER };
const DECLINED_CARD = { cardNumber: '4000 0000 0000 0002', expiry: EXPIRY, cvv2: '123', cardholderName: CARDHOLDER };
const TIMEOUT_CARD = { cardNumber: '4000 0000 0000 9995', expiry: EXPIRY, cvv2: '123', cardholderName: CARDHOLDER };

interface TestClock {
  now: () => number;
  set(ms: number): void;
  advance(ms: number): void;
}

interface PaymentsContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  logLines: Array<{ line: string; level: LogLevel }>;
  cleanup(): void;
}

const contexts: PaymentsContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}, options: { captureLogs?: boolean } = {}): PaymentsContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-payments-'));
  const dbPath = join(dir, 'test.db');
  const db = openDatabase(dbPath);
  applySchema(db);
  const cfg = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: ORIGIN, DATABASE_PATH: dbPath, ...env });
  let current = NOW_MS;
  const clock: TestClock = {
    now: () => current,
    set: (ms) => {
      current = ms;
    },
    advance: (ms) => {
      current += ms;
    },
  };
  const logLines: Array<{ line: string; level: LogLevel }> = [];
  const logger = options.captureLogs
    ? createLogger({
        clock: clock.now,
        write: (line, level) => {
          logLines.push({ line, level });
        },
      })
    : undefined;
  const app = createApp(cfg, {
    db,
    now: clock.now,
    ...(logger === undefined ? {} : { logger }),
    mount: (api) => {
      api.use('/orders', createOrdersRouter(db, cfg, clock.now));
    },
  });
  const ctx: PaymentsContext = {
    dir,
    dbPath,
    db,
    cfg,
    app,
    clock,
    logLines,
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
    fields?: Array<{ field: string; message: string }>;
    details?: unknown;
  };
}

interface SeatBody {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  status: string;
}

interface TicketBody {
  id: string;
  code: string;
  orderId: string;
  eventId: string;
  eventTitle: string;
  venue: string;
  startAt: string;
  rowLabel: string;
  seatNumber: number;
  seatLabel: string;
  priceToman: number;
  status: string;
  refundAmount: number | null;
  createdAt: string;
}

interface OrderBody {
  id: string;
  eventId: string;
  eventTitle: string;
  holdId: string;
  status: string;
  totalToman: number;
  seatCount: number;
  failureReason: string | null;
  refundAmount: number | null;
  refundedAt: string | null;
  createdAt: string;
  paidAt: string | null;
  updatedAt: string;
  seats?: SeatBody[];
  tickets?: TicketBody[];
}

interface AttemptBody {
  id: string;
  orderId: string;
  outcome: string;
  amountToman: number;
  last4: string;
  deadlineAt: string;
}

interface ConfirmBody {
  orderId: string;
  status: string;
  failureReason?: string | null;
  refundAmount?: number | null;
  tickets?: TicketBody[];
}

// --- Fixtures ---

interface EventFixture {
  id: string;
  seats: Array<{ id: string; rowLabel: string; seatNumber: number; label: string }>;
}

function insertEvent(db: Db, opts: { priceToman?: number; rows?: number; seatsPerRow?: number; title?: string } = {}): EventFixture {
  const id = randomUUID();
  const rows = opts.rows ?? 2;
  const seatsPerRow = opts.seatsPerRow ?? 3;
  db.run(
    `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?)`,
    id,
    opts.title ?? 'رویداد پرداخت آزمایشی',
    '',
    'سالن آزمایشی',
    FUTURE_START,
    FUTURE_END,
    opts.priceToman ?? PRICE,
    rows,
    seatsPerRow,
    '2029-12-01T00:00:00.000Z',
    '2029-12-01T00:00:00.000Z',
  );
  const seats: EventFixture['seats'] = [];
  for (let r = 0; r < rows; r += 1) {
    const rowLabel = String.fromCharCode(65 + r);
    for (let n = 1; n <= seatsPerRow; n += 1) {
      const seatId = randomUUID();
      const label = `${rowLabel}-${n}`;
      db.run(
        'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
        seatId,
        id,
        rowLabel,
        n,
        label,
        'available',
      );
      seats.push({ id: seatId, rowLabel, seatNumber: n, label });
    }
  }
  return { id, seats };
}

function seatByLabel(event: EventFixture, label: string): { id: string; rowLabel: string; seatNumber: number; label: string } {
  const seat = event.seats.find((candidate) => candidate.label === label);
  if (seat === undefined) throw new Error(`fixture: no seat ${label}`);
  return seat;
}

// --- Request helpers ---

interface Actor {
  sid: string;
  csrf: string;
}

async function createAdmin(app: Express, db: Db, email = 'admin-payments@campus.edu'): Promise<Actor & { id: string }> {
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

function postHold(app: Express, who: Actor, eventId: string, seatIds: string[]): request.Test {
  return withCsrf(request(app).post('/api/holds'), who.sid, who.csrf).send({ eventId, seatIds });
}

async function createOrderViaApi(
  app: Express,
  student: RegisteredStudent,
  event: EventFixture,
  seatIds: string[],
): Promise<OrderBody> {
  const holdRes = await postHold(app, student, event.id, seatIds);
  if (holdRes.status !== 201) throw new Error(`create hold failed: ${holdRes.status} ${holdRes.text}`);
  const holdId = (holdRes.body as { id: string }).id;
  const checkout = await withCsrf(request(app).post(`/api/holds/${holdId}/checkout`), student.sid, student.csrf);
  if (checkout.status !== 201) throw new Error(`checkout failed: ${checkout.status} ${checkout.text}`);
  return (checkout.body as { order: OrderBody }).order;
}

function attemptReq(app: Express, who: Actor, orderId: string, body: unknown): request.Test {
  return withCsrf(request(app).post(`/api/orders/${orderId}/payment-attempts`), who.sid, who.csrf).send(body as object);
}

function confirmReq(
  app: Express,
  who: Actor,
  orderId: string,
  key: string | undefined,
  body: unknown,
): request.Test {
  let req = withCsrf(request(app).post(`/api/orders/${orderId}/payment-confirm`), who.sid, who.csrf);
  if (key !== undefined) req = req.set('Idempotency-Key', key);
  return req.send(body as object);
}

function cancelReq(app: Express, who: Actor, orderId: string): request.Test {
  return withCsrf(request(app).post(`/api/orders/${orderId}/payment-cancel`), who.sid, who.csrf);
}

function getOrderReq(app: Express, who: RegisteredStudent, orderId: string): request.Test {
  return withCsrf(request(app).get(`/api/orders/${orderId}`), who.sid, who.csrf);
}

async function createAttempt(
  app: Express,
  who: RegisteredStudent,
  orderId: string,
  card: Record<string, string> = SUCCESS_CARD,
): Promise<AttemptBody> {
  const res = await attemptReq(app, who, orderId, card);
  if (res.status !== 201) throw new Error(`createAttempt failed: ${res.status} ${res.text}`);
  return res.body as AttemptBody;
}

// --- DB helpers ---

interface OrderRowDb {
  status: string;
  failure_reason: string | null;
  paid_at: string | null;
  updated_at: string;
  total_toman: number;
}

function orderDb(db: Db, orderId: string): OrderRowDb {
  const row = db.get<OrderRowDb>(
    'SELECT status, failure_reason, paid_at, updated_at, total_toman FROM orders WHERE id = ?',
    orderId,
  );
  if (row === undefined) throw new Error(`order ${orderId} missing`);
  return row;
}

function holdDb(db: Db, holdId: string): { status: string; expires_at: string } {
  const row = db.get<{ status: string; expires_at: string }>(
    'SELECT status, expires_at FROM holds WHERE id = ?',
    holdId,
  );
  if (row === undefined) throw new Error(`hold ${holdId} missing`);
  return row;
}

function seatStatus(db: Db, seatId: string): string {
  return db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seatId)?.status ?? 'missing';
}

function activeHoldSeatCount(db: Db, holdId: string): number {
  return (
    db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE hold_id = ? AND active = 1', holdId)?.n ?? 0
  );
}

interface AttemptRowDb {
  id: string;
  order_id: string;
  status: string;
  last4: string | null;
  amount_toman: number;
  deadline_at: string;
  created_at: string;
  updated_at: string;
}

function attemptDb(db: Db, attemptId: string): AttemptRowDb {
  const row = db.get<AttemptRowDb>(
    `SELECT id, order_id, status, last4, amount_toman, deadline_at, created_at, updated_at
       FROM payment_attempts WHERE id = ?`,
    attemptId,
  );
  if (row === undefined) throw new Error(`attempt ${attemptId} missing`);
  return row;
}

function attemptCount(db: Db, orderId?: string): number {
  const row =
    orderId === undefined
      ? db.get<{ n: number }>('SELECT COUNT(*) AS n FROM payment_attempts')
      : db.get<{ n: number }>('SELECT COUNT(*) AS n FROM payment_attempts WHERE order_id = ?', orderId);
  return row?.n ?? 0;
}

function ticketsDb(db: Db, orderId: string): Array<{ id: string; code: string; seat_id: string; user_id: string; status: string }> {
  return db.all<{ id: string; code: string; seat_id: string; user_id: string; status: string }>(
    'SELECT id, code, seat_id, user_id, status FROM tickets WHERE order_id = ? ORDER BY seat_id',
    orderId,
  );
}

interface IdemRowDb {
  key: string;
  order_id: string;
  request_hash: string;
  response_status: number;
  response_body: string;
  created_at: string;
}

function idemDb(db: Db, key: string): IdemRowDb | undefined {
  return db.get<IdemRowDb>(
    'SELECT key, order_id, request_hash, response_status, response_body, created_at FROM idempotency_keys WHERE key = ?',
    key,
  );
}

function expectClean(db: Db): void {
  expect(checkInvariants(db)).toEqual([]);
}

// --- @R24 attempt creation ---

describe('POST /api/orders/:id/payment-attempts @R24', () => {
  it('@R24 creates a single-use attempt with outcome/last4/amount from the order and leaves it pending', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b2 = seatByLabel(event, 'B-2');
    const order = await createOrderViaApi(app, student, event, [a1.id, b2.id]);
    expect(order.totalToman).toBe(240_000);

    const res = await attemptReq(app, student, order.id, SUCCESS_CARD);
    expect(res.status).toBe(201);
    const body = res.body as AttemptBody;
    expect(Object.keys(body).sort()).toEqual([
      'amountToman',
      'deadlineAt',
      'id',
      'last4',
      'orderId',
      'outcome',
    ]);
    expect(body.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(body.orderId).toBe(order.id);
    expect(body.outcome).toBe('success');
    expect(body.amountToman).toBe(240_000);
    expect(body.last4).toBe('4242');
    expect(body.deadlineAt).toBe('2030-01-01T10:02:00.000Z'); // now + 120 s (before hold expiry)

    const row = attemptDb(db, body.id);
    expect(row.status).toBe('created');
    expect(row.last4).toBe('4242');
    expect(row.amount_toman).toBe(240_000);
    expect(row.deadline_at).toBe('2030-01-01T10:02:00.000Z');
    expect(row.created_at).toBe(NOW_ISO);

    // Order still pending, hold active, seats still held; nothing sold or ticketed yet.
    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(holdDb(db, order.holdId).status).toBe('active');
    expect(seatStatus(db, a1.id)).toBe('held');
    expect(seatStatus(db, b2.id)).toBe('held');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);
  });

  it('@R24 rejects invalid expiry/CVV2 with 422 field errors and creates no attempt', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);

    const invalid = await attemptReq(app, student, order.id, {
      ...SUCCESS_CARD,
      expiry: '01/20', // past relative to the injected 2030 clock
      cvv2: '1', // too short
    });
    expect(invalid.status).toBe(422);
    const err = invalid.body as ErrorBody;
    expect(err.error.code).toBe('VALIDATION_FAILED');
    expect(err.error.fields).toEqual(
      expect.arrayContaining([
        { field: 'expiry', message: VALIDATION_MESSAGES.expiry },
        { field: 'cvv2', message: VALIDATION_MESSAGES.cvv2 },
      ]),
    );
    expect(attemptCount(db)).toBe(0);

    const badCard = await attemptReq(app, student, order.id, { ...SUCCESS_CARD, cardNumber: '4242 4242 4242 424' });
    expect(badCard.status).toBe(422);
    expect((badCard.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'cardNumber', message: VALIDATION_MESSAGES.cardNumber }]),
    );
    expect(attemptCount(db)).toBe(0);

    // Unknown fields are rejected with 400 and no attempt.
    const extra = await attemptReq(app, student, order.id, { ...SUCCESS_CARD, totalToman: 1000, status: 'paid' });
    expect(extra.status).toBe(400);
    expect((extra.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    expect(attemptCount(db)).toBe(0);
    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expectClean(db);
  });

  it('@R24 never stores or logs PAN, expiry, CVV2 or cardholder name (only last4)', async () => {
    const ctx = createContext({}, { captureLogs: true });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);

    const card = {
      cardNumber: '5111 2222 3333 4242',
      expiry: '11/31',
      cvv2: '9182',
      cardholderName: 'Secret Cardholder Name',
    };
    const secrets = ['5111222233334242', '5111 2222 3333 4242', '11/31', '9182', 'Secret Cardholder Name'];
    const distinctSecrets = ['5111222233334242', '11/31', 'Secret Cardholder Name'];

    // Force a 500 on the card-bearing attempt request: a trigger aborts the payment_attempts
    // insert so the error handler logs the failure (with the request context) via the logger.
    db.exec("CREATE TRIGGER fail_attempt_insert BEFORE INSERT ON payment_attempts BEGIN SELECT RAISE(ABORT, 'attempt boom'); END");
    const failedRes = await attemptReq(app, student, order.id, card);
    db.exec('DROP TRIGGER fail_attempt_insert');
    expect(failedRes.status).toBe(500);
    expect((failedRes.body as ErrorBody).error.code).toBe('INTERNAL_ERROR');
    expect(attemptCount(db)).toBe(0);
    expect(orderDb(db, order.id).status).toBe('pending_payment');

    // The captured log output is non-empty (the 5xx was logged) and contains no card data.
    expect(ctx.logLines.length).toBeGreaterThan(0);
    expect(ctx.logLines.some(({ level }) => level === 'error')).toBe(true);
    for (const { line } of ctx.logLines) {
      for (const secret of secrets) {
        if (secret === '9182') continue; // checked below after stripping the random requestId
        expect(line).not.toContain(secret);
      }
      const record = JSON.parse(line) as Record<string, unknown>;
      const { requestId: _requestId, ...rest } = record;
      expect(JSON.stringify(rest)).not.toContain('9182');
    }

    // After the trigger is dropped the same card creates an attempt normally (only last4 stored).
    const attemptRes = await attemptReq(app, student, order.id, card);
    expect(attemptRes.status).toBe(201);
    const attempt = attemptRes.body as AttemptBody;
    expect(attempt.last4).toBe('4242');
    expect(attempt.outcome).toBe('success');

    const confirmRes = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(confirmRes.status).toBe(200);

    // Scan every table in the database for any card secret (only last4 may appear). Random UUIDs
    // are masked before the 4-digit CVV2 check so an id can never cause a false match.
    const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
    const tables = db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    );
    expect(tables.length).toBeGreaterThan(5);
    for (const { name } of tables) {
      const allRows = db.all<Record<string, unknown>>(`SELECT * FROM "${name}"`);
      const tableText = JSON.stringify(allRows);
      for (const secret of distinctSecrets) {
        expect(tableText, `table ${name}`).not.toContain(secret);
      }
      expect(tableText.replace(UUID_RE, ''), `table ${name}`).not.toContain('9182');
    }

    const attemptRows = db.all<Record<string, unknown>>('SELECT * FROM payment_attempts');
    expect(attemptRows).toHaveLength(1);
    expect(Object.keys(attemptRows[0] ?? {}).sort()).toEqual([
      'amount_toman',
      'created_at',
      'deadline_at',
      'id',
      'last4',
      'order_id',
      'status',
      'updated_at',
    ]);
    expectClean(db);
  });

  it('@R24 timeout card returns outcome pending before its deadline and keeps the order pending_payment', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);

    const res = await attemptReq(app, student, order.id, TIMEOUT_CARD);
    expect(res.status).toBe(201);
    const body = res.body as AttemptBody;
    expect(body.outcome).toBe('pending');
    expect(body.last4).toBe('9995');
    expect(body.amountToman).toBe(PRICE);
    expect(body.deadlineAt).toBe('2030-01-01T10:02:00.000Z');

    expect(attemptDb(db, body.id).status).toBe('created');
    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(holdDb(db, order.holdId).status).toBe('active');
    expect(seatStatus(db, a1.id)).toBe('held');
    expectClean(db);
  });

  it('@R24/@R26 colliding last4: 1111 1111 1111 4242 reports success and pays; 1111 1111 1111 9995 reports pending and times out', async () => {
    // Documented last4-only limitation (frozen schema stores only last4, no outcome column):
    // the attempt response is derived from the same stored-last4 classification confirm uses, so
    // a non-test card ending in 4242/9995 behaves exactly like that test card in both calls.
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '60' });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const collidesSuccess = { cardNumber: '1111 1111 1111 4242', expiry: EXPIRY, cvv2: '123', cardholderName: CARDHOLDER };
    const collidesTimeout = { cardNumber: '1111 1111 1111 9995', expiry: EXPIRY, cvv2: '123', cardholderName: CARDHOLDER };

    // Ending in 4242: the attempt response says success and confirm pays.
    const orderA = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attemptA = await createAttempt(app, student, orderA.id, collidesSuccess);
    expect(attemptA.outcome).toBe('success');
    expect(attemptA.last4).toBe('4242');
    const confirmA = await confirmReq(app, student, orderA.id, randomUUID(), {
      attemptId: attemptA.id,
      amountToman: orderA.totalToman,
    });
    expect(confirmA.status).toBe(200);
    expect((confirmA.body as ConfirmBody).status).toBe('paid');

    // Ending in 9995: the attempt response says pending and confirm times out at the deadline.
    const orderB = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-2').id]);
    const attemptB = await createAttempt(app, student, orderB.id, collidesTimeout);
    expect(attemptB.outcome).toBe('pending');
    expect(attemptB.last4).toBe('9995');
    expect(attemptB.deadlineAt).toBe('2030-01-01T10:01:00.000Z');
    const beforeDeadline = await confirmReq(app, student, orderB.id, randomUUID(), {
      attemptId: attemptB.id,
      amountToman: orderB.totalToman,
    });
    expect(beforeDeadline.status).toBe(200);
    expect(beforeDeadline.body).toEqual({ orderId: orderB.id, status: 'pending_payment' });

    ctx.clock.advance(60_001);
    const afterDeadline = await confirmReq(app, student, orderB.id, randomUUID(), {
      attemptId: attemptB.id,
      amountToman: orderB.totalToman,
    });
    expect(afterDeadline.status).toBe(200);
    expect(afterDeadline.body).toEqual({ orderId: orderB.id, status: 'failed', failureReason: 'gateway_timeout' });
    expect(attemptDb(db, attemptB.id).status).toBe('timed_out');
    expect(orderDb(db, orderB.id).failure_reason).toBe('gateway_timeout');
    expectClean(db);
  });
});

describe('POST /api/orders/:id/payment-attempts outcome consistency with confirm @R24 @R26', () => {
  it('@R24 the canonical declined card reports declined and confirm fails with declined', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, student, order.id, DECLINED_CARD);
    expect(attempt.outcome).toBe('declined');
    const confirm = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(confirm.status).toBe(200);
    expect((confirm.body as ConfirmBody).status).toBe('failed');
    expect((confirm.body as ConfirmBody).failureReason).toBe('declined');
    expectClean(db);
  });
});

describe('POST /api/orders/:id/payment-attempts deadline clamp @R24', () => {
  it('@R24 clamps the attempt deadline to the hold expiry when the hold expires sooner', async () => {
    const ctx = createContext({ HOLD_TTL_SECONDS: '30', PAYMENT_TIMEOUT_SECONDS: '120' });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);

    const res = await attemptReq(app, student, order.id, TIMEOUT_CARD);
    expect(res.status).toBe(201);
    const body = res.body as AttemptBody;
    expect(body.deadlineAt).toBe('2030-01-01T10:00:30.000Z'); // min(now+120s, hold expiry now+30s)
    expect(attemptDb(db, body.id).deadline_at).toBe('2030-01-01T10:00:30.000Z');
    expectClean(db);
  });
});

// --- @R25 idempotency ---

describe('POST /api/orders/:id/payment-confirm idempotency @R25', () => {
  it('@R25 confirm with key K1 pays and issues 2 tickets; replay with K1 returns the identical body', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b2 = seatByLabel(event, 'B-2');
    const order = await createOrderViaApi(app, student, event, [a1.id, b2.id]);
    const attempt = await createAttempt(app, student, order.id);
    const key = randomUUID();
    const payload = { attemptId: attempt.id, amountToman: order.totalToman };

    const first = await confirmReq(app, student, order.id, key, payload);
    expect(first.status).toBe(200);
    const firstBody = first.body as ConfirmBody;
    expect(firstBody.orderId).toBe(order.id);
    expect(firstBody.status).toBe('paid');
    expect(firstBody.tickets).toHaveLength(2);
    const codes = firstBody.tickets?.map((ticket) => ticket.code) ?? [];
    expect(new Set(codes).size).toBe(2);
    for (const ticket of firstBody.tickets ?? []) {
      expect(ticket.code.length).toBeGreaterThanOrEqual(16);
      expect(ticket.status).toBe('valid');
      expect(ticket.orderId).toBe(order.id);
      expect(ticket.eventId).toBe(event.id);
      expect(ticket.eventTitle).toBe('رویداد پرداخت آزمایشی');
      expect(ticket.venue).toBe('سالن آزمایشی');
      expect(ticket.startAt).toBe(FUTURE_START);
      expect(ticket.priceToman).toBe(PRICE);
      expect(ticket.refundAmount).toBeNull();
      expect(ticket.createdAt).toBe(NOW_ISO);
    }
    expect(firstBody.tickets?.map((t) => t.seatLabel).sort()).toEqual(['A-1', 'B-2']);

    const orderAfter = orderDb(db, order.id);
    expect(orderAfter.status).toBe('paid');
    expect(orderAfter.paid_at).toBe(NOW_ISO);
    expect(ticketsDb(db, order.id)).toHaveLength(2);

    // Stored response row.
    const stored = idemDb(db, key);
    expect(stored).toBeDefined();
    expect(stored?.order_id).toBe(order.id);
    expect(stored?.response_status).toBe(200);
    expect(stored?.request_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(stored?.response_body ?? '{}')).toEqual(firstBody);

    // Replay: identical raw body, still 2 tickets, seats/order untouched.
    const replay = await confirmReq(app, student, order.id, key, payload);
    expect(replay.status).toBe(200);
    expect(replay.text).toBe(first.text);
    expect(ticketsDb(db, order.id)).toHaveLength(2);
    expect(orderDb(db, order.id)).toEqual(orderAfter);
    expect(seatStatus(db, a1.id)).toBe('sold');
    expect(seatStatus(db, b2.id)).toBe('sold');
    expectClean(db);
  });

  it('@R25 same key with a different attemptId or amount is 422 IDEMPOTENCY_KEY_REUSED and changes nothing', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    const attempt = await createAttempt(app, student, order.id);
    const key = randomUUID();
    const payload = { attemptId: attempt.id, amountToman: order.totalToman };

    const first = await confirmReq(app, student, order.id, key, payload);
    expect(first.status).toBe(200);
    const storedBefore = idemDb(db, key);
    const ticketsBefore = ticketsDb(db, order.id);

    const differentAttempt = await confirmReq(app, student, order.id, key, {
      attemptId: randomUUID(),
      amountToman: order.totalToman,
    });
    expect(differentAttempt.status).toBe(422);
    expect((differentAttempt.body as ErrorBody).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect((differentAttempt.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.IDEMPOTENCY_KEY_REUSED);

    const differentAmount = await confirmReq(app, student, order.id, key, {
      attemptId: attempt.id,
      amountToman: 1000,
    });
    expect(differentAmount.status).toBe(422);
    expect((differentAmount.body as ErrorBody).error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    expect(idemDb(db, key)).toEqual(storedBefore);
    expect(ticketsDb(db, order.id)).toEqual(ticketsBefore);
    expect(orderDb(db, order.id).status).toBe('paid');
    expectClean(db);
  });

  it('@R25 a new key on a paid order returns 200 current state with the same tickets and no new ticket', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, student, order.id);
    const key1 = randomUUID();
    const first = await confirmReq(app, student, order.id, key1, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(first.status).toBe(200);
    const firstBody = first.body as ConfirmBody;
    expect(firstBody.tickets).toHaveLength(1);
    const paidAtBefore = orderDb(db, order.id).paid_at;

    const key2 = randomUUID();
    const second = await confirmReq(app, student, order.id, key2, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(second.status).toBe(200);
    const secondBody = second.body as ConfirmBody;
    expect(secondBody.status).toBe('paid');
    expect(secondBody.orderId).toBe(order.id);
    expect(secondBody.tickets).toEqual(firstBody.tickets);
    expect(ticketsDb(db, order.id)).toHaveLength(1);
    expect(orderDb(db, order.id).paid_at).toBe(paidAtBefore);
    expect(idemDb(db, key2)?.response_status).toBe(200);
    expectClean(db);
  });

  it('@R25 retention: the sweep purges idempotency keys older than 24 h and keeps recent ones', async () => {
    const ctx = createContext();
    const { app, db, cfg } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, student, order.id);
    const recentKey = randomUUID();
    const confirm = await confirmReq(app, student, order.id, recentKey, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(confirm.status).toBe(200);

    const oldKey = randomUUID();
    const almostOldKey = randomUUID();
    db.run(
      `INSERT INTO idempotency_keys (key, order_id, request_hash, response_status, response_body, created_at)
       VALUES (?, ?, 'hash', 200, '{}', ?)`,
      oldKey,
      order.id,
      '2029-12-31T09:00:00.000Z', // 25 h before NOW_MS
    );
    db.run(
      `INSERT INTO idempotency_keys (key, order_id, request_hash, response_status, response_body, created_at)
       VALUES (?, ?, 'hash', 200, '{}', ?)`,
      almostOldKey,
      order.id,
      '2029-12-31T11:00:00.000Z', // 23 h before NOW_MS
    );

    const counts = runSweep(db, cfg, ctx.clock.now());
    expect(counts.idempotencyKeys).toBe(1);
    expect(idemDb(db, oldKey)).toBeUndefined();
    expect(idemDb(db, almostOldKey)).toBeDefined();
    expect(idemDb(db, recentKey)).toBeDefined();
    expectClean(db);
  });

  it('@R25 validates the Idempotency-Key header and confirm body (400/422)', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, student, order.id);
    const payload = { attemptId: attempt.id, amountToman: order.totalToman };

    const missingKey = await confirmReq(app, student, order.id, undefined, payload);
    expect(missingKey.status).toBe(400);
    const missingErr = missingKey.body as ErrorBody;
    expect(missingErr.error.code).toBe('VALIDATION_FAILED');
    expect(missingErr.error.fields).toEqual(
      expect.arrayContaining([{ field: 'idempotencyKey', message: VALIDATION_MESSAGES.idempotencyKey }]),
    );

    const badKey = await confirmReq(app, student, order.id, 'not-a-uuid', payload);
    expect(badKey.status).toBe(400);
    expect((badKey.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'idempotencyKey', message: VALIDATION_MESSAGES.idempotencyKey }]),
    );

    const badBody = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: 'nope',
      amountToman: order.totalToman,
    });
    expect(badBody.status).toBe(422);
    expect((badBody.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'attemptId', message: VALIDATION_MESSAGES.attemptId }]),
    );

    const unknownField = await confirmReq(app, student, order.id, randomUUID(), {
      ...payload,
      status: 'paid',
    });
    expect(unknownField.status).toBe(400);
    expect((unknownField.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'status', message: expect.any(String) }]),
    );

    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expectClean(db);
  });
});

// --- @R26 success + atomicity ---

describe('POST /api/orders/:id/payment-confirm success @R26', () => {
  it('@R26 success atomically sets order paid, hold converted, seats sold, attempt succeeded and issues one ticket per seat', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const a2 = seatByLabel(event, 'A-2');
    const order = await createOrderViaApi(app, student, event, [a1.id, a2.id]);
    const attempt = await createAttempt(app, student, order.id);

    const res = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(res.status).toBe(200);
    const body = res.body as ConfirmBody;
    expect(body.status).toBe('paid');
    expect(body.tickets).toHaveLength(2);

    const orderRow = orderDb(db, order.id);
    expect(orderRow.status).toBe('paid');
    expect(orderRow.paid_at).toBe(NOW_ISO);
    expect(orderRow.updated_at).toBe(NOW_ISO);
    expect(holdDb(db, order.holdId).status).toBe('converted');
    expect(activeHoldSeatCount(db, order.holdId)).toBe(0);
    expect(seatStatus(db, a1.id)).toBe('sold');
    expect(seatStatus(db, a2.id)).toBe('sold');
    expect(attemptDb(db, attempt.id).status).toBe('succeeded');

    const tickets = ticketsDb(db, order.id);
    expect(tickets).toHaveLength(2);
    expect(new Set(tickets.map((ticket) => ticket.code)).size).toBe(2);
    for (const ticket of tickets) {
      expect(ticket.code).toMatch(/^[A-Z2-7]{24}$/);
      expect(ticket.code.length).toBeGreaterThanOrEqual(16);
      expect(ticket.status).toBe('valid');
      expect(ticket.user_id).toBe(student.user.id);
    }
    expect(new Set(tickets.map((ticket) => ticket.seat_id))).toEqual(new Set([a1.id, a2.id]));
    expectClean(db);
  });

  it('@R26 atomicity: a failure while inserting tickets rolls back order, hold, seats, attempt and idempotency row', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b1 = seatByLabel(event, 'B-1');
    const order = await createOrderViaApi(app, student, event, [a1.id, b1.id]);
    const attempt = await createAttempt(app, student, order.id);
    const key = randomUUID();
    const payload = { attemptId: attempt.id, amountToman: order.totalToman };

    db.exec("CREATE TRIGGER fail_ticket_insert BEFORE INSERT ON tickets BEGIN SELECT RAISE(ABORT, 'boom'); END");

    const failed = await confirmReq(app, student, order.id, key, payload);
    expect(failed.status).toBe(500);
    expect((failed.body as ErrorBody).error.code).toBe('INTERNAL_ERROR');

    // Nothing changed.
    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(orderDb(db, order.id).paid_at).toBeNull();
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expect(idemDb(db, key)).toBeUndefined();
    expect(holdDb(db, order.holdId).status).toBe('active');
    expect(activeHoldSeatCount(db, order.holdId)).toBe(2);
    expect(seatStatus(db, a1.id)).toBe('held');
    expect(seatStatus(db, b1.id)).toBe('held');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);

    // Drop the trigger and retry the same key/payload: it now succeeds.
    db.exec('DROP TRIGGER fail_ticket_insert');
    const retried = await confirmReq(app, student, order.id, key, payload);
    expect(retried.status).toBe(200);
    expect((retried.body as ConfirmBody).status).toBe('paid');
    expect(ticketsDb(db, order.id)).toHaveLength(2);
    expectClean(db);
  });
});

// --- @R27 declined ---

describe('POST /api/orders/:id/payment-confirm declined card @R27', () => {
  it('@R27 declined card fails the order, releases the hold, frees seats and issues no ticket', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b3 = seatByLabel(event, 'B-3');
    const order = await createOrderViaApi(app, student, event, [a1.id, b3.id]);
    const attempt = await createAttempt(app, student, order.id, DECLINED_CARD);
    expect(attempt.outcome).toBe('declined');
    expect(attempt.last4).toBe('0002');

    const res = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(res.status).toBe(200);
    const body = res.body as ConfirmBody;
    expect(body).toEqual({ orderId: order.id, status: 'failed', failureReason: 'declined' });

    const orderRow = orderDb(db, order.id);
    expect(orderRow.status).toBe('failed');
    expect(orderRow.failure_reason).toBe('declined');
    expect(orderRow.paid_at).toBeNull();
    expect(attemptDb(db, attempt.id).status).toBe('declined');
    expect(holdDb(db, order.holdId).status).toBe('released');
    expect(activeHoldSeatCount(db, order.holdId)).toBe(0);
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(seatStatus(db, b3.id)).toBe('available');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);
  });

  it('@R27 a later success confirm with a new key on the failed order is 409 ORDER_NOT_PAYABLE (not stored)', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    const declinedAttempt = await createAttempt(app, student, order.id, DECLINED_CARD);
    const declined = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: declinedAttempt.id,
      amountToman: order.totalToman,
    });
    expect(declined.status).toBe(200);

    const newAttempt = await attemptReq(app, student, order.id, SUCCESS_CARD);
    expect(newAttempt.status).toBe(409);
    expect((newAttempt.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect((newAttempt.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.ORDER_NOT_PAYABLE);

    const newKey = randomUUID();
    const late = await confirmReq(app, student, order.id, newKey, {
      attemptId: declinedAttempt.id,
      amountToman: order.totalToman,
    });
    expect(late.status).toBe(409);
    expect((late.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(idemDb(db, newKey)).toBeUndefined();
    expect(orderDb(db, order.id).status).toBe('failed');
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);
  });
});

// --- @R28 cancel ---

describe('POST /api/orders/:id/payment-cancel @R28', () => {
  it('@R28 cancel sets the order cancelled, cancels the created attempt, releases the hold and frees seats', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b1 = seatByLabel(event, 'B-1');
    const order = await createOrderViaApi(app, student, event, [a1.id, b1.id]);
    const attempt = await createAttempt(app, student, order.id);

    const res = await cancelReq(app, student, order.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ orderId: order.id, status: 'cancelled' });

    expect(orderDb(db, order.id).status).toBe('cancelled');
    expect(attemptDb(db, attempt.id).status).toBe('cancelled');
    expect(holdDb(db, order.holdId).status).toBe('released');
    expect(activeHoldSeatCount(db, order.holdId)).toBe(0);
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(seatStatus(db, b1.id)).toBe('available');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);

    // Repeat cancel is idempotent 200 with no further changes.
    const updatedBefore = orderDb(db, order.id).updated_at;
    const again = await cancelReq(app, student, order.id);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ orderId: order.id, status: 'cancelled' });
    expect(orderDb(db, order.id).updated_at).toBe(updatedBefore);
    expectClean(db);
  });

  it('@R28 cancel on a paid order is 409 ORDER_NOT_PAYABLE; cancel after hold expiry is 409 ORDER_NOT_PAYABLE', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);

    // Paid order cannot be cancelled.
    const paidOrder = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const paidAttempt = await createAttempt(app, student, paidOrder.id);
    const paid = await confirmReq(app, student, paidOrder.id, randomUUID(), {
      attemptId: paidAttempt.id,
      amountToman: paidOrder.totalToman,
    });
    expect(paid.status).toBe(200);
    const cancelPaid = await cancelReq(app, student, paidOrder.id);
    expect(cancelPaid.status).toBe(409);
    expect((cancelPaid.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(orderDb(db, paidOrder.id).status).toBe('paid');

    // Order whose hold already expired lazily becomes expired -> cancel is 409 ORDER_NOT_PAYABLE.
    const expiringOrder = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-2').id]);
    ctx.clock.advance(HOLD_TTL_MS + 1000);
    const cancelExpired = await cancelReq(app, student, expiringOrder.id);
    expect(cancelExpired.status).toBe(409);
    expect((cancelExpired.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(orderDb(db, expiringOrder.id).status).toBe('expired');
    expectClean(db);
  });
});

// --- @R29 timeout ---

describe('POST /api/orders/:id/payment-confirm timeout card @R29', () => {
  it('@R29 confirm before the deadline returns 200 pending_payment with no state change', async () => {
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '1' });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    const attempt = await createAttempt(app, student, order.id, TIMEOUT_CARD);
    expect(attempt.outcome).toBe('pending');
    expect(attempt.deadlineAt).toBe('2030-01-01T10:00:01.000Z');

    const key = randomUUID();
    const payload = { attemptId: attempt.id, amountToman: order.totalToman };
    const res = await confirmReq(app, student, order.id, key, payload);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ orderId: order.id, status: 'pending_payment' });

    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expect(holdDb(db, order.holdId).status).toBe('active');
    expect(seatStatus(db, a1.id)).toBe('held');
    expect(idemDb(db, key)?.response_status).toBe(200);

    // Same key + same payload replays the stored pending response.
    const replay = await confirmReq(app, student, order.id, key, payload);
    expect(replay.status).toBe(200);
    expect(replay.text).toBe(res.text);
    expectClean(db);
  });

  it('@R29 confirm at/after the deadline fails the order with gateway_timeout, times out the attempt and frees seats', async () => {
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '1' });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b2 = seatByLabel(event, 'B-2');
    const order = await createOrderViaApi(app, student, event, [a1.id, b2.id]);
    const attempt = await createAttempt(app, student, order.id, TIMEOUT_CARD);

    ctx.clock.advance(1_500); // past the 1 s deadline
    const key = randomUUID();
    const res = await confirmReq(app, student, order.id, key, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ orderId: order.id, status: 'failed', failureReason: 'gateway_timeout' });

    const orderRow = orderDb(db, order.id);
    expect(orderRow.status).toBe('failed');
    expect(orderRow.failure_reason).toBe('gateway_timeout');
    expect(attemptDb(db, attempt.id).status).toBe('timed_out');
    expect(holdDb(db, order.holdId).status).toBe('released');
    expect(activeHoldSeatCount(db, order.holdId)).toBe(0);
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(seatStatus(db, b2.id)).toBe('available');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);

    // Later success confirm (new key) and new attempt -> 409 ORDER_NOT_PAYABLE.
    const lateKey = randomUUID();
    const lateConfirm = await confirmReq(app, student, order.id, lateKey, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(lateConfirm.status).toBe(409);
    expect((lateConfirm.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(idemDb(db, lateKey)).toBeUndefined();

    const lateAttempt = await attemptReq(app, student, order.id, SUCCESS_CARD);
    expect(lateAttempt.status).toBe(409);
    expect((lateAttempt.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(seatStatus(db, a1.id)).toBe('available');
    expectClean(db);
  });

  it('@R29 a lazy read after the deadline times the attempt out and fails the order with gateway_timeout', async () => {
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '1' });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    const attempt = await createAttempt(app, student, order.id, TIMEOUT_CARD);

    ctx.clock.advance(1_500);
    const read = await getOrderReq(app, student, order.id);
    expect(read.status).toBe(200);
    const readBody = read.body as OrderBody;
    expect(readBody.status).toBe('failed');
    expect(readBody.failureReason).toBe('gateway_timeout');

    expect(attemptDb(db, attempt.id).status).toBe('timed_out');
    expect(orderDb(db, order.id).status).toBe('failed');
    expect(orderDb(db, order.id).failure_reason).toBe('gateway_timeout');
    expect(holdDb(db, order.holdId).status).toBe('released');
    expect(activeHoldSeatCount(db, order.holdId)).toBe(0);
    expect(seatStatus(db, a1.id)).toBe('available');
    expectClean(db);

    // Confirm after the read already timed it out -> deterministic 409 ORDER_NOT_PAYABLE, not stored.
    const key = randomUUID();
    const late = await confirmReq(app, student, order.id, key, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(late.status).toBe(409);
    expect((late.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(idemDb(db, key)).toBeUndefined();
    expectClean(db);
  });

  it('@R29 expireTimedOutAttemptsInTx is idempotent and callable directly by the sweep', async () => {
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '1' });
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    const attempt = await createAttempt(app, student, order.id, TIMEOUT_CARD);

    // Before the deadline nothing happens.
    expect(tx(db, () => expireTimedOutAttemptsInTx(db, ctx.clock.now()))).toBe(0);
    expect(attemptDb(db, attempt.id).status).toBe('created');

    ctx.clock.advance(1_500);
    expect(tx(db, () => expireTimedOutAttemptsInTx(db, ctx.clock.now()))).toBe(1);
    expect(attemptDb(db, attempt.id).status).toBe('timed_out');
    expect(orderDb(db, order.id).status).toBe('failed');
    expect(seatStatus(db, a1.id)).toBe('available');

    // Second call changes nothing.
    expect(tx(db, () => expireTimedOutAttemptsInTx(db, ctx.clock.now()))).toBe(0);
    expectClean(db);
  });
});

// --- @R30 expired hold ---

describe('POST /api/orders/:id/payment-confirm expired hold @R30', () => {
  it('@R30 confirm after the hold expires returns 409 HOLD_EXPIRED (stored) even when another student holds the seat', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const first = await registerViaApi(app);
    const second = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, first, event, [a1.id]);
    const attempt = await createAttempt(app, first, order.id);
    const key = randomUUID();
    const payload = { attemptId: attempt.id, amountToman: order.totalToman };

    // Clock passes the hold expiry; another student takes the seat (lazy expiry frees it first).
    ctx.clock.advance(HOLD_TTL_MS + 1000);
    const secondHold = await postHold(app, second, event.id, [a1.id]);
    expect(secondHold.status).toBe(201);
    expect(seatStatus(db, a1.id)).toBe('held');
    expect(orderDb(db, order.id).status).toBe('expired');

    const res = await confirmReq(app, first, order.id, key, payload);
    expect(res.status).toBe(409);
    const err = res.body as ErrorBody;
    expect(err.error.code).toBe('HOLD_EXPIRED');
    expect(err.error.message).toBe(ERROR_MESSAGES.HOLD_EXPIRED);

    // Order expired, no ticket, the other student's hold/seat untouched.
    expect(orderDb(db, order.id).status).toBe('expired');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expect(holdDb(db, order.holdId).status).toBe('expired');
    expect(seatStatus(db, a1.id)).toBe('held');
    expect(holdDb(db, (secondHold.body as { id: string }).id).status).toBe('active');
    expectClean(db);

    // Stored 409 response and verbatim replay.
    const stored = idemDb(db, key);
    expect(stored?.response_status).toBe(409);
    expect(JSON.parse(stored?.response_body ?? '{}')).toEqual(err);
    const replay = await confirmReq(app, first, order.id, key, payload);
    expect(replay.status).toBe(409);
    expect(replay.text).toBe(res.text);
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expectClean(db);
  });

  it('@R30 confirm on a pending order whose hold was released returns 409 HOLD_EXPIRED, marks the order expired and stores the 409', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    const attempt = await createAttempt(app, student, order.id);

    // Owner releases the hold on the gateway page; the order stays pending_payment until confirm.
    const release = await withCsrf(request(app).delete(`/api/holds/${order.holdId}`), student.sid, student.csrf);
    expect(release.status).toBe(200);
    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(holdDb(db, order.holdId).status).toBe('released');

    const key = randomUUID();
    const res = await confirmReq(app, student, order.id, key, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(res.status).toBe(409);
    expect((res.body as ErrorBody).error.code).toBe('HOLD_EXPIRED');
    expect(orderDb(db, order.id).status).toBe('expired');
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expect(idemDb(db, key)?.response_status).toBe(409);
    expectClean(db);
  });

  it('@R30 creating an attempt on an expired hold is 409 HOLD_EXPIRED, marks the order expired and frees seats', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);

    ctx.clock.advance(HOLD_TTL_MS + 1000);
    const res = await attemptReq(app, student, order.id, SUCCESS_CARD);
    expect(res.status).toBe(409);
    expect((res.body as ErrorBody).error.code).toBe('HOLD_EXPIRED');
    expect((res.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.HOLD_EXPIRED);
    expect(orderDb(db, order.id).status).toBe('expired');
    expect(holdDb(db, order.holdId).status).toBe('expired');
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(attemptCount(db, order.id)).toBe(0);
    expectClean(db);
  });

  it('@R30 an expired order with a missing, foreign or non-created attempt is 409 ORDER_NOT_PAYABLE (not stored)', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const orderA = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const orderB = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-2').id]);
    const attemptA = await createAttempt(app, student, orderA.id);
    const attemptB = await createAttempt(app, student, orderB.id);

    // Both holds lapse; a plain read lazily marks both orders expired (attempts stay `created`).
    ctx.clock.advance(HOLD_TTL_MS + 1_000);
    const read = await getOrderReq(app, student, orderA.id);
    expect(read.status).toBe(200);
    expect((read.body as OrderBody).status).toBe('expired');
    expect(orderDb(db, orderB.id).status).toBe('expired');
    expect(attemptDb(db, attemptA.id).status).toBe('created');

    // Missing attempt id.
    const missingKey = randomUUID();
    const missing = await confirmReq(app, student, orderA.id, missingKey, {
      attemptId: randomUUID(),
      amountToman: orderA.totalToman,
    });
    expect(missing.status).toBe(409);
    expect((missing.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(idemDb(db, missingKey)).toBeUndefined();

    // Foreign attempt (created, but belongs to order B).
    const foreignKey = randomUUID();
    const foreign = await confirmReq(app, student, orderA.id, foreignKey, {
      attemptId: attemptB.id,
      amountToman: orderA.totalToman,
    });
    expect(foreign.status).toBe(409);
    expect((foreign.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(idemDb(db, foreignKey)).toBeUndefined();

    // Own attempt in a non-created state (e.g. cancelled/superseded/timed_out).
    db.run("UPDATE payment_attempts SET status = 'timed_out' WHERE id = ?", attemptA.id);
    const nonCreatedKey = randomUUID();
    const nonCreated = await confirmReq(app, student, orderA.id, nonCreatedKey, {
      attemptId: attemptA.id,
      amountToman: orderA.totalToman,
    });
    expect(nonCreated.status).toBe(409);
    expect((nonCreated.body as ErrorBody).error.code).toBe('ORDER_NOT_PAYABLE');
    expect(idemDb(db, nonCreatedKey)).toBeUndefined();

    expect(orderDb(db, orderA.id).status).toBe('expired');
    expect(ticketsDb(db, orderA.id)).toHaveLength(0);
    expectClean(db);
  });
});

// --- @R31 amount + payload tampering ---

describe('POST /api/orders/:id/payment-confirm amount and payload @R31', () => {
  it('@R31 a mismatched amount is 422 AMOUNT_MISMATCH, changes nothing and is not stored', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    expect(order.totalToman).toBe(PRICE);
    const attempt = await createAttempt(app, student, order.id);

    const key = randomUUID();
    const mismatch = await confirmReq(app, student, order.id, key, {
      attemptId: attempt.id,
      amountToman: 1000,
    });
    expect(mismatch.status).toBe(422);
    expect((mismatch.body as ErrorBody).error.code).toBe('AMOUNT_MISMATCH');
    expect((mismatch.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.AMOUNT_MISMATCH);

    // Nothing changed and the key was not stored.
    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(orderDb(db, order.id).total_toman).toBe(PRICE);
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expect(holdDb(db, order.holdId).status).toBe('active');
    expect(seatStatus(db, a1.id)).toBe('held');
    expect(ticketsDb(db, order.id)).toHaveLength(0);
    expect(idemDb(db, key)).toBeUndefined();

    // The same key is still usable with the correct amount (the 422 was not stored).
    const ok = await confirmReq(app, student, order.id, key, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(ok.status).toBe(200);
    expect((ok.body as ConfirmBody).status).toBe('paid');
    expectClean(db);
  });

  it('@R31 payload fields cannot set total/status; extra fields are 400 and invalid amounts are 422', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, student, order.id);

    const tampered = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: order.totalToman,
      totalToman: 1000,
      status: 'paid',
      failureReason: null,
    });
    expect(tampered.status).toBe(400);
    const err = tampered.body as ErrorBody;
    expect(err.error.code).toBe('VALIDATION_FAILED');
    expect(err.error.fields?.map((field) => field.field).sort()).toEqual(['failureReason', 'status', 'totalToman']);

    const negative = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: -1,
    });
    expect(negative.status).toBe(422);
    expect((negative.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'amountToman', message: VALIDATION_MESSAGES.amountToman }]),
    );

    const fractional = await confirmReq(app, student, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: 120_000.5,
    });
    expect(fractional.status).toBe(422);

    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(orderDb(db, order.id).total_toman).toBe(PRICE);
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expectClean(db);
  });
});

// --- @R32 auth, ownership, not-found, validation ---

describe('orders/payments auth and validation @R32', () => {
  const CSRF_ONLY_TOKEN = 'csrf-only-payments-test-token-123456';

  function guestPost(app: Express, path: string, body: unknown): request.Test {
    return request(app)
      .post(path)
      .set('Origin', ORIGIN)
      .set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`)
      .set('X-CSRF-Token', CSRF_ONLY_TOKEN)
      .send(body as object);
  }

  it('@R32 guest requests are 401 UNAUTHENTICATED on orders and payment endpoints', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, student, order.id);

    const guestList = await request(app).get('/api/orders');
    expect(guestList.status).toBe(401);
    expect((guestList.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const guestGet = await request(app).get(`/api/orders/${order.id}`);
    expect(guestGet.status).toBe(401);

    const guestAttempt = await guestPost(app, `/api/orders/${order.id}/payment-attempts`, SUCCESS_CARD);
    expect(guestAttempt.status).toBe(401);
    expect((guestAttempt.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const guestConfirm = await guestPost(app, `/api/orders/${order.id}/payment-confirm`, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    }).set('Idempotency-Key', randomUUID());
    expect(guestConfirm.status).toBe(401);

    const guestCancel = await guestPost(app, `/api/orders/${order.id}/payment-cancel`, {});
    expect(guestCancel.status).toBe(401);

    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expectClean(db);
  });

  it('@R32 another student gets 403 FORBIDDEN on get/attempt/confirm/cancel and no state changes', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, owner, event, [seatByLabel(event, 'A-1').id]);
    const attempt = await createAttempt(app, owner, order.id);

    const getRes = await getOrderReq(app, other, order.id);
    expect(getRes.status).toBe(403);
    expect((getRes.body as ErrorBody).error.code).toBe('FORBIDDEN');

    const attemptRes = await attemptReq(app, other, order.id, SUCCESS_CARD);
    expect(attemptRes.status).toBe(403);

    const key = randomUUID();
    const confirmRes = await confirmReq(app, other, order.id, key, {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(confirmRes.status).toBe(403);
    expect(idemDb(db, key)).toBeUndefined();

    const cancelRes = await cancelReq(app, other, order.id);
    expect(cancelRes.status).toBe(403);

    expect(orderDb(db, order.id).status).toBe('pending_payment');
    expect(attemptDb(db, attempt.id).status).toBe('created');
    expect(holdDb(db, order.holdId).status).toBe('active');
    expect(seatStatus(db, seatByLabel(event, 'A-1').id)).toBe('held');
    expectClean(db);
  });

  it('@R32 unknown order id is 404 NOT_FOUND and a bad UUID is 422 on all order/payment routes', async () => {
    const ctx = createContext();
    const { app } = ctx;
    const student = await registerViaApi(app);
    const unknownId = randomUUID();

    for (const res of [
      await getOrderReq(app, student, unknownId),
      await attemptReq(app, student, unknownId, SUCCESS_CARD),
      await confirmReq(app, student, unknownId, randomUUID(), {
        attemptId: randomUUID(),
        amountToman: 1000,
      }),
      await cancelReq(app, student, unknownId),
    ]) {
      expect(res.status).toBe(404);
      expect((res.body as ErrorBody).error.code).toBe('NOT_FOUND');
      expect((res.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.NOT_FOUND);
    }

    const badId = 'not-a-uuid';
    for (const res of [
      await getOrderReq(app, student, badId),
      await attemptReq(app, student, badId, SUCCESS_CARD),
      await confirmReq(app, student, badId, randomUUID(), {
        attemptId: randomUUID(),
        amountToman: 1000,
      }),
      await cancelReq(app, student, badId),
    ]) {
      expect(res.status).toBe(422);
      const err = res.body as ErrorBody;
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.fields).toEqual(
        expect.arrayContaining([{ field: 'id', message: VALIDATION_MESSAGES.id }]),
      );
    }
  });

  it('@R32 an attempt from another order or unknown attempt is 409 PAYMENT_ATTEMPT_USED and leaks nothing', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const orderA = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id]);
    const orderB = await createOrderViaApi(app, student, event, [seatByLabel(event, 'B-1').id]);
    const attemptA = await createAttempt(app, student, orderA.id);

    const foreignAttempt = await confirmReq(app, student, orderB.id, randomUUID(), {
      attemptId: attemptA.id,
      amountToman: orderB.totalToman,
    });
    expect(foreignAttempt.status).toBe(409);
    expect((foreignAttempt.body as ErrorBody).error.code).toBe('PAYMENT_ATTEMPT_USED');

    const unknownAttempt = await confirmReq(app, student, orderA.id, randomUUID(), {
      attemptId: randomUUID(),
      amountToman: orderA.totalToman,
    });
    expect(unknownAttempt.status).toBe(409);
    expect((unknownAttempt.body as ErrorBody).error.code).toBe('PAYMENT_ATTEMPT_USED');

    // A used attempt cannot be confirmed again with a new key.
    const firstConfirm = await confirmReq(app, student, orderA.id, randomUUID(), {
      attemptId: attemptA.id,
      amountToman: orderA.totalToman,
    });
    expect(firstConfirm.status).toBe(200);
    const reuse = await confirmReq(app, student, orderA.id, randomUUID(), {
      attemptId: attemptA.id,
      amountToman: orderA.totalToman,
    });
    // Paid order with new key returns 200 current state (R25), not a second ticket.
    expect(reuse.status).toBe(200);
    expect(ticketsDb(db, orderA.id)).toHaveLength(1);
    expect(orderDb(db, orderB.id).status).toBe('pending_payment');
    expectClean(db);
  });
});

// --- permission-matrix admin caller (rows 14–16) ---

describe('orders/payments admin caller (permission-matrix rows 14–16) @R32', () => {
  it('@R32 admin caller: POST payment-attempts -> 201, POST payment-confirm -> 200, POST payment-cancel -> 200 on a student-owned order', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const owner = await registerViaApi(app);
    const admin = await createAdmin(app, db);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const a2 = seatByLabel(event, 'A-2');

    // Row 14: admin creates an attempt on the owner's pending order -> 201.
    const order = await createOrderViaApi(app, owner, event, [a1.id]);
    const attemptRes = await attemptReq(app, admin, order.id, SUCCESS_CARD);
    expect(attemptRes.status).toBe(201);
    const attempt = attemptRes.body as AttemptBody;
    expect(attempt.orderId).toBe(order.id);
    expect(attempt.amountToman).toBe(order.totalToman);
    expect(attemptDb(db, attempt.id).order_id).toBe(order.id);
    expect(orderDb(db, order.id).status).toBe('pending_payment');

    // Row 15: admin confirms the owner's order -> 200 paid; tickets belong to the order owner.
    const confirmRes = await confirmReq(app, admin, order.id, randomUUID(), {
      attemptId: attempt.id,
      amountToman: order.totalToman,
    });
    expect(confirmRes.status).toBe(200);
    const confirmBody = confirmRes.body as ConfirmBody;
    expect(confirmBody.status).toBe('paid');
    expect(confirmBody.tickets).toHaveLength(1);
    expect(confirmBody.tickets?.[0]?.seatLabel).toBe('A-1');
    const tickets = ticketsDb(db, order.id);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]?.user_id).toBe(owner.user.id);
    expect(orderDb(db, order.id).status).toBe('paid');
    expect(seatStatus(db, a1.id)).toBe('sold');

    // Row 16: admin cancels another pending order of the owner -> 200 cancelled, seats freed.
    const order2 = await createOrderViaApi(app, owner, event, [a2.id]);
    const attempt2 = await createAttempt(app, owner, order2.id);
    const cancelRes = await cancelReq(app, admin, order2.id);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body).toEqual({ orderId: order2.id, status: 'cancelled' });
    expect(orderDb(db, order2.id).status).toBe('cancelled');
    expect(attemptDb(db, attempt2.id).status).toBe('cancelled');
    expect(seatStatus(db, a2.id)).toBe('available');
    expectClean(db);
  });
});
