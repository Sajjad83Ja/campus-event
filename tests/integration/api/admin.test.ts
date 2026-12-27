// Integration tests for the B4 admin module: GET/POST/PATCH/cancel /api/admin/events and
// GET /api/admin/reservations (@R38–@R43), including the event cancellation transaction (design
// §5.6, @R40) and CSRF protection on state-changing routes.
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
import { checkInvariants } from '../../../src/api/db/invariants';
import { applySchema } from '../../../src/api/db/schema';
import {
  ORIGIN,
  cookieHeader,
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
const PAST_START = '2029-12-01T10:00:00.000Z';
const PAST_END = '2029-12-01T12:00:00.000Z';
const PRICE = 120_000;
const CSRF_ONLY_TOKEN = 'csrf-only-test-token-1234567890';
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

interface AdminContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

const contexts: AdminContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}): AdminContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-admin-'));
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
  const ctx: AdminContext = {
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

interface AdminEventRow {
  id: string;
  title: string;
  description: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  status: string;
  rows: number;
  seatsPerRow: number;
  totalSeats: number;
  heldSeats: number;
  soldSeats: number;
  availableSeats: number;
  simulatedRevenueToman: number;
  createdAt: string;
  updatedAt: string;
}

interface AdminEventListBody {
  items: AdminEventRow[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

interface ReservationRow {
  orderId: string;
  eventId: string;
  eventTitle: string;
  studentName: string;
  studentEmail: string;
  seatLabels: string[];
  totalToman: number;
  status: string;
  refundAmount: number | null;
  createdAt: string;
  paidAt: string | null;
}

interface ReservationListBody {
  items: ReservationRow[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

interface OrderBody {
  id: string;
  totalToman: number;
  status: string;
}

interface AdminIdentity {
  sid: string;
  csrf: string;
  id: string;
}

interface EventActor {
  sid: string;
  csrf: string;
}

// --- Auth / request helpers ---

async function createAdmin(app: Express, db: Db, email = 'admin-events@campus.edu'): Promise<AdminIdentity> {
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

function csrfOnly(req: request.Test): request.Test {
  return req
    .set('Origin', ORIGIN)
    .set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`)
    .set('X-CSRF-Token', CSRF_ONLY_TOKEN);
}

function eventBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'رویداد مدیریتی آزمایشی',
    description: 'توضیح رویداد آزمایشی',
    venue: 'سالن اصلی',
    startAt: FUTURE_START,
    endAt: FUTURE_END,
    priceToman: PRICE,
    status: 'published',
    rows: 2,
    seatsPerRow: 3,
    ...overrides,
  };
}

function postEventReq(app: Express, admin: EventActor, body: unknown): request.Test {
  return withCsrf(request(app).post('/api/admin/events'), admin.sid, admin.csrf).send(body as object);
}

async function createEventViaApi(
  app: Express,
  admin: EventActor,
  overrides: Record<string, unknown> = {},
): Promise<AdminEventRow> {
  const res = await postEventReq(app, admin, eventBody(overrides));
  if (res.status !== 201) throw new Error(`create event failed: ${res.status} ${res.text}`);
  return res.body as AdminEventRow;
}

function patchEventReq(app: Express, admin: EventActor, id: string, body: unknown): request.Test {
  return withCsrf(request(app).patch(`/api/admin/events/${id}`), admin.sid, admin.csrf).send(body as object);
}

function cancelEventReq(app: Express, admin: EventActor, id: string): request.Test {
  return withCsrf(request(app).post(`/api/admin/events/${id}/cancel`), admin.sid, admin.csrf);
}

function listAdminEventsReq(app: Express, admin: EventActor, query = ''): request.Test {
  return withCsrf(request(app).get(`/api/admin/events${query}`), admin.sid, admin.csrf);
}

function listReservationsReq(app: Express, admin: EventActor, query = ''): request.Test {
  return withCsrf(request(app).get(`/api/admin/reservations${query}`), admin.sid, admin.csrf);
}

function seatIdsByLabels(db: Db, eventId: string, labels: string[]): string[] {
  return labels.map((label) => {
    const row = db.get<{ id: string }>('SELECT id FROM seats WHERE event_id = ? AND label = ?', eventId, label);
    if (row === undefined) throw new Error(`fixture: no seat ${label}`);
    return row.id;
  });
}

async function createHold(
  app: Express,
  student: RegisteredStudent,
  eventId: string,
  seatIds: string[],
): Promise<{ id: string; status: string }> {
  const res = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf).send({ eventId, seatIds });
  if (res.status !== 201) throw new Error(`create hold failed: ${res.status} ${res.text}`);
  return res.body as { id: string; status: string };
}

async function createOrderViaApi(
  app: Express,
  student: RegisteredStudent,
  eventId: string,
  seatIds: string[],
): Promise<OrderBody> {
  const hold = await createHold(app, student, eventId, seatIds);
  const checkout = await withCsrf(
    request(app).post(`/api/holds/${hold.id}/checkout`),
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

function expectClean(db: Db): void {
  expect(checkInvariants(db)).toEqual([]);
}

// --- @R43 admin list ---

describe('GET /api/admin/events @R43', () => {
  it('@R43 lists all events including drafts with seat counts, simulated revenue and status filter', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const holder = await registerViaApi(app);
    const pending = await registerViaApi(app);
    const buyer = await registerViaApi(app);

    const published = await createEventViaApi(app, admin, {
      title: 'رویداد منتشرشده',
      rows: 2,
      seatsPerRow: 3,
      priceToman: PRICE,
    });
    clock.advance(1_000);
    const draft = await createEventViaApi(app, admin, {
      title: 'رویداد پیش‌نویس',
      status: 'draft',
      rows: 2,
      seatsPerRow: 2,
      priceToman: 50_000,
    });

    // held: one active hold (no checkout) + one pending_payment order hold; sold: one paid seat.
    await createHold(app, holder, published.id, seatIdsByLabels(db, published.id, ['A-1']));
    await createOrderViaApi(app, pending, published.id, seatIdsByLabels(db, published.id, ['A-2']));
    await buyAndPay(app, buyer, published.id, seatIdsByLabels(db, published.id, ['A-3']));

    const res = await listAdminEventsReq(app, admin);
    expect(res.status).toBe(200);
    const list = res.body as AdminEventListBody;
    expect(list.meta).toEqual({ page: 1, pageSize: 20, total: 2, totalPages: 1 });
    // Newest created first.
    expect(list.items.map((item) => item.id)).toEqual([draft.id, published.id]);

    const publishedRow = list.items[1] as AdminEventRow;
    expect(Object.keys(publishedRow).sort()).toEqual([
      'availableSeats',
      'createdAt',
      'description',
      'endAt',
      'heldSeats',
      'id',
      'priceToman',
      'rows',
      'seatsPerRow',
      'simulatedRevenueToman',
      'soldSeats',
      'startAt',
      'status',
      'title',
      'totalSeats',
      'updatedAt',
      'venue',
    ]);
    expect(publishedRow).toMatchObject({
      id: published.id,
      title: 'رویداد منتشرشده',
      description: 'توضیح رویداد آزمایشی',
      venue: 'سالن اصلی',
      startAt: FUTURE_START,
      endAt: FUTURE_END,
      priceToman: PRICE,
      status: 'published',
      rows: 2,
      seatsPerRow: 3,
      totalSeats: 6,
      heldSeats: 2,
      soldSeats: 1,
      availableSeats: 3,
      simulatedRevenueToman: PRICE,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });

    const draftRow = list.items[0] as AdminEventRow;
    expect(draftRow).toMatchObject({
      id: draft.id,
      status: 'draft',
      totalSeats: 4,
      heldSeats: 0,
      soldSeats: 0,
      availableSeats: 4,
      simulatedRevenueToman: 0,
      createdAt: '2030-01-01T10:00:01.000Z',
    });

    // Status filter.
    const drafts = (await listAdminEventsReq(app, admin, '?status=draft')).body as AdminEventListBody;
    expect(drafts.items.map((item) => item.id)).toEqual([draft.id]);
    expect(drafts.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    const publishedOnly = (await listAdminEventsReq(app, admin, '?status=published')).body as AdminEventListBody;
    expect(publishedOnly.items.map((item) => item.id)).toEqual([published.id]);
    const cancelledOnly = (await listAdminEventsReq(app, admin, '?status=cancelled')).body as AdminEventListBody;
    expect(cancelledOnly.items).toEqual([]);
    expect(cancelledOnly.meta).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0 });

    // Pagination.
    const page1 = (await listAdminEventsReq(app, admin, '?page=1&pageSize=1')).body as AdminEventListBody;
    expect(page1.items.map((item) => item.id)).toEqual([draft.id]);
    expect(page1.meta).toEqual({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
    const page2 = (await listAdminEventsReq(app, admin, '?page=2&pageSize=1')).body as AdminEventListBody;
    expect(page2.items.map((item) => item.id)).toEqual([published.id]);
    expectClean(db);
  });

  it('@R43/@R19 counts reflect lazy hold expiry (stale held seats are reported available)', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const student = await registerViaApi(app);
    const event = await createEventViaApi(app, admin, { rows: 1, seatsPerRow: 2 });
    await createHold(app, student, event.id, seatIdsByLabels(db, event.id, ['A-1']));

    const before = (await listAdminEventsReq(app, admin)).body as AdminEventListBody;
    expect(before.items[0]).toMatchObject({ heldSeats: 1, availableSeats: 1 });

    clock.advance(HOLD_TTL_MS + 1_000); // no sweep runs in tests; the admin read lazily expires
    const after = (await listAdminEventsReq(app, admin)).body as AdminEventListBody;
    expect(after.items[0]).toMatchObject({ totalSeats: 2, heldSeats: 0, soldSeats: 0, availableSeats: 2 });
    const hold = db.get<{ status: string }>('SELECT status FROM holds WHERE event_id = ?', event.id);
    expect(hold?.status).toBe('expired');
    expectClean(db);
  });

  it('validates query filters: bad status/page 422, unknown key 400, guest 401, student 403', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const student = await registerViaApi(app);

    const badStatus = await listAdminEventsReq(app, admin, '?status=deleted');
    expect(badStatus.status).toBe(422);
    expect((badStatus.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'status', message: VALIDATION_MESSAGES.status }]),
    );

    const badPage = await listAdminEventsReq(app, admin, '?page=0');
    expect(badPage.status).toBe(422);
    expect((badPage.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'page', message: VALIDATION_MESSAGES.page }]),
    );

    const unknown = await listAdminEventsReq(app, admin, '?sort=created');
    expect(unknown.status).toBe(400);
    expect((unknown.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    expect((unknown.body as ErrorBody).error.fields?.map((entry) => entry.field)).toEqual(['sort']);

    const guest = await request(app).get('/api/admin/events');
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const asStudent = await listAdminEventsReq(app, student);
    expect(asStudent.status).toBe(403);
    expect((asStudent.body as ErrorBody).error.code).toBe('FORBIDDEN');
  });
});

// --- @R38 create ---

describe('POST /api/admin/events @R38', () => {
  it('@R38 creates a draft with a past startAt and the full rows x seatsPerRow seat map', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);

    const res = await postEventReq(
      app,
      admin,
      eventBody({
        title: 'کارگاه پیش‌نویس',
        description: 'توضیح کامل',
        venue: 'تالار آزادی',
        startAt: PAST_START,
        endAt: PAST_END,
        priceToman: 75_000,
        status: 'draft',
        rows: 3,
        seatsPerRow: 5,
      }),
    );
    expect(res.status).toBe(201);
    const created = res.body as AdminEventRow;
    expect(created).toMatchObject({
      title: 'کارگاه پیش‌نویس',
      description: 'توضیح کامل',
      venue: 'تالار آزادی',
      startAt: PAST_START,
      endAt: PAST_END,
      priceToman: 75_000,
      status: 'draft',
      rows: 3,
      seatsPerRow: 5,
      totalSeats: 15,
      heldSeats: 0,
      soldSeats: 0,
      availableSeats: 15,
      simulatedRevenueToman: 0,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);

    const seats = db.all<{ id: string; row_label: string; seat_number: number; label: string; status: string }>(
      'SELECT id, row_label, seat_number, label, status FROM seats WHERE event_id = ? ORDER BY row_label, seat_number',
      created.id,
    );
    expect(seats).toHaveLength(15);
    expect(seats.every((seat) => seat.status === 'available')).toBe(true);
    expect(seats.map((seat) => seat.label)).toEqual([
      'A-1', 'A-2', 'A-3', 'A-4', 'A-5',
      'B-1', 'B-2', 'B-3', 'B-4', 'B-5',
      'C-1', 'C-2', 'C-3', 'C-4', 'C-5',
    ]);
    expect(seats.map((seat) => seat.row_label)).toEqual([
      'A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'B', 'C', 'C', 'C', 'C', 'C',
    ]);
    expect(new Set(seats.map((seat) => seat.id)).size).toBe(15);
  });

  it('@R38 creates a published future event and normalises ISO timestamps to fixed-width UTC', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);

    const res = await postEventReq(
      app,
      admin,
      eventBody({
        startAt: '2030-01-05T12:00:00Z',
        endAt: '2030-01-05T15:00:00Z',
        status: 'published',
        rows: 2,
        seatsPerRow: 2,
        priceToman: 0,
      }),
    );
    expect(res.status).toBe(201);
    const created = res.body as AdminEventRow;
    expect(created).toMatchObject({
      status: 'published',
      startAt: FUTURE_START,
      endAt: FUTURE_END,
      priceToman: 0,
      rows: 2,
      seatsPerRow: 2,
      totalSeats: 4,
      availableSeats: 4,
    });
    const stored = db.get<{ start_at: string; end_at: string }>(
      'SELECT start_at, end_at FROM events WHERE id = ?',
      created.id,
    );
    expect(stored).toEqual({ start_at: FUTURE_START, end_at: FUTURE_END });
  });

  it('@R38 labels rows beyond Z spreadsheet-style: A..Z, AA, AB, ...', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);

    const res = await postEventReq(app, admin, eventBody({ rows: 27, seatsPerRow: 1 }));
    expect(res.status).toBe(201);
    const created = res.body as AdminEventRow;
    expect(created.totalSeats).toBe(27);

    const rows = db.all<{ row_label: string; label: string }>(
      'SELECT row_label, label FROM seats WHERE event_id = ? ORDER BY seat_number, row_label',
      created.id,
    );
    const labels = db.all<{ row_label: string; label: string }>(
      'SELECT row_label, label FROM seats WHERE event_id = ? ORDER BY id',
      created.id,
    );
    expect(rows.length).toBe(27);
    const rowLabelSet = new Set(labels.map((row) => row.row_label));
    expect(rowLabelSet.has('A')).toBe(true);
    expect(rowLabelSet.has('Z')).toBe(true);
    expect(rowLabelSet.has('AA')).toBe(true);
    expect(rowLabelSet.size).toBe(27);
    const aaSeat = labels.find((row) => row.row_label === 'AA');
    expect(aaSeat?.label).toBe('AA-1');
    const zSeat = labels.find((row) => row.row_label === 'Z');
    expect(zSeat?.label).toBe('Z-1');
  });

  it('@R38 rejects invalid fields with 422 field errors and unknown keys with 400 (nothing created)', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const countEvents = (): number => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n ?? 0;
    expect(countEvents()).toBe(0);

    const cases: Array<[Record<string, unknown>, string]> = [
      [{ endAt: FUTURE_START }, 'endAt'],
      [{ endAt: '2030-01-05T11:00:00.000Z' }, 'endAt'],
      [{ rows: 21, seatsPerRow: 24 }, 'seatsPerRow'],
      [{ rows: 0 }, 'rows'],
      [{ seatsPerRow: 501 }, 'seatsPerRow'],
      [{ title: 'ab' }, 'title'],
      [{ venue: 'a' }, 'venue'],
      [{ description: 'x'.repeat(5001) }, 'description'],
      [{ priceToman: -1 }, 'priceToman'],
      [{ status: 'cancelled' }, 'status'],
      [{ startAt: '2030-01-05T12:00:00+03:30' }, 'startAt'],
    ];
    for (const [patch, field] of cases) {
      const res = await postEventReq(app, admin, eventBody(patch));
      expect(res.status, JSON.stringify(patch).slice(0, 60)).toBe(422);
      const err = res.body as ErrorBody;
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.fields?.some((entry) => entry.field === field), field).toBe(true);
    }

    // Publishing requires startAt in the future -> 422 field error on startAt.
    const pastPublished = await postEventReq(
      app,
      admin,
      eventBody({ status: 'published', startAt: PAST_START, endAt: PAST_END }),
    );
    expect(pastPublished.status).toBe(422);
    const pastErr = pastPublished.body as ErrorBody;
    expect(pastErr.error.code).toBe('VALIDATION_FAILED');
    expect(pastErr.error.fields).toEqual(
      expect.arrayContaining([{ field: 'startAt', message: VALIDATION_MESSAGES.startAt }]),
    );

    // Unknown / server-owned fields -> 400.
    for (const extra of [{ soldSeats: 0 }, { price_toman: 1 }, { role: 'admin' }]) {
      const res = await postEventReq(app, admin, eventBody(extra));
      expect(res.status).toBe(400);
      const err = res.body as ErrorBody;
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.fields?.length).toBe(1);
    }

    expect(countEvents()).toBe(0);
  });
});

// --- @R39 update ---

describe('PATCH /api/admin/events/:id @R39', () => {
  it('@R39 updates title, description, venue, price and timestamps without touching seats', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const event = await createEventViaApi(app, admin);
    const beforeSeats = db.all<{ id: string; status: string }>(
      'SELECT id, status FROM seats WHERE event_id = ? ORDER BY id',
      event.id,
    );

    clock.advance(5_000);
    const res = await patchEventReq(app, admin, event.id, {
      title: 'عنوان تازه رویداد',
      description: 'توضیح تازه',
      venue: 'سالن تازه',
      priceToman: 250_000,
    });
    expect(res.status).toBe(200);
    const updated = res.body as AdminEventRow;
    expect(updated).toMatchObject({
      id: event.id,
      title: 'عنوان تازه رویداد',
      description: 'توضیح تازه',
      venue: 'سالن تازه',
      priceToman: 250_000,
      status: 'published',
      rows: 2,
      seatsPerRow: 3,
      totalSeats: 6,
      availableSeats: 6,
      createdAt: NOW_ISO,
      updatedAt: '2030-01-01T10:00:05.000Z',
    });
    const afterSeats = db.all<{ id: string; status: string }>(
      'SELECT id, status FROM seats WHERE event_id = ? ORDER BY id',
      event.id,
    );
    expect(afterSeats).toEqual(beforeSeats);
  });

  it('@R39 addRows appends rows continuing the label sequence and never relabels existing seats', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const event = await createEventViaApi(app, admin, { rows: 2, seatsPerRow: 3 });
    const beforeSeats = db.all<{ id: string; label: string; status: string }>(
      'SELECT id, label, status FROM seats WHERE event_id = ? ORDER BY label',
      event.id,
    );

    const res = await patchEventReq(app, admin, event.id, { addRows: 2 });
    expect(res.status).toBe(200);
    const updated = res.body as AdminEventRow;
    expect(updated).toMatchObject({ rows: 4, seatsPerRow: 3, totalSeats: 12, availableSeats: 12, heldSeats: 0 });

    const afterSeats = db.all<{ id: string; label: string; status: string }>(
      'SELECT id, label, status FROM seats WHERE event_id = ? ORDER BY label',
      event.id,
    );
    expect(afterSeats).toHaveLength(12);
    for (const old of beforeSeats) {
      expect(afterSeats.find((seat) => seat.label === old.label)).toEqual(old);
    }
    const newLabels = afterSeats.filter((seat) => !beforeSeats.some((old) => old.id === seat.id)).map((seat) => seat.label);
    expect(newLabels.sort()).toEqual(['C-1', 'C-2', 'C-3', 'D-1', 'D-2', 'D-3']);

    // addRows: 0 is a valid no-op.
    const zero = await patchEventReq(app, admin, event.id, { addRows: 0 });
    expect(zero.status).toBe(200);
    expect((zero.body as AdminEventRow).rows).toBe(4);
    expect(
      db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats WHERE event_id = ?', event.id)?.n,
    ).toBe(12);
  });

  it('@R39 status draft -> published is allowed; publishing a past-start event is 422 startAt', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const futureDraft = await createEventViaApi(app, admin, { status: 'draft' });
    const pastDraft = await createEventViaApi(app, admin, {
      status: 'draft',
      startAt: PAST_START,
      endAt: PAST_END,
    });

    const publishFuture = await patchEventReq(app, admin, futureDraft.id, { status: 'published' });
    expect(publishFuture.status).toBe(200);
    expect((publishFuture.body as AdminEventRow).status).toBe('published');

    const publishPast = await patchEventReq(app, admin, pastDraft.id, { status: 'published' });
    expect(publishPast.status).toBe(422);
    expect((publishPast.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'startAt', message: VALIDATION_MESSAGES.startAt }]),
    );
    expect(
      db.get<{ status: string }>('SELECT status FROM events WHERE id = ?', pastDraft.id)?.status,
    ).toBe('draft');

    // Editing a draft whose startAt is in the past is allowed while it stays a draft.
    const editDraft = await patchEventReq(app, admin, pastDraft.id, { title: 'عنوان پیش‌نویس تازه' });
    expect(editDraft.status).toBe(200);
    expect((editDraft.body as AdminEventRow).title).toBe('عنوان پیش‌نویس تازه');
    expect((editDraft.body as AdminEventRow).status).toBe('draft');
  });

  it('@R39 rejects endAt <= startAt (merged), past startAt on a published event, and cancelled events', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const event = await createEventViaApi(app, admin);

    const endTooEarly = await patchEventReq(app, admin, event.id, { endAt: FUTURE_START });
    expect(endTooEarly.status).toBe(422);
    expect((endTooEarly.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'endAt', message: VALIDATION_MESSAGES.endAtOrder }]),
    );
    const endEarlier = await patchEventReq(app, admin, event.id, { endAt: '2030-01-05T11:00:00.000Z' });
    expect(endEarlier.status).toBe(422);

    // Published event: startAt must stay in the future.
    const startPast = await patchEventReq(app, admin, event.id, {
      startAt: PAST_START,
      endAt: PAST_END,
    });
    expect(startPast.status).toBe(422);
    expect((startPast.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'startAt', message: VALIDATION_MESSAGES.startAt }]),
    );

    // Cancelled events cannot be edited (409 EVENT_CANCELLED).
    const cancel = await cancelEventReq(app, admin, event.id);
    expect(cancel.status).toBe(200);
    const onCancelled = await patchEventReq(app, admin, event.id, { title: 'عنوان دیگر' });
    expect(onCancelled.status).toBe(409);
    expect(onCancelled.body).toEqual({
      error: { code: 'EVENT_CANCELLED', message: ERROR_MESSAGES.EVENT_CANCELLED },
    });
    expectClean(db);
  });

  it('@R39 validation: unknown id 404, non-UUID 422, empty body 422, unknown key 400', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const event = await createEventViaApi(app, admin);

    const missing = await patchEventReq(app, admin, randomUUID(), { title: 'عنوان تازه' });
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND } });

    const badId = await patchEventReq(app, admin, 'not-a-uuid', { title: 'عنوان تازه' });
    expect(badId.status).toBe(422);
    expect((badId.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'id', message: VALIDATION_MESSAGES.id }]),
    );

    const empty = await patchEventReq(app, admin, event.id, {});
    expect(empty.status).toBe(422);
    expect((empty.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const unknown = await patchEventReq(app, admin, event.id, { title: 'عنوان تازه', soldSeats: 0 });
    expect(unknown.status).toBe(400);
    expect((unknown.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    expect((unknown.body as ErrorBody).error.fields?.map((entry) => entry.field)).toEqual(['soldSeats']);

    const cancelledStatus = await patchEventReq(app, admin, event.id, { status: 'cancelled' });
    expect(cancelledStatus.status).toBe(422);
  });

  it('@R39 addRows that would exceed 500 total seats is 422 addRows and adds nothing', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const full = await createEventViaApi(app, admin, { rows: 10, seatsPerRow: 50 });
    expect(full.totalSeats).toBe(500);

    const res = await patchEventReq(app, admin, full.id, { addRows: 1 });
    expect(res.status).toBe(422);
    expect((res.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'addRows', message: VALIDATION_MESSAGES.seatCount }]),
    );
    const row = db.get<{ rows: number }>('SELECT rows FROM events WHERE id = ?', full.id);
    expect(row?.rows).toBe(10);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats WHERE event_id = ?', full.id)?.n).toBe(500);
  });

  it('@R39 price change leaves existing orders\' snapshotted totals and seat statuses untouched', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const buyer = await registerViaApi(app);
    const holder = await registerViaApi(app);
    const event = await createEventViaApi(app, admin, { rows: 1, seatsPerRow: 3, priceToman: 100_000 });

    const paidOrder = await buyAndPay(app, buyer, event.id, seatIdsByLabels(db, event.id, ['A-1']));
    const pendingOrder = await createOrderViaApi(app, holder, event.id, seatIdsByLabels(db, event.id, ['A-2']));
    expect(paidOrder.totalToman).toBe(100_000);
    expect(pendingOrder.totalToman).toBe(100_000);

    const res = await patchEventReq(app, admin, event.id, { priceToman: 250_000, title: 'قیمت تازه' });
    expect(res.status).toBe(200);
    expect((res.body as AdminEventRow).priceToman).toBe(250_000);

    // Snapshots unchanged for both orders; sold/held seats unchanged.
    const paidRow = db.get<{ total_toman: number }>('SELECT total_toman FROM orders WHERE id = ?', paidOrder.id);
    const pendingRow = db.get<{ total_toman: number }>('SELECT total_toman FROM orders WHERE id = ?', pendingOrder.id);
    expect(paidRow?.total_toman).toBe(100_000);
    expect(pendingRow?.total_toman).toBe(100_000);
    expect(
      db.get<{ status: string }>('SELECT status FROM seats WHERE event_id = ? AND label = ?', event.id, 'A-1')?.status,
    ).toBe('sold');
    expect(
      db.get<{ status: string }>('SELECT status FROM seats WHERE event_id = ? AND label = ?', event.id, 'A-2')?.status,
    ).toBe('held');

    // The buyer's order read and ticket still show the old price snapshot.
    const orderRes = await withCsrf(request(app).get(`/api/orders/${paidOrder.id}`), buyer.sid, buyer.csrf);
    expect(orderRes.status).toBe(200);
    const orderView = orderRes.body as { totalToman: number; tickets: Array<{ priceToman: number }> };
    expect(orderView.totalToman).toBe(100_000);
    expect(orderView.tickets[0]?.priceToman).toBe(100_000);
    expectClean(db);
  });
});

// --- @R40 cancel ---

describe('POST /api/admin/events/:id/cancel @R40', () => {
  it('@R40 cancels in one tx: releases holds, cancels pending orders, refunds paid orders + tickets, keeps sold seats', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const holder = await registerViaApi(app);
    const pendingStudent = await registerViaApi(app);
    const buyerOne = await registerViaApi(app);
    const buyerTwo = await registerViaApi(app);
    const event = await createEventViaApi(app, admin, { rows: 2, seatsPerRow: 4, priceToman: PRICE });

    // s1: active hold (never checked out) on A-1.
    const activeHold = await createHold(app, holder, event.id, seatIdsByLabels(db, event.id, ['A-1']));
    clock.advance(1_000);
    // s2: pending_payment order on A-2 (hold active, seats held).
    const pendingOrder = await createOrderViaApi(app, pendingStudent, event.id, seatIdsByLabels(db, event.id, ['A-2']));
    const pendingHold = db.get<{ hold_id: string }>('SELECT hold_id FROM orders WHERE id = ?', pendingOrder.id)?.hold_id ?? '';
    clock.advance(1_000);
    // s3: paid 1-seat order on A-3.
    const paidOne = await buyAndPay(app, buyerOne, event.id, seatIdsByLabels(db, event.id, ['A-3']));
    const paidOneAt = '2030-01-01T10:00:02.000Z';
    clock.advance(1_000);
    // s4: paid 2-seat order on A-4 + B-1 (total 2 x PRICE).
    const paidTwo = await buyAndPay(app, buyerTwo, event.id, seatIdsByLabels(db, event.id, ['A-4', 'B-1']));
    const paidTwoAt = '2030-01-01T10:00:03.000Z';

    const before = (await listAdminEventsReq(app, admin)).body as AdminEventListBody;
    expect(before.items[0]).toMatchObject({
      totalSeats: 8,
      heldSeats: 2,
      soldSeats: 3,
      availableSeats: 3,
      simulatedRevenueToman: 3 * PRICE,
    });

    clock.advance(5_000);
    const cancelAt = '2030-01-01T10:00:08.000Z';
    const res = await cancelEventReq(app, admin, event.id);
    expect(res.status).toBe(200);
    const cancelled = res.body as AdminEventRow;
    expect(cancelled).toMatchObject({
      id: event.id,
      status: 'cancelled',
      totalSeats: 8,
      heldSeats: 0,
      soldSeats: 3,
      availableSeats: 5,
      simulatedRevenueToman: 0,
      updatedAt: cancelAt,
    });

    // Active hold released; its seat available and hold_seats inactive.
    const holdRow = db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', activeHold.id);
    expect(holdRow?.status).toBe('released');
    expect(
      db.get<{ status: string }>('SELECT status FROM seats WHERE event_id = ? AND label = ?', event.id, 'A-1')?.status,
    ).toBe('available');
    expect(
      db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats WHERE hold_id = ? AND active = 1', activeHold.id)?.n,
    ).toBe(0);

    // Pending order cancelled; its hold released; its seat available.
    expect(db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', pendingOrder.id)?.status).toBe('cancelled');
    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', pendingHold)?.status).toBe('released');
    expect(
      db.get<{ status: string }>('SELECT status FROM seats WHERE event_id = ? AND label = ?', event.id, 'A-2')?.status,
    ).toBe('available');

    // Paid orders refunded with full refund_amount/refunded_at; paid_at preserved.
    const refundOne = db.get<{ status: string; refund_amount: number | null; refunded_at: string | null; paid_at: string | null }>(
      'SELECT status, refund_amount, refunded_at, paid_at FROM orders WHERE id = ?',
      paidOne.id,
    );
    expect(refundOne).toEqual({
      status: 'refunded',
      refund_amount: PRICE,
      refunded_at: cancelAt,
      paid_at: paidOneAt,
    });
    const refundTwo = db.get<{ status: string; refund_amount: number | null; refunded_at: string | null; paid_at: string | null }>(
      'SELECT status, refund_amount, refunded_at, paid_at FROM orders WHERE id = ?',
      paidTwo.id,
    );
    expect(refundTwo).toEqual({
      status: 'refunded',
      refund_amount: 2 * PRICE,
      refunded_at: cancelAt,
      paid_at: paidTwoAt,
    });

    // All tickets of the event are refunded; sold seats stay sold.
    expect(
      db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tickets WHERE event_id = ? AND status = 'refunded'", event.id)?.n,
    ).toBe(3);
    expect(
      db.get<{ n: number }>("SELECT COUNT(*) AS n FROM tickets WHERE event_id = ? AND status <> 'refunded'", event.id)?.n,
    ).toBe(0);
    const soldSeats = db.all<{ label: string }>(
      "SELECT label FROM seats WHERE event_id = ? AND status = 'sold' ORDER BY label",
      event.id,
    );
    expect(soldSeats.map((seat) => seat.label)).toEqual(['A-3', 'A-4', 'B-1']);

    // Buyer's tickets show refunded with their per-seat refund share.
    const ticketsRes = await withCsrf(request(app).get('/api/tickets'), buyerTwo.sid, buyerTwo.csrf);
    const tickets = ticketsRes.body as { items: Array<{ status: string; refundAmount: number | null }> };
    expect(tickets.items).toHaveLength(2);
    expect(tickets.items.every((ticket) => ticket.status === 'refunded' && ticket.refundAmount === PRICE)).toBe(true);

    // New holds on the cancelled event are rejected with 409 EVENT_CANCELLED.
    const newHold = await withCsrf(request(app).post('/api/holds'), holder.sid, holder.csrf).send({
      eventId: event.id,
      seatIds: seatIdsByLabels(db, event.id, ['A-1']),
    });
    expect(newHold.status).toBe(409);
    expect((newHold.body as ErrorBody).error.code).toBe('EVENT_CANCELLED');

    expectClean(db);
  });

  it('@R40 cancel is idempotent: a second cancel returns 200 with no double effects', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const buyer = await registerViaApi(app);
    const event = await createEventViaApi(app, admin, { rows: 1, seatsPerRow: 2, priceToman: 100_000 });
    const order = await buyAndPay(app, buyer, event.id, seatIdsByLabels(db, event.id, ['A-1']));

    clock.advance(2_000);
    const firstAt = '2030-01-01T10:00:02.000Z';
    const first = await cancelEventReq(app, admin, event.id);
    expect(first.status).toBe(200);
    expect((first.body as AdminEventRow).updatedAt).toBe(firstAt);

    clock.advance(10_000);
    const second = await cancelEventReq(app, admin, event.id);
    expect(second.status).toBe(200);
    const secondBody = second.body as AdminEventRow;
    expect(secondBody.status).toBe('cancelled');
    expect(secondBody.updatedAt).toBe(firstAt);
    expect(secondBody).toMatchObject({ heldSeats: 0, soldSeats: 1, availableSeats: 1, simulatedRevenueToman: 0 });

    const refund = db.get<{ refunded_at: string | null; refund_amount: number | null; status: string }>(
      'SELECT status, refund_amount, refunded_at FROM orders WHERE id = ?',
      order.id,
    );
    expect(refund).toEqual({ status: 'refunded', refund_amount: 100_000, refunded_at: firstAt });
    expectClean(db);
  });

  it('@R40 cancelling a draft works; unknown id 404; non-UUID 422', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const draft = await createEventViaApi(app, admin, { status: 'draft' });

    const cancelDraft = await cancelEventReq(app, admin, draft.id);
    expect(cancelDraft.status).toBe(200);
    expect(cancelDraft.body).toMatchObject({
      id: draft.id,
      status: 'cancelled',
      totalSeats: 6,
      availableSeats: 6,
      soldSeats: 0,
      heldSeats: 0,
    });

    const missing = await cancelEventReq(app, admin, randomUUID());
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND } });

    const badId = await cancelEventReq(app, admin, 'not-a-uuid');
    expect(badId.status).toBe(422);
    expect((badId.body as ErrorBody).error.fields).toEqual(
      expect.arrayContaining([{ field: 'id', message: VALIDATION_MESSAGES.id }]),
    );
  });
});

// --- @R41 reservations ---

describe('GET /api/admin/reservations @R41', () => {
  it('@R41 lists all orders newest first with PII, seat labels, status, refund and filters', async () => {
    const ctx = createContext();
    const { app, db, clock } = ctx;
    const admin = await createAdmin(app, db);
    const studentA = await registerViaApi(app, { name: 'علی رضایی', email: 'ali-res@campus.edu' });
    const studentB = await registerViaApi(app, { name: 'مریم کریمی', email: 'maryam-res@campus.edu' });
    const studentC = await registerViaApi(app, { name: 'حسین احمدی', email: 'hossein-res@campus.edu' });

    const event1 = await createEventViaApi(app, admin, {
      title: 'رویداد رزرو یک',
      rows: 1,
      seatsPerRow: 4,
      priceToman: 100_000,
    });
    clock.advance(1_000);
    const event2 = await createEventViaApi(app, admin, {
      title: 'رویداد رزرو دو',
      rows: 1,
      seatsPerRow: 2,
      priceToman: 50_000,
    });

    // A: pending_payment order at t0 (created right after creation; set clock explicitly).
    clock.set(NOW_MS);
    const orderA = await createOrderViaApi(app, studentA, event1.id, seatIdsByLabels(db, event1.id, ['A-2']));
    clock.set(NOW_MS + 1_000);
    // B: paid 2-seat order (A-3, A-1 -> seatLabels sorted A-1, A-3).
    const orderB = await buyAndPay(app, studentB, event1.id, seatIdsByLabels(db, event1.id, ['A-3', 'A-1']));
    clock.set(NOW_MS + 2_000);
    // C: paid order on event2, then event2 is cancelled -> refunded.
    const orderC = await buyAndPay(app, studentC, event2.id, seatIdsByLabels(db, event2.id, ['A-1']));
    clock.set(NOW_MS + 3_000);
    const cancelRes = await cancelEventReq(app, admin, event2.id);
    expect(cancelRes.status).toBe(200);

    const res = await listReservationsReq(app, admin);
    expect(res.status).toBe(200);
    const list = res.body as ReservationListBody;
    expect(list.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });
    expect(list.items.map((row) => row.orderId)).toEqual([orderC.id, orderB.id, orderA.id]);

    const rowA = list.items[2] as ReservationRow;
    expect(Object.keys(rowA).sort()).toEqual([
      'createdAt',
      'eventId',
      'eventTitle',
      'orderId',
      'paidAt',
      'refundAmount',
      'seatLabels',
      'status',
      'studentEmail',
      'studentName',
      'totalToman',
    ]);
    expect(rowA).toEqual({
      orderId: orderA.id,
      eventId: event1.id,
      eventTitle: 'رویداد رزرو یک',
      studentName: 'علی رضایی',
      studentEmail: 'ali-res@campus.edu',
      seatLabels: ['A-2'],
      totalToman: 100_000,
      status: 'pending_payment',
      refundAmount: null,
      createdAt: NOW_ISO,
      paidAt: null,
    });

    const rowB = list.items[1] as ReservationRow;
    expect(rowB).toMatchObject({
      orderId: orderB.id,
      eventId: event1.id,
      eventTitle: 'رویداد رزرو یک',
      studentName: 'مریم کریمی',
      studentEmail: 'maryam-res@campus.edu',
      seatLabels: ['A-1', 'A-3'],
      totalToman: 200_000,
      status: 'paid',
      refundAmount: null,
      createdAt: '2030-01-01T10:00:01.000Z',
      paidAt: '2030-01-01T10:00:01.000Z',
    });

    const rowC = list.items[0] as ReservationRow;
    expect(rowC).toMatchObject({
      orderId: orderC.id,
      eventId: event2.id,
      eventTitle: 'رویداد رزرو دو',
      studentName: 'حسین احمدی',
      studentEmail: 'hossein-res@campus.edu',
      seatLabels: ['A-1'],
      totalToman: 50_000,
      status: 'refunded',
      refundAmount: 50_000,
      createdAt: '2030-01-01T10:00:02.000Z',
      paidAt: '2030-01-01T10:00:02.000Z',
    });

    // Filters.
    const byEvent1 = (await listReservationsReq(app, admin, `?eventId=${event1.id}`)).body as ReservationListBody;
    expect(byEvent1.items.map((row) => row.orderId)).toEqual([orderB.id, orderA.id]);
    expect(byEvent1.meta).toEqual({ page: 1, pageSize: 20, total: 2, totalPages: 1 });

    const paidOnly = (await listReservationsReq(app, admin, '?status=paid')).body as ReservationListBody;
    expect(paidOnly.items.map((row) => row.orderId)).toEqual([orderB.id]);

    const refundedOnly = (await listReservationsReq(app, admin, '?status=refunded')).body as ReservationListBody;
    expect(refundedOnly.items.map((row) => row.orderId)).toEqual([orderC.id]);

    const combined = (await listReservationsReq(app, admin, `?eventId=${event1.id}&status=paid`)).body as ReservationListBody;
    expect(combined.items.map((row) => row.orderId)).toEqual([orderB.id]);

    const noMatch = (await listReservationsReq(app, admin, `?eventId=${event2.id}&status=paid`)).body as ReservationListBody;
    expect(noMatch.items).toEqual([]);
    expect(noMatch.meta).toEqual({ page: 1, pageSize: 20, total: 0, totalPages: 0 });

    // Pagination.
    const page1 = (await listReservationsReq(app, admin, '?page=1&pageSize=2')).body as ReservationListBody;
    expect(page1.items.map((row) => row.orderId)).toEqual([orderC.id, orderB.id]);
    expect(page1.meta).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 });
    const page2 = (await listReservationsReq(app, admin, '?page=2&pageSize=2')).body as ReservationListBody;
    expect(page2.items.map((row) => row.orderId)).toEqual([orderA.id]);
  });

  it('@R41 validates filters (bad eventId/status 422, unknown key 400) and is admin-only (401/403)', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const student = await registerViaApi(app);

    for (const [query, field] of [
      ['?eventId=nope', 'eventId'],
      ['?eventId=11111111-1111-1111-1111-111111111111', 'eventId'],
      ['?status=declined', 'status'],
      ['?page=0', 'page'],
      ['?pageSize=51', 'pageSize'],
    ] as const) {
      const res = await listReservationsReq(app, admin, query);
      expect(res.status, query).toBe(422);
      const err = res.body as ErrorBody;
      expect(err.error.code).toBe('VALIDATION_FAILED');
      expect(err.error.fields?.some((entry) => entry.field === field), query).toBe(true);
    }

    const unknown = await listReservationsReq(app, admin, '?sort=created');
    expect(unknown.status).toBe(400);
    expect((unknown.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const guest = await request(app).get('/api/admin/reservations');
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    const asStudent = await listReservationsReq(app, student);
    expect(asStudent.status).toBe(403);
    expect(asStudent.body).toEqual({ error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN } });
  });
});

// --- CSRF on state-changing admin routes ---

describe('CSRF protection on admin mutations', () => {
  it('bad Origin or missing/wrong token -> 403 CSRF_FAILED even with a valid session, before auth; valid pair reaches auth/role', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const student = await registerViaApi(app);
    const event = await createEventViaApi(app, admin);
    const countEvents = (): number => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n ?? 0;
    const eventsBefore = countEvents();

    type Mutation = { name: string; build: (headers: 'admin' | 'student' | 'none') => request.Test; body: object | undefined };
    const mutations: Mutation[] = [
      {
        name: 'POST /api/admin/events',
        build: () => request(app).post('/api/admin/events'),
        body: eventBody({ title: 'رویداد نامعتبر CSRF' }),
      },
      {
        name: 'PATCH /api/admin/events/:id',
        build: () => request(app).patch(`/api/admin/events/${event.id}`),
        body: { title: 'عنوان CSRF' },
      },
      {
        name: 'POST /api/admin/events/:id/cancel',
        build: () => request(app).post(`/api/admin/events/${event.id}/cancel`),
        body: undefined,
      },
    ];

    for (const mutation of mutations) {
      const send = (req: request.Test): request.Test => (mutation.body ? req.send(mutation.body) : req);

      // Valid admin session, bad Origin (with the correct token/cookie) -> 403 CSRF_FAILED.
      const badOrigin = send(
        mutation
          .build('admin')
          .set('Origin', 'http://evil.example')
          .set('Cookie', cookieHeader({ sid: admin.sid, csrf: admin.csrf }))
          .set('X-CSRF-Token', admin.csrf),
      );
      const badOriginRes = await badOrigin;
      expect(badOriginRes.status, `${mutation.name} bad origin`).toBe(403);
      expect((badOriginRes.body as ErrorBody).error.code).toBe('CSRF_FAILED');
      expect((badOriginRes.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.CSRF_FAILED);

      // Valid admin session, no CSRF header and no Origin -> 403 CSRF_FAILED.
      const noToken = await send(mutation.build('admin').set('Cookie', cookieHeader({ sid: admin.sid, csrf: admin.csrf })));
      expect(noToken.status, `${mutation.name} no token`).toBe(403);
      expect((noToken.body as ErrorBody).error.code).toBe('CSRF_FAILED');

      // Valid admin session, Origin present, wrong token -> 403 CSRF_FAILED.
      const wrongToken = await send(
        mutation
          .build('admin')
          .set('Origin', ORIGIN)
          .set('Cookie', cookieHeader({ sid: admin.sid, csrf: admin.csrf }))
          .set('X-CSRF-Token', 'wrong-token-value-1234567890'),
      );
      expect(wrongToken.status, `${mutation.name} wrong token`).toBe(403);
      expect((wrongToken.body as ErrorBody).error.code).toBe('CSRF_FAILED');

      // Bad Origin with no session at all -> CSRF is checked before auth -> 403 CSRF_FAILED.
      const badOriginGuest = await send(
        mutation.build('none').set('Origin', 'http://evil.example').set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`).set('X-CSRF-Token', CSRF_ONLY_TOKEN),
      );
      expect(badOriginGuest.status, `${mutation.name} bad origin guest`).toBe(403);
      expect((badOriginGuest.body as ErrorBody).error.code).toBe('CSRF_FAILED');

      // Valid CSRF pair, no session -> passes CSRF, fails auth -> 401 UNAUTHENTICATED.
      const guest = await send(csrfOnly(mutation.build('none')));
      expect(guest.status, `${mutation.name} guest`).toBe(401);
      expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

      // Valid CSRF pair, student session -> 403 FORBIDDEN.
      const asStudent = await send(
        mutation
          .build('student')
          .set('Origin', ORIGIN)
          .set('Cookie', cookieHeader({ sid: student.sid, csrf: student.csrf }))
          .set('X-CSRF-Token', student.csrf),
      );
      expect(asStudent.status, `${mutation.name} student`).toBe(403);
      expect((asStudent.body as ErrorBody).error.code).toBe('FORBIDDEN');
    }

    // None of the rejected requests created an event or mutated the fixture event.
    expect(countEvents()).toBe(eventsBefore);
    const unchanged = db.get<{ title: string; status: string }>('SELECT title, status FROM events WHERE id = ?', event.id);
    expect(unchanged?.status).toBe('published');
    expect(unchanged?.title).not.toBe('عنوان CSRF');
  });
});
