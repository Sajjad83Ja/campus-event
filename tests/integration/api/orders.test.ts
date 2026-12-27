// Integration tests for the orders read API: GET /api/orders (own orders, newest first,
// paginated) and GET /api/orders/:id (owner or admin, with seats and tickets) plus lazy
// expiry/timeout visibility (@R32, @R33, @R35; read side of @R19, @R26, @R29, @R30).
// Each context opens a temp-file SQLite DB, injects a controllable clock and builds the real app
// via createApp(cfg, { db, now }) with the orders router mounted at /api/orders (the B4 line).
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
const HOLD_TTL_MS = 600_000;
const FUTURE_START = '2030-01-05T12:00:00.000Z';
const FUTURE_END = '2030-01-05T15:00:00.000Z';
const PRICE = 120_000;
const SUCCESS_CARD = {
  cardNumber: '4242 4242 4242 4242',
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
  set(ms: number): void;
  advance(ms: number): void;
}

interface OrdersContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

const contexts: OrdersContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}): OrdersContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-orders-'));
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
  const app = createApp(cfg, {
    db,
    now: clock.now,
    mount: (api) => {
      api.use('/orders', createOrdersRouter(db, cfg, clock.now));
    },
  });
  const ctx: OrdersContext = {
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
    fields?: Array<{ field: string; message: string }>;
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
  seats: SeatBody[];
  tickets: TicketBody[];
}

