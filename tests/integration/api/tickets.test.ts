// Integration tests for the B4 tickets read API: GET /api/tickets (own tickets from paid and
// refunded orders, newest first, paginated) and GET /api/tickets/:id (owner or admin) plus
// refunded-ticket visibility after an admin event cancel (@R34, @R35, @R36).
// Each context opens a temp-file SQLite DB, injects a controllable clock and builds the real app
// via createApp(cfg, { db, now }) (all module routers are mounted by createApp).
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
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { applySchema } from '../../../src/api/db/schema';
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
const SUCCESS_CARD = {
  cardNumber: '4242 4242 4242 4242',
  expiry: '12/30',
  cvv2: '123',
  cardholderName: 'سارا محمدی',
};

interface TestClock {
  now: () => number;
  set(ms: number): void;
  advance(ms: number): void;
}

interface TicketsContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

const contexts: TicketsContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}): TicketsContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-tickets-'));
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
  const app = createApp(cfg, { db, now: clock.now });
  const ctx: TicketsContext = {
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

interface TicketListBody {
  items: TicketBody[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

interface OrderBody {
  id: string;
  totalToman: number;
  status: string;
  tickets: TicketBody[];
}

interface AdminIdentity {
  sid: string;
  csrf: string;
  id: string;
}

// --- Fixtures / helpers ---

async function createAdmin(app: Express, db: Db, email = 'admin-tickets@campus.edu'): Promise<AdminIdentity> {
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

async function createEventViaAdminApi(
  app: Express,
  admin: AdminIdentity,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const body = {
    title: 'رویداد بلیت آزمایشی',
    description: 'توضیح آزمایشی',
    venue: 'سالن اصلی',
    startAt: FUTURE_START,
    endAt: FUTURE_END,
    priceToman: PRICE,
    status: 'published',
    rows: 2,
    seatsPerRow: 3,
    ...overrides,
  };
  const res = await withCsrf(request(app).post('/api/admin/events'), admin.sid, admin.csrf).send(body);
  if (res.status !== 201) throw new Error(`create event failed: ${res.status} ${res.text}`);
  return (res.body as { id: string }).id;
}

function seatIdsByLabels(db: Db, eventId: string, labels: string[]): string[] {
  return labels.map((label) => {
    const row = db.get<{ id: string }>('SELECT id FROM seats WHERE event_id = ? AND label = ?', eventId, label);
    if (row === undefined) throw new Error(`fixture: no seat ${label}`);
    return row.id;
  });
}

async function createOrderViaApi(
  app: Express,
  student: RegisteredStudent,
  eventId: string,
  seatIds: string[],
): Promise<OrderBody> {
  const holdRes = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf).send({
    eventId,
    seatIds,
  });
  if (holdRes.status !== 201) throw new Error(`create hold failed: ${holdRes.status} ${holdRes.text}`);
  const holdId = (holdRes.body as { id: string }).id;
  const checkout = await withCsrf(
    request(app).post(`/api/holds/${holdId}/checkout`),
    student.sid,
    student.csrf,
  );
  if (checkout.status !== 201) throw new Error(`checkout failed: ${checkout.status} ${checkout.text}`);
  return (checkout.body as { order: OrderBody }).order;
}

async function payOrder(app: Express, student: RegisteredStudent, order: OrderBody): Promise<void> {
  const attemptRes = await withCsrf(
    request(app).post(`/api/orders/${order.id}/payment-attempts`),
    student.sid,
    student.csrf,
  ).send(SUCCESS_CARD);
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
}

async function buyAndPay(
  app: Express,
  student: RegisteredStudent,
  eventId: string,
  seatIds: string[],
): Promise<OrderBody> {
  const order = await createOrderViaApi(app, student, eventId, seatIds);
  await payOrder(app, student, order);
  return order;
}

function listTicketsReq(app: Express, who: { sid: string; csrf: string }, query = ''): request.Test {
  return withCsrf(request(app).get(`/api/tickets${query}`), who.sid, who.csrf);
}

function getTicketReq(app: Express, who: { sid: string; csrf: string }, ticketId: string): request.Test {
  return withCsrf(request(app).get(`/api/tickets/${ticketId}`), who.sid, who.csrf);
}

// --- @R34 list ---

describe('GET /api/tickets @R34', () => {
  it('@R34 returns only the caller\'s own paid tickets, newest first, paginated, with full Ticket shape', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const alice = await registerViaApi(app);
    const bob = await registerViaApi(app);
    const admin = await createAdmin(app, db);
    const eventId = await createEventViaAdminApi(app, admin);

    const first = await buyAndPay(app, alice, eventId, seatIdsByLabels(db, eventId, ['A-1']));
    clock.advance(1_000);
    const second = await buyAndPay(app, alice, eventId, seatIdsByLabels(db, eventId, ['B-1', 'B-2']));
    clock.advance(1_000);
    await buyAndPay(app, bob, eventId, seatIdsByLabels(db, eventId, ['A-2']));
    // An unpaid pending order for alice produces no tickets.
    await createOrderViaApi(app, alice, eventId, seatIdsByLabels(db, eventId, ['A-3']));

    const res = await listTicketsReq(app, alice);
    expect(res.status).toBe(200);
    const list = res.body as TicketListBody;
    expect(Object.keys(list).sort()).toEqual(['items', 'meta']);
    expect(list.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
    expect(list.items).toHaveLength(3);

    // Newest first: the two tickets of the second order (created at +1s), then the first order's ticket.
    expect(list.items.slice(0, 2).map((ticket) => ticket.createdAt)).toEqual([
      '2030-01-01T10:00:01.000Z',
      '2030-01-01T10:00:01.000Z',
    ]);
    expect(list.items.slice(0, 2).map((ticket) => ticket.seatLabel).sort()).toEqual(['B-1', 'B-2']);
    expect(list.items[2]?.createdAt).toBe('2030-01-01T10:00:00.000Z');
    expect(list.items[2]?.seatLabel).toBe('A-1');

    const firstTicket = list.items[2] as TicketBody;
    expect(Object.keys(firstTicket).sort()).toEqual([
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
    expect(firstTicket).toMatchObject({
      orderId: first.id,
      eventId,
      eventTitle: 'رویداد بلیت آزمایشی',
      venue: 'سالن اصلی',
      startAt: FUTURE_START,
      rowLabel: 'A',
      seatNumber: 1,
      seatLabel: 'A-1',
      priceToman: PRICE,
      status: 'valid',
      refundAmount: null,
      createdAt: '2030-01-01T10:00:00.000Z',
    });
    expect(firstTicket.code).toMatch(/^[A-Z2-7]{24}$/);
    const secondTicketIds = list.items.slice(0, 2).map((ticket) => ticket.id);
    expect(new Set([firstTicket.id, ...secondTicketIds]).size).toBe(3);
    expect(list.items.some((ticket) => ticket.orderId === second.id)).toBe(true);

    // Pagination newest first.
    const page1 = (await listTicketsReq(app, alice, '?page=1&pageSize=2')).body as TicketListBody;
    expect(page1.items.map((ticket) => ticket.id)).toEqual(list.items.slice(0, 2).map((ticket) => ticket.id));
    expect(page1.meta).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    const page2 = (await listTicketsReq(app, alice, '?page=2&pageSize=2')).body as TicketListBody;
    expect(page2.items.map((ticket) => ticket.id)).toEqual([firstTicket.id]);
    expect(page2.meta).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });
    const page3 = (await listTicketsReq(app, alice, '?page=3&pageSize=2')).body as TicketListBody;
    expect(page3.items).toEqual([]);
    expect(page3.meta).toEqual({ page: 3, pageSize: 2, total: 3, totalPages: 2 });

    // Bob sees only his own ticket; Alice's tickets/codes never leak.
    const bobList = (await listTicketsReq(app, bob)).body as TicketListBody;
    expect(bobList.items).toHaveLength(1);
    expect(bobList.items[0]?.seatLabel).toBe('A-2');
    expect(bobList.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    expect(bobList.items.some((ticket) => ticket.orderId === first.id || ticket.orderId === second.id)).toBe(false);

    // Admin's own ticket list is self-scoped (empty here).
    const adminList = (await listTicketsReq(app, admin)).body as TicketListBody;
    expect(adminList.items).toEqual([]);
    expect(adminList.meta).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0 });
  });

  it('@R34 validates pagination (422), rejects unknown query keys (400) and requires auth (401)', async () => {
    const ctx = createContext();
    const { app } = ctx;
    const student = await registerViaApi(app);

    for (const [query, field, message] of [
      ['?page=0', 'page', VALIDATION_MESSAGES.page],
      ['?page=abc', 'page', VALIDATION_MESSAGES.page],
      ['?pageSize=0', 'pageSize', VALIDATION_MESSAGES.pageSize],
      ['?pageSize=51', 'pageSize', VALIDATION_MESSAGES.pageSize],
    ] as const) {
      const res = await listTicketsReq(app, student, query);
      expect(res.status).toBe(422);
      const err = res.body as ErrorBody;
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.fields).toEqual(expect.arrayContaining([{ field, message }]));
    }

    const unknown = await listTicketsReq(app, student, '?status=valid');
    expect(unknown.status).toBe(400);
    const unknownErr = unknown.body as ErrorBody;
    expect(unknownErr.error.code).toBe('VALIDATION_FAILED');
    expect(unknownErr.error.fields?.map((entry) => entry.field)).toEqual(['status']);

    const guest = await request(app).get('/api/tickets');
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
    expect((guest.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.UNAUTHENTICATED);
  });
});

// --- @R35 get one ---

describe('GET /api/tickets/:id @R35', () => {
  it('@R35 owner and admin get 200; other student gets 403 without leaking the code; guest 401', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);
    const admin = await createAdmin(app, db);
    const eventId = await createEventViaAdminApi(app, admin);
    await buyAndPay(app, owner, eventId, seatIdsByLabels(db, eventId, ['A-1']));

    const ownerList = (await listTicketsReq(app, owner)).body as TicketListBody;
    const ticket = ownerList.items[0] as TicketBody;
    expect(ticket.status).toBe('valid');

    const asOwner = await getTicketReq(app, owner, ticket.id);
    expect(asOwner.status).toBe(200);
    expect(asOwner.body).toEqual(ticket);

    const asAdmin = await getTicketReq(app, admin, ticket.id);
    expect(asAdmin.status).toBe(200);
    expect(asAdmin.body).toEqual(ticket);

    const asOther = await getTicketReq(app, other, ticket.id);
    expect(asOther.status).toBe(403);
    expect(asOther.body).toEqual({ error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN } });
    expect(JSON.stringify(asOther.body)).not.toContain(ticket.code);

    const guest = await request(app).get(`/api/tickets/${ticket.id}`);
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
    expect(JSON.stringify(guest.body)).not.toContain(ticket.code);
  });

  it('@R35 unknown id is 404 NOT_FOUND (any authenticated caller), non-UUID id is 422', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const student = await registerViaApi(app);
    const other = await registerViaApi(app);
    const admin = await createAdmin(app, db);

    const unknownId = randomUUID();
    for (const who of [student, other, admin]) {
      const missing = await getTicketReq(app, who, unknownId);
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND } });
    }

    const badId = await getTicketReq(app, student, 'not-a-uuid');
    expect(badId.status).toBe(422);
    const err = badId.body as ErrorBody;
    expect(err.error.code).toBe('VALIDATION_FAILED');
    expect(err.error.fields).toEqual(expect.arrayContaining([{ field: 'id', message: VALIDATION_MESSAGES.id }]));

    const guestBad = await request(app).get('/api/tickets/not-a-uuid');
    expect(guestBad.status).toBe(401);
    expect((guestBad.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');
  });
});