interface OrderListBody {
  items: OrderBody[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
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
    opts.title ?? 'رویداد سفارش آزمایشی',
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

async function createAdmin(app: Express, db: Db, email = 'admin-orders@campus.edu'): Promise<{ sid: string; csrf: string; id: string }> {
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

// --- Request helpers ---

async function createOrderViaApi(
  app: Express,
  student: RegisteredStudent,
  event: EventFixture,
  seatIds: string[],
): Promise<OrderBody> {
  const holdRes = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf).send({
    eventId: event.id,
    seatIds,
  });
  if (holdRes.status !== 201) throw new Error(`create hold failed: ${holdRes.status} ${holdRes.text}`);
  const holdId = (holdRes.body as { id: string }).id;
  const checkout = await withCsrf(request(app).post(`/api/holds/${holdId}/checkout`), student.sid, student.csrf);
  if (checkout.status !== 201) throw new Error(`checkout failed: ${checkout.status} ${checkout.text}`);
  return (checkout.body as { order: OrderBody }).order;
}

function listOrdersReq(app: Express, who: { sid: string; csrf: string }, query = ''): request.Test {
  return withCsrf(request(app).get(`/api/orders${query}`), who.sid, who.csrf);
}

function getOrderReq(app: Express, who: { sid: string; csrf: string }, orderId: string): request.Test {
  return withCsrf(request(app).get(`/api/orders/${orderId}`), who.sid, who.csrf);
}

async function payOrder(
  app: Express,
  student: RegisteredStudent,
  order: OrderBody,
  card: Record<string, string> = SUCCESS_CARD,
): Promise<OrderBody> {
  const attemptRes = await withCsrf(
    request(app).post(`/api/orders/${order.id}/payment-attempts`),
    student.sid,
    student.csrf,
  ).send(card);
  if (attemptRes.status !== 201) throw new Error(`attempt failed: ${attemptRes.status} ${attemptRes.text}`);
  const attemptId = (attemptRes.body as { id: string }).id;
  const confirmRes = await withCsrf(
    request(app).post(`/api/orders/${order.id}/payment-confirm`),
    student.sid,
    student.csrf,
  )
    .set('Idempotency-Key', randomUUID())
    .send({ attemptId, amountToman: order.totalToman });
  if (confirmRes.status !== 200) throw new Error(`confirm failed: ${confirmRes.status} ${confirmRes.text}`);
  return order;
}

function orderStatus(db: Db, orderId: string): string {
  const row = db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', orderId);
  if (row === undefined) throw new Error(`order ${orderId} missing`);
  return row.status;
}

function seatStatus(db: Db, seatId: string): string {
  return db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seatId)?.status ?? 'missing';
}

function expectClean(db: Db): void {
  expect(checkInvariants(db)).toEqual([]);
}

// --- @R33 list ---

describe('GET /api/orders @R33', () => {
  it('@R33 returns only the caller\'s own orders, newest first, with status, amount and timestamps', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const alice = await registerViaApi(app);
    const bob = await registerViaApi(app);
    const event = insertEvent(db);

    const first = await createOrderViaApi(app, alice, event, [seatByLabel(event, 'A-1').id]);
    clock.advance(1_000);
    const second = await createOrderViaApi(app, alice, event, [seatByLabel(event, 'A-2').id, seatByLabel(event, 'B-1').id]);
    clock.advance(1_000);
    const third = await createOrderViaApi(app, alice, event, [seatByLabel(event, 'A-3').id]);
    clock.advance(1_000);
    // Pay the middle order so status/paidAt/tickets are populated in the list too.
    await payOrder(app, alice, second);
    const bobOrder = await createOrderViaApi(app, bob, event, [seatByLabel(event, 'B-2').id]);

    const listRes = await listOrdersReq(app, alice);
    expect(listRes.status).toBe(200);
    const list = listRes.body as OrderListBody;
    expect(Object.keys(list).sort()).toEqual(['items', 'meta']);
    expect(list.items.map((order) => order.id)).toEqual([third.id, second.id, first.id]);
    expect(list.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });

    const items = new Map(list.items.map((order) => [order.id, order]));
    expect(list.items.some((order) => order.id === bobOrder.id)).toBe(false);

    const thirdItem = items.get(third.id) as OrderBody;
    expect(thirdItem).toMatchObject({
      id: third.id,
      eventId: event.id,
      eventTitle: 'رویداد سفارش آزمایشی',
      holdId: third.holdId,
      status: 'pending_payment',
      totalToman: PRICE,
      seatCount: 1,
      failureReason: null,
      refundAmount: null,
      refundedAt: null,
      createdAt: '2030-01-01T10:00:02.000Z',
      paidAt: null,
    });
    expect(thirdItem.updatedAt).toBe('2030-01-01T10:00:02.000Z');
    expect(thirdItem.seats).toHaveLength(1);
    expect(thirdItem.tickets).toEqual([]);

    const secondItem = items.get(second.id) as OrderBody;
    expect(secondItem.status).toBe('paid');
    expect(secondItem.totalToman).toBe(2 * PRICE);
    expect(secondItem.seatCount).toBe(2);
    expect(secondItem.createdAt).toBe('2030-01-01T10:00:01.000Z');
    expect(secondItem.paidAt).toBe('2030-01-01T10:00:03.000Z');
    expect(secondItem.tickets).toHaveLength(2);
    expect(secondItem.tickets.map((ticket) => ticket.seatLabel).sort()).toEqual(['A-2', 'B-1']);
    expect(secondItem.seats.map((seat) => seat.status)).toEqual(['sold', 'sold']);

    // The other student only sees their own order.
    const bobList = (await listOrdersReq(app, bob)).body as OrderListBody;
    expect(bobList.items.map((order) => order.id)).toEqual([bobOrder.id]);
    expect(bobList.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    expectClean(db);
  });

  it('@R33 paginates newest first with accurate meta; an empty list has totalPages 0', async () => {
    const ctx = createContext({ HOLD_LIMIT: '10' }); // 5 open holds for one student (default limit 3)
    const { app, db, clock } = ctx;
    const student = await registerViaApi(app);
    const newcomer = await registerViaApi(app);
    const event = insertEvent(db);

    // 5 orders in one event: seats A-1, A-2, B-1, B-2, A-3 (booked in that order, 1 s apart).
    const labels = ['A-1', 'A-2', 'B-1', 'B-2', 'A-3'];
    const created: string[] = [];
    for (const label of labels) {
      const order = await createOrderViaApi(app, student, event, [seatByLabel(event, label).id]);
      created.push(order.id);
      clock.advance(1_000);
    }
    const newestFirst = [...created].reverse();

    const page1 = (await listOrdersReq(app, student, '?page=1&pageSize=2')).body as OrderListBody;
    expect(page1.items.map((order) => order.id)).toEqual(newestFirst.slice(0, 2));
    expect(page1.meta).toEqual({ page: 1, pageSize: 2, total: 5, totalPages: 3 });

    const page2 = (await listOrdersReq(app, student, '?page=2&pageSize=2')).body as OrderListBody;
    expect(page2.items.map((order) => order.id)).toEqual(newestFirst.slice(2, 4));
    expect(page2.meta).toEqual({ page: 2, pageSize: 2, total: 5, totalPages: 3 });

    const page3 = (await listOrdersReq(app, student, '?page=3&pageSize=2')).body as OrderListBody;
    expect(page3.items.map((order) => order.id)).toEqual(newestFirst.slice(4));
    expect(page3.meta).toEqual({ page: 3, pageSize: 2, total: 5, totalPages: 3 });

    const page4 = (await listOrdersReq(app, student, '?page=4&pageSize=2')).body as OrderListBody;
    expect(page4.items).toEqual([]);
    expect(page4.meta).toEqual({ page: 4, pageSize: 2, total: 5, totalPages: 3 });

    // Defaults: page 1, pageSize 20.
    const defaults = (await listOrdersReq(app, student)).body as OrderListBody;
    expect(defaults.meta).toEqual({ page: 1, pageSize: 20, total: 5, totalPages: 1 });
    expect(defaults.items).toHaveLength(5);

    // No orders at all.
    const emptyRes = await listOrdersReq(app, newcomer);
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body).toEqual({
      items: [],
      meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    });
    expectClean(db);
  });

  it('@R33 validates pagination query: bad values are 422, unknown params are 400, guest is 401', async () => {
    const ctx = createContext();
    const { app } = ctx;
    const student = await registerViaApi(app);

    for (const [query, field, message] of [
      ['?page=0', 'page', VALIDATION_MESSAGES.page],
      ['?page=abc', 'page', VALIDATION_MESSAGES.page],
      ['?pageSize=0', 'pageSize', VALIDATION_MESSAGES.pageSize],
      ['?pageSize=51', 'pageSize', VALIDATION_MESSAGES.pageSize],
    ] as const) {
      const res = await listOrdersReq(app, student, query);
      expect(res.status).toBe(422);
      const err = res.body as ErrorBody;
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.fields).toEqual(expect.arrayContaining([{ field, message }]));
    }

    const unknown = await listOrdersReq(app, student, '?status=paid');
    expect(unknown.status).toBe(400);
    const unknownErr = unknown.body as ErrorBody;
    expect(unknownErr.error.code).toBe('VALIDATION_FAILED');
    expect(unknownErr.error.fields?.map((entry) => entry.field)).toEqual(['status']);

    const guest = await request(app).get('/api/orders');
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
    expect((guest.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.UNAUTHENTICATED);
  });
});

// --- @R35 get one ---