// --- @R36 refunded tickets after admin event cancel ---

describe('refunded tickets @R36', () => {
  it('@R36 after an admin cancels the event, tickets show status refunded with refundAmount', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const student = await registerViaApi(app);
    const admin = await createAdmin(app, db);
    const eventId = await createEventViaAdminApi(app, admin, { priceToman: PRICE, rows: 2, seatsPerRow: 3 });

    await buyAndPay(app, student, eventId, seatIdsByLabels(db, eventId, ['A-1', 'B-2']));
    const before = (await listTicketsReq(app, student)).body as TicketListBody;
    expect(before.items).toHaveLength(2);
    expect(before.items.every((ticket) => ticket.status === 'valid' && ticket.refundAmount === null)).toBe(true);
    const ticketIds = before.items.map((ticket) => ticket.id);

    clock.advance(5_000);
    const cancelRes = await withCsrf(
      request(app).post(`/api/admin/events/${eventId}/cancel`),
      admin.sid,
      admin.csrf,
    );
    expect(cancelRes.status).toBe(200);
    expect((cancelRes.body as { status: string }).status).toBe('cancelled');

    const after = (await listTicketsReq(app, student)).body as TicketListBody;
    expect(after.items).toHaveLength(2);
    expect(after.items.map((ticket) => ticket.id).sort()).toEqual([...ticketIds].sort());
    for (const ticket of after.items) {
      expect(ticket.status).toBe('refunded');
      expect(ticket.refundAmount).toBe(PRICE);
      expect(ticket.priceToman).toBe(PRICE);
    }

    const one = await getTicketReq(app, student, ticketIds[0] as string);
    expect(one.status).toBe(200);
    expect((one.body as TicketBody).status).toBe('refunded');
    expect((one.body as TicketBody).refundAmount).toBe(PRICE);

    // Sold seats stay sold (R40) and no ticket remains valid.
    const sold = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM seats WHERE event_id = ? AND status = 'sold'", eventId);
    expect(sold?.n).toBe(2);
    const valid = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tickets WHERE event_id = ? AND status = 'valid'", eventId);
    expect(valid?.n).toBe(0);
  });
});