describe('GET /api/orders/:id @R35', () => {
  it('@R35 owner gets the pending order with held seats and no tickets', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b2 = seatByLabel(event, 'B-2');
    const order = await createOrderViaApi(app, student, event, [a1.id, b2.id]);

    const res = await getOrderReq(app, student, order.id);
    expect(res.status).toBe(200);
    const body = res.body as OrderBody;
    expect(Object.keys(body).sort()).toEqual([
      'createdAt',
      'eventId',
      'eventTitle',
      'failureReason',
      'holdId',
      'id',
      'paidAt',
      'refundAmount',
      'refundedAt',
      'seatCount',
      'seats',
      'status',
      'tickets',
      'totalToman',
      'updatedAt',
    ]);
    expect(body).toMatchObject({
      id: order.id,
      eventId: event.id,
      eventTitle: 'رویداد سفارش آزمایشی',
      holdId: order.holdId,
      status: 'pending_payment',
      totalToman: 2 * PRICE,
      seatCount: 2,
      failureReason: null,
      refundAmount: null,
      refundedAt: null,
      createdAt: NOW_ISO,
      paidAt: null,
      updatedAt: NOW_ISO,
    });
    expect(body.seats).toEqual([
      { id: a1.id, rowLabel: 'A', seatNumber: 1, label: 'A-1', status: 'held' },
      { id: b2.id, rowLabel: 'B', seatNumber: 2, label: 'B-2', status: 'held' },
    ]);
    expect(body.tickets).toEqual([]);
    expectClean(db);
  });

  it('@R35 owner gets the paid order with sold seats and full ticket details', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const a2 = seatByLabel(event, 'A-2');
    const order = await createOrderViaApi(app, student, event, [a1.id, a2.id]);
    await payOrder(app, student, order);

    const res = await getOrderReq(app, student, order.id);
    expect(res.status).toBe(200);
    const body = res.body as OrderBody;
    expect(body.status).toBe('paid');
    expect(body.paidAt).toBe(NOW_ISO);
    expect(body.seats.map((seat) => seat.status)).toEqual(['sold', 'sold']);
    expect(body.tickets).toHaveLength(2);

    const ticket = body.tickets[0] as TicketBody;
    expect(Object.keys(ticket).sort()).toEqual([
      'code',
      'createdAt',
      'eventId',
      'eventTitle',
      'id',
      'orderId',
      'priceToman',
      'refundAmount',
      'rowLabel',
      'seatLabel',
      'seatNumber',
      'startAt',
      'status',
      'venue',
    ]);
    expect(ticket).toMatchObject({
      orderId: order.id,
      eventId: event.id,
      eventTitle: 'رویداد سفارش آزمایشی',
      venue: 'سالن آزمایشی',
      startAt: FUTURE_START,
      rowLabel: 'A',
      seatNumber: 1,
      seatLabel: 'A-1',
      priceToman: PRICE,
      status: 'valid',
      refundAmount: null,
      createdAt: NOW_ISO,
    });
    expect(ticket.code).toMatch(/^[A-Z2-7]{24}$/);
    expect(body.tickets.map((entry) => entry.seatLabel)).toEqual(['A-1', 'A-2']);
    expect(body.tickets.map((entry) => entry.seatNumber)).toEqual([1, 2]);
    expectClean(db);
  });

  it('@R35 refunded order and refunded tickets expose refundAmount and refundedAt', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, student, event, [seatByLabel(event, 'A-1').id, seatByLabel(event, 'B-1').id]);
    await payOrder(app, student, order);

    // Simulate the admin refund action (not owned by this task) directly on the DB.
    clock.advance(5_000);
    const refundIso = '2030-01-01T10:00:05.000Z';
    db.run(
      "UPDATE orders SET status = 'refunded', refund_amount = ?, refunded_at = ?, updated_at = ? WHERE id = ?",
      order.totalToman,
      refundIso,
      refundIso,
      order.id,
    );
    db.run("UPDATE tickets SET status = 'refunded' WHERE order_id = ?", order.id);
    expectClean(db);

    const res = await getOrderReq(app, student, order.id);
    expect(res.status).toBe(200);
    const body = res.body as OrderBody;
    expect(body.status).toBe('refunded');
    expect(body.refundAmount).toBe(2 * PRICE);
    expect(body.refundedAt).toBe(refundIso);
    expect(body.paidAt).toBe(NOW_ISO);
    expect(body.tickets).toHaveLength(2);
    for (const ticket of body.tickets) {
      expect(ticket.status).toBe('refunded');
      expect(ticket.refundAmount).toBe(PRICE);
    }
  });

  it('@R35 other student gets 403 FORBIDDEN without order data; admin gets 200', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);
    const admin = await createAdmin(app, db);
    const event = insertEvent(db);
    const order = await createOrderViaApi(app, owner, event, [seatByLabel(event, 'A-1').id]);

    const forbidden = await getOrderReq(app, other, order.id);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({
      error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN },
    });

    const asAdmin = await getOrderReq(app, admin, order.id);
    expect(asAdmin.status).toBe(200);
    expect((asAdmin.body as OrderBody).id).toBe(order.id);
    expect((asAdmin.body as OrderBody).holdId).toBe(order.holdId);

    // Admin's own order list is still only their own orders (self-scoped).
    const adminList = (await listOrdersReq(app, admin)).body as OrderListBody;
    expect(adminList.items).toEqual([]);
    expect(adminList.meta.total).toBe(0);
    expectClean(db);
  });

  it('@R35 guest is 401, unknown id is 404 NOT_FOUND, non-UUID id is 422', async () => {
    const ctx = createContext();
    const { app } = ctx;
    const student = await registerViaApi(app);

    const guest = await request(app).get(`/api/orders/${randomUUID()}`);
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const missing = await getOrderReq(app, student, randomUUID());
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND },
    });

    const badId = await getOrderReq(app, student, 'not-a-uuid');
    expect(badId.status).toBe(422);
    const err = badId.body as ErrorBody;
    expect(err.error.code).toBe('VALIDATION_FAILED');
    expect(err.error.fields).toEqual(expect.arrayContaining([{ field: 'id', message: VALIDATION_MESSAGES.id }]));
  });
});

// --- Lazy expiry visibility on reads (@R19, @R29, @R30) ---

describe('orders reads reflect lazy hold expiry and payment timeouts', () => {
  it('@R19/@R30 a pending order whose hold TTL elapsed reads as expired with seats released', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);
    expect(seatStatus(db, a1.id)).toBe('held');

    clock.advance(HOLD_TTL_MS + 1_000);
    const res = await getOrderReq(app, student, order.id);
    expect(res.status).toBe(200);
    const body = res.body as OrderBody;
    expect(body.status).toBe('expired');
    expect(body.failureReason).toBeNull();
    expect(body.paidAt).toBeNull();
    expect(body.seats[0]?.status).toBe('available');
    expect(body.tickets).toEqual([]);
    expect(seatStatus(db, a1.id)).toBe('available');
    expect(orderStatus(db, order.id)).toBe('expired');
    expectClean(db);

    // The list also reflects the expired status (and used the same lazy expiry path).
    const list = (await listOrdersReq(app, student)).body as OrderListBody;
    expect(list.items[0]?.status).toBe('expired');
    expectClean(db);
  });

  it('@R19 the list call itself lazily expires a due hold before answering', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);

    clock.advance(HOLD_TTL_MS + 1_000);
    const list = (await listOrdersReq(app, student)).body as OrderListBody;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]?.id).toBe(order.id);
    expect(list.items[0]?.status).toBe('expired');
    expect(seatStatus(db, a1.id)).toBe('available');
    expectClean(db);
  });

  it('@R29 a pending timeout-card order reads as pending before the deadline and failed/gateway_timeout after it', async () => {
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '1' });
    const { app, db, clock } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, student, event, [a1.id]);

    const attemptRes = await withCsrf(
      request(app).post(`/api/orders/${order.id}/payment-attempts`),
      student.sid,
      student.csrf,
    ).send(TIMEOUT_CARD);
    expect(attemptRes.status).toBe(201);

    // Before the 1 s deadline: the attempt is still pending, the order stays pending_payment.
    const before = (await getOrderReq(app, student, order.id)).body as OrderBody;
    expect(before.status).toBe('pending_payment');
    expect(before.failureReason).toBeNull();
    expect(before.seats[0]?.status).toBe('held');

    clock.advance(1_500);
    const after = (await getOrderReq(app, student, order.id)).body as OrderBody;
    expect(after.status).toBe('failed');
    expect(after.failureReason).toBe('gateway_timeout');
    expect(after.paidAt).toBeNull();
    expect(after.seats[0]?.status).toBe('available');
    expect(after.tickets).toEqual([]);
    expect(seatStatus(db, a1.id)).toBe('available');
    const attempt = db.get<{ status: string }>('SELECT status FROM payment_attempts WHERE order_id = ?', order.id);
    expect(attempt?.status).toBe('timed_out');
    expectClean(db);

    // A list read reports the same terminal state.
    const list = (await listOrdersReq(app, student)).body as OrderListBody;
    expect(list.items[0]?.status).toBe('failed');
    expect(list.items[0]?.failureReason).toBe('gateway_timeout');
  });

  it('@R29/@R35 a stranger\'s 403 read leaks no order data and the lazy timeout still converges via the sweep helper', async () => {
    const ctx = createContext({ PAYMENT_TIMEOUT_SECONDS: '1' });
    const { app, db, clock } = ctx;
    const owner = await registerViaApi(app);
    const stranger = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const order = await createOrderViaApi(app, owner, event, [a1.id]);
    const attemptRes = await withCsrf(
      request(app).post(`/api/orders/${order.id}/payment-attempts`),
      owner.sid,
      owner.csrf,
    ).send(TIMEOUT_CARD);
    expect(attemptRes.status).toBe(201);

    clock.advance(1_500);
    // The stranger gets 403 and no data; the owner still sees the timeout applied by the lazy path.
    const forbidden = await getOrderReq(app, stranger, order.id);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN } });

    // Direct helper call (what the C3 sweep will invoke) converges to the same state idempotently.
    expect(tx(db, () => expireTimedOutAttemptsInTx(db, clock.now()))).toBe(0);
    expect(orderStatus(db, order.id)).toBe('failed');
    expect(seatStatus(db, a1.id)).toBe('available');
    expectClean(db);
  });
});
