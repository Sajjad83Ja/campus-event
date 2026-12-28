// Integration tests for the B2 holds module: atomic claim, release, checkout, lazy expiry and
// the expiry sweep (@R15–@R23). Each context opens a temp-file SQLite DB, injects a controllable
// clock and builds the real app via createApp(cfg, { db, now }) so the /auth, /events and /holds
// mount lines, session + CSRF middleware and lazy expiry are all exercised.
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
import { createApp } from '../../../src/api/app';
import { hashPassword } from '../../../src/api/auth/passwords';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { applySchema } from '../../../src/api/db/schema';
import { expireDueHolds, purgeExpired, runSweep } from '../../../src/api/modules/expiry/sweep';
import { ERROR_MESSAGES } from '@shared/error-codes';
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
const TTL_MS = 600_000; // default HOLD_TTL_SECONDS = 600
const EXPIRES_ISO = '2030-01-01T10:10:00.000Z';
const CSRF_ONLY_TOKEN = 'csrf-only-test-token-1234567890';
const FUTURE_START = '2030-01-05T12:00:00.000Z';
const FUTURE_END = '2030-01-05T15:00:00.000Z';
const SEAT_IDS_MESSAGE = ERROR_MESSAGES.SEAT_NOT_IN_EVENT;

interface TestClock {
  now: () => number;
  set(ms: number): void;
  advance(ms: number): void;
}

interface HoldsContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

const contexts: HoldsContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}): HoldsContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-holds-'));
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
  const ctx: HoldsContext = {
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
    details?: { conflicts?: string[]; retryAfterSeconds?: number };
  };
}

interface SeatBody {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  status: string;
}

interface HoldBody {
  id: string;
  eventId: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  orderId: string | null;
  seats: SeatBody[];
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
}

interface CheckoutBody {
  order: OrderBody;
  deadlineAt: string;
}

interface EventDetailBody {
  id: string;
  priceToman: number;
  seats: SeatBody[];
}

// --- Fixtures ---

interface EventInput {
  id?: string;
  title?: string;
  startAt?: string;
  endAt?: string;
  priceToman?: number;
  status?: 'draft' | 'published' | 'cancelled';
  rows?: number;
  seatsPerRow?: number;
}

interface EventFixture {
  id: string;
  seats: Array<{ id: string; rowLabel: string; seatNumber: number; label: string }>;
}

function insertEvent(db: Db, input: EventInput = {}): EventFixture {
  const id = input.id ?? randomUUID();
  const rows = input.rows ?? 2;
  const seatsPerRow = input.seatsPerRow ?? 3;
  db.run(
    `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.title ?? 'رویداد آزمایشی',
    '',
    'سالن آزمایشی',
    input.startAt ?? FUTURE_START,
    input.endAt ?? FUTURE_END,
    input.priceToman ?? 120_000,
    input.status ?? 'published',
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

let ticketCounter = 0;

function nextTicketCode(): string {
  ticketCounter += 1;
  const base = ticketCounter.toString(32).toUpperCase().padStart(4, '0');
  return `${base}${'A'.repeat(24 - base.length)}`;
}

/** Marks a seat sold through a converted hold + paid order + ticket (valid I2/I3 fixture). */
function sellSeat(db: Db, opts: { userId: string; eventId: string; seatId: string }): void {
  const holdId = randomUUID();
  db.run(
    "INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at) VALUES (?, ?, ?, 'converted', ?, ?, ?)",
    holdId,
    opts.userId,
    opts.eventId,
    NOW_ISO,
    '2029-12-27T09:50:00.000Z',
    '2029-12-27T09:50:00.000Z',
  );
  db.run('INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?, ?, ?, 0)', holdId, opts.seatId, opts.eventId);
  const orderId = randomUUID();
  db.run(
    `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, created_at, paid_at, updated_at)
     VALUES (?, ?, ?, ?, 'paid', 120000, 1, ?, ?, ?)`,
    orderId,
    opts.userId,
    holdId,
    opts.eventId,
    '2029-12-27T09:00:00.000Z',
    '2029-12-27T09:01:00.000Z',
    '2029-12-27T09:01:00.000Z',
  );
  db.run(
    'INSERT INTO tickets (id, code, order_id, user_id, seat_id, event_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    randomUUID(),
    nextTicketCode(),
    orderId,
    opts.userId,
    opts.seatId,
    opts.eventId,
    'valid',
    '2029-12-27T09:01:00.000Z',
  );
  db.run("UPDATE seats SET status = 'sold' WHERE id = ?", opts.seatId);
}

function insertHoldFixture(
  db: Db,
  opts: {
    userId: string;
    eventId: string;
    seatIds: string[];
    status?: 'active' | 'converted' | 'released' | 'expired';
    expiresAt?: string;
    active?: 0 | 1;
    createdAt?: string;
  },
): string {
  const holdId = randomUUID();
  const status = opts.status ?? 'active';
  const active = opts.active ?? (status === 'active' ? 1 : 0);
  const createdAt = opts.createdAt ?? NOW_ISO;
  db.run(
    'INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    holdId,
    opts.userId,
    opts.eventId,
    status,
    opts.expiresAt ?? EXPIRES_ISO,
    createdAt,
    createdAt,
  );
  for (const seatId of opts.seatIds) {
    db.run(
      'INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?, ?, ?, ?)',
      holdId,
      seatId,
      opts.eventId,
      active,
    );
    if (status === 'active' && active === 1) {
      db.run("UPDATE seats SET status = 'held' WHERE id = ?", seatId);
    }
  }
  return holdId;
}

function insertOrderFixture(
  db: Db,
  opts: {
    userId: string;
    eventId: string;
    holdId: string;
    status?: string;
    totalToman?: number;
    seatCount?: number;
    createdAt?: string;
  },
): string {
  const orderId = randomUUID();
  const createdAt = opts.createdAt ?? NOW_ISO;
  db.run(
    `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    orderId,
    opts.userId,
    opts.holdId,
    opts.eventId,
    opts.status ?? 'pending_payment',
    opts.totalToman ?? 120_000,
    opts.seatCount ?? 1,
    createdAt,
    createdAt,
  );
  return orderId;
}

// --- Auth / request helpers ---

async function createAdmin(
  ctx: HoldsContext,
  email = 'admin-holds@campus.edu',
): Promise<{ sid: string; csrf: string; id: string }> {
  const id = randomUUID();
  const password = 'AdminPass1!';
  ctx.db.run(
    "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    id,
    'مدیر آزمایشی',
    email,
    hashPassword(password, 4),
    NOW_ISO,
  );
  const res = await loginViaApi(ctx.app, email, password);
  const sid = setCookieValue(res, 'sid');
  const csrf = setCookieValue(res, 'csrf');
  if (res.status !== 200 || sid === undefined || csrf === undefined) {
    throw new Error(`createAdmin login failed: ${res.status} ${res.text}`);
  }
  return { sid, csrf, id };
}

function csrfOnly(req: request.Test): request.Test {
  return req
    .set('Origin', ORIGIN)
    .set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`)
    .set('X-CSRF-Token', CSRF_ONLY_TOKEN);
}

function postHold(app: Express, who: RegisteredStudent, body: unknown): request.Test {
  return withCsrf(request(app).post('/api/holds'), who.sid, who.csrf).send(body as object);
}

function getHoldReq(app: Express, who: { sid: string; csrf: string }, id: string): request.Test {
  return withCsrf(request(app).get(`/api/holds/${id}`), who.sid, who.csrf);
}

function releaseReq(app: Express, who: { sid: string; csrf: string }, id: string): request.Test {
  return withCsrf(request(app).delete(`/api/holds/${id}`), who.sid, who.csrf);
}

function checkoutReq(app: Express, who: { sid: string; csrf: string }, id: string): request.Test {
  return withCsrf(request(app).post(`/api/holds/${id}/checkout`), who.sid, who.csrf);
}

async function createHoldViaApi(
  app: Express,
  who: RegisteredStudent,
  eventId: string,
  seatIds: string[],
): Promise<HoldBody> {
  const res = await postHold(app, who, { eventId, seatIds });
  if (res.status !== 201) throw new Error(`createHoldViaApi failed: ${res.status} ${res.text}`);
  return res.body as HoldBody;
}

function seatStatusInDb(db: Db, seatId: string): string {
  const row = db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seatId);
  return row?.status ?? 'missing';
}

// --- @R15 create hold ---

describe('POST /api/holds — atomic claim @R15', () => {
  it('@R15 creates an active hold, marks seats held, and returns the Hold shape with expiresAt = now + TTL', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const a1 = seatByLabel(event, 'A-1');
    const b2 = seatByLabel(event, 'B-2');

    const res = await postHold(app, student, { eventId: event.id, seatIds: [b2.id, a1.id] });
    expect(res.status).toBe(201);
    const body = res.body as HoldBody;

    expect(Object.keys(body).sort()).toEqual([
      'createdAt',
      'eventId',
      'expiresAt',
      'id',
      'orderId',
      'seats',
      'status',
    ]);
    expect(body.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(body.eventId).toBe(event.id);
    expect(body.status).toBe('active');
    expect(body.createdAt).toBe(NOW_ISO);
    expect(body.expiresAt).toBe(EXPIRES_ISO);
    expect(body.orderId).toBeNull();
    expect(body.seats).toEqual([
      { id: a1.id, rowLabel: 'A', seatNumber: 1, label: 'A-1', status: 'held' },
      { id: b2.id, rowLabel: 'B', seatNumber: 2, label: 'B-2', status: 'held' },
    ]);

    // Persisted state: hold + hold_seats(active=1) + seats held.
    const holdRow = db.get<{ user_id: string; status: string; expires_at: string }>(
      'SELECT user_id, status, expires_at FROM holds WHERE id = ?',
      body.id,
    );
    expect(holdRow).toEqual({ user_id: student.user.id, status: 'active', expires_at: EXPIRES_ISO });
    const hs = db.all<{ seat_id: string; active: number }>(
      'SELECT seat_id, active FROM hold_seats WHERE hold_id = ? ORDER BY seat_id',
      body.id,
    );
    expect(hs).toHaveLength(2);
    expect(hs.every((row) => row.active === 1)).toBe(true);
    expect(seatStatusInDb(db, a1.id)).toBe('held');
    expect(seatStatusInDb(db, b2.id)).toBe('held');

    // Public event detail reflects held seats and excludes them from available seats.
    const detail = await request(app).get(`/api/events/${event.id}`);
    expect(detail.status).toBe(200);
    const detailBody = detail.body as EventDetailBody;
    expect(detailBody.seats.find((seat) => seat.id === a1.id)?.status).toBe('held');
    expect(detailBody.seats.find((seat) => seat.id === b2.id)?.status).toBe('held');
    expect(detailBody.seats.find((seat) => seat.id === seatByLabel(event, 'A-2').id)?.status).toBe('available');
  });

  it('@R15 uses the configured HOLD_TTL_SECONDS and MAX_SEATS_PER_HOLD', async () => {
    const ctx = createContext({ HOLD_TTL_SECONDS: '120', MAX_SEATS_PER_HOLD: '2' });
    const student = await registerViaApi(ctx.app);
    const event = insertEvent(ctx.db, { rows: 1, seatsPerRow: 4 });

    const res = await postHold(ctx.app, student, {
      eventId: event.id,
      seatIds: [seatByLabel(event, 'A-1').id, seatByLabel(event, 'A-2').id],
    });
    expect(res.status).toBe(201);
    const body = res.body as HoldBody;
    expect(body.expiresAt).toBe('2030-01-01T10:02:00.000Z');

    const tooMany = await postHold(ctx.app, student, {
      eventId: event.id,
      seatIds: [seatByLabel(event, 'A-3').id, seatByLabel(event, 'A-4').id, seatByLabel(event, 'A-1').id],
    });
    expect(tooMany.status).toBe(422);
    expect((tooMany.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
  });

  it('@R15 accepts 1 and 6 seats and rejects 0, 7, duplicates, bad ids and unknown fields', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db, { rows: 2, seatsPerRow: 4 }); // 8 seats
    const all = event.seats.map((seat) => seat.id);

    const seven = await postHold(app, student, { eventId: event.id, seatIds: all.slice(0, 7) });
    expect(seven.status).toBe(422);
    const sevenBody = seven.body as ErrorBody;
    expect(sevenBody.error.code).toBe('VALIDATION_FAILED');
    expect(sevenBody.error.fields?.some((field) => field.field === 'seatIds')).toBe(true);

    const empty = await postHold(app, student, { eventId: event.id, seatIds: [] });
    expect(empty.status).toBe(422);
    expect((empty.body as ErrorBody).error.fields?.some((field) => field.field === 'seatIds')).toBe(true);

    const duplicate = await postHold(app, student, { eventId: event.id, seatIds: [all[0], all[0]] });
    expect(duplicate.status).toBe(422);
    expect((duplicate.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const badSeat = await postHold(app, student, { eventId: event.id, seatIds: ['not-a-uuid'] });
    expect(badSeat.status).toBe(422);
    expect((badSeat.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    const badEvent = await postHold(app, student, { eventId: 'nope', seatIds: [all[0]] });
    expect(badEvent.status).toBe(422);

    const unknownField = await postHold(app, student, {
      eventId: event.id,
      seatIds: [all[0]],
      totalToman: 1,
    });
    expect(unknownField.status).toBe(400);
    expect((unknownField.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');

    // Nothing was claimed by any rejected request.
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds')?.n).toBe(0);
    expect(seatStatusInDb(db, all[0] ?? '')).toBe('available');

    const six = await postHold(app, student, { eventId: event.id, seatIds: all.slice(0, 6) });
    expect(six.status).toBe(201);
    expect((six.body as HoldBody).seats).toHaveLength(6);

    const one = await postHold(app, student, { eventId: event.id, seatIds: all.slice(6, 7) });
    expect(one.status).toBe(201);
    expect((one.body as HoldBody).seats).toHaveLength(1);
  });

  it('@R15 requires authentication (401) and CSRF (403) on create', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const seatId = event.seats[0]?.id ?? '';
    const body = { eventId: event.id, seatIds: [seatId] };

    // No session but valid CSRF pair -> passes CSRF, fails auth.
    const unauth = await csrfOnly(request(app).post('/api/holds')).send(body);
    expect(unauth.status).toBe(401);
    expect((unauth.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    // Session but no CSRF header (and no Origin) -> 403 CSRF_FAILED.
    const noCsrf = await request(app)
      .post('/api/holds')
      .set('Cookie', cookieHeader({ sid: student.sid, csrf: student.csrf }))
      .send(body);
    expect(noCsrf.status).toBe(403);
    expect((noCsrf.body as ErrorBody).error.code).toBe('CSRF_FAILED');

    // Origin present, header wrong -> 403 CSRF_FAILED.
    const wrongToken = await request(app)
      .post('/api/holds')
      .set('Origin', ORIGIN)
      .set('Cookie', cookieHeader({ sid: student.sid, csrf: student.csrf }))
      .set('X-CSRF-Token', 'wrong-token-value-1234567890')
      .send(body);
    expect(wrongToken.status).toBe(403);
    expect((wrongToken.body as ErrorBody).error.code).toBe('CSRF_FAILED');

    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds')?.n).toBe(0);
    expect(seatStatusInDb(db, seatId)).toBe('available');
  });

  it('@R15 admin caller (permission-matrix row 8): POST /api/holds creates a 201 hold owned by the admin', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const admin = await createAdmin(ctx);
    const event = insertEvent(db);
    const seat = seatByLabel(event, 'A-1');

    const res = await withCsrf(request(app).post('/api/holds'), admin.sid, admin.csrf).send({
      eventId: event.id,
      seatIds: [seat.id],
    });
    expect(res.status).toBe(201);
    const body = res.body as HoldBody;
    expect(body.status).toBe('active');
    expect(body.seats.map((s) => s.id)).toEqual([seat.id]);
    expect(body.seats[0]?.status).toBe('held');
    expect(db.get<{ user_id: string }>('SELECT user_id FROM holds WHERE id = ?', body.id)?.user_id).toBe(admin.id);
    expect(seatStatusInDb(db, seat.id)).toBe('held');
  });
});

// --- @R15 / @R18 event and seat guards ---

describe('POST /api/holds — event and seat guards @R18', () => {
  it('@R18 rejects unknown/draft/cancelled/started events and foreign or unknown seats, holding nothing', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const published = insertEvent(db);
    const other = insertEvent(db);
    const draft = insertEvent(db, { status: 'draft' });
    const cancelled = insertEvent(db, { status: 'cancelled' });
    const started = insertEvent(db, { startAt: NOW_ISO, endAt: FUTURE_END });
    const seatId = seatByLabel(published, 'A-1').id;

    const unknownEvent = await postHold(app, student, { eventId: randomUUID(), seatIds: [seatId] });
    expect(unknownEvent.status).toBe(404);
    expect((unknownEvent.body as ErrorBody).error.code).toBe('NOT_FOUND');

    const draftRes = await postHold(app, student, {
      eventId: draft.id,
      seatIds: [seatByLabel(draft, 'A-1').id],
    });
    expect(draftRes.status).toBe(404);
    expect((draftRes.body as ErrorBody).error.code).toBe('NOT_FOUND');

    const cancelledRes = await postHold(app, student, {
      eventId: cancelled.id,
      seatIds: [seatByLabel(cancelled, 'A-1').id],
    });
    expect(cancelledRes.status).toBe(409);
    expect((cancelledRes.body as ErrorBody).error.code).toBe('EVENT_CANCELLED');
    expect((cancelledRes.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.EVENT_CANCELLED);

    const startedRes = await postHold(app, student, {
      eventId: started.id,
      seatIds: [seatByLabel(started, 'A-1').id],
    });
    expect(startedRes.status).toBe(409);
    expect((startedRes.body as ErrorBody).error.code).toBe('EVENT_STARTED');
    expect((startedRes.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.EVENT_STARTED);

    // Seat belonging to another event -> 422 SEAT_NOT_IN_EVENT with field seatIds.
    const foreign = await postHold(app, student, {
      eventId: published.id,
      seatIds: [seatId, seatByLabel(other, 'A-1').id],
    });
    expect(foreign.status).toBe(422);
    const foreignBody = foreign.body as ErrorBody;
    expect(foreignBody.error.code).toBe('SEAT_NOT_IN_EVENT');
    expect(foreignBody.error.message).toBe(SEAT_IDS_MESSAGE);
    expect(foreignBody.error.fields).toEqual([{ field: 'seatIds', message: SEAT_IDS_MESSAGE }]);

    const unknownSeat = await postHold(app, student, { eventId: published.id, seatIds: [randomUUID()] });
    expect(unknownSeat.status).toBe(422);
    expect((unknownSeat.body as ErrorBody).error.code).toBe('SEAT_NOT_IN_EVENT');

    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds')?.n).toBe(0);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM hold_seats')?.n).toBe(0);
    for (const seat of [...published.seats, ...other.seats]) {
      expect(seatStatusInDb(db, seat.id)).toBe('available');
    }
  });
});

// --- @R16 double claim ---

describe('POST /api/holds — seat conflicts @R16', () => {
  it('@R16 second claimer gets 409 SEAT_UNAVAILABLE with conflict labels; the first hold stays intact', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const first = await registerViaApi(app);
    const second = await registerViaApi(app);
    const event = insertEvent(db);
    const seatId = seatByLabel(event, 'A-2').id;

    const hold = await createHoldViaApi(app, first, event.id, [seatId]);

    const res = await postHold(app, second, { eventId: event.id, seatIds: [seatId] });
    expect(res.status).toBe(409);
    const body = res.body as ErrorBody;
    expect(body.error.code).toBe('SEAT_UNAVAILABLE');
    expect(body.error.message).toBe(ERROR_MESSAGES.SEAT_UNAVAILABLE);
    expect(body.error.details).toEqual({ conflicts: ['A-2'] });

    // First hold intact, seat still held, second user holds nothing.
    const firstHold = await getHoldReq(app, first, hold.id);
    expect(firstHold.status).toBe(200);
    expect((firstHold.body as HoldBody).status).toBe('active');
    expect(seatStatusInDb(db, seatId)).toBe('held');
    expect(
      db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds WHERE user_id = ?', second.user.id)?.n,
    ).toBe(0);
  });

  it('@R16 rejects sold seats and lists every conflicting label', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const held = seatByLabel(event, 'A-1');
    const sold = seatByLabel(event, 'B-1');
    const free = seatByLabel(event, 'B-3');
    sellSeat(db, { userId: student.user.id, eventId: event.id, seatId: sold.id });

    const res = await postHold(app, student, { eventId: event.id, seatIds: [free.id, sold.id] });
    expect(res.status).toBe(409);
    const body = res.body as ErrorBody;
    expect(body.error.code).toBe('SEAT_UNAVAILABLE');
    expect(body.error.details).toEqual({ conflicts: ['B-1'] });

    // Mix held + sold in one request -> both labels, sorted by row then number.
    const holder = await registerViaApi(app);
    await createHoldViaApi(app, holder, event.id, [held.id]);
    const mixed = await postHold(app, holder, {
      eventId: event.id,
      seatIds: [held.id, sold.id, free.id],
    });
    expect(mixed.status).toBe(409);
    expect((mixed.body as ErrorBody).error.details).toEqual({ conflicts: ['A-1', 'B-1'] });
    expect(seatStatusInDb(db, free.id)).toBe('available');
  });
});

// --- @R17 all-or-nothing ---

describe('POST /api/holds — all-or-nothing @R17', () => {
  it('@R17 partial overlap fails the whole request and leaves no seat held by the loser', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const holder = await registerViaApi(app);
    const loser = await registerViaApi(app);
    const event = insertEvent(db);
    const taken = seatByLabel(event, 'A-1');
    const free = seatByLabel(event, 'A-2');
    await createHoldViaApi(app, holder, event.id, [taken.id]);

    const res = await postHold(app, loser, { eventId: event.id, seatIds: [free.id, taken.id] });
    expect(res.status).toBe(409);
    const body = res.body as ErrorBody;
    expect(body.error.code).toBe('SEAT_UNAVAILABLE');
    expect(body.error.details).toEqual({ conflicts: ['A-1'] });

    // No partial hold: the free seat is untouched and the loser has no hold rows.
    expect(seatStatusInDb(db, free.id)).toBe('available');
    expect(
      db.get<{ n: number }>('SELECT COUNT(*) AS n FROM holds WHERE user_id = ?', loser.user.id)?.n,
    ).toBe(0);
    expect(
      db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM hold_seats hs JOIN holds h ON h.id = hs.hold_id WHERE h.user_id = ? AND hs.active = 1',
        loser.user.id,
      )?.n,
    ).toBe(0);

    // Retrying with just the free seat succeeds.
    const retry = await postHold(app, loser, { eventId: event.id, seatIds: [free.id] });
    expect(retry.status).toBe(201);
    expect(seatStatusInDb(db, free.id)).toBe('held');
  });
});

// --- @R19 expiry ---

describe('hold expiry @R19', () => {
  it('@R19 expired hold frees seats lazily, expires its pending order, and allows a new claim', async () => {
    const ctx = createContext();
    const { db, app, clock } = ctx;
    const first = await registerViaApi(app);
    const second = await registerViaApi(app);
    const event = insertEvent(db);
    const seat = seatByLabel(event, 'A-1');

    const hold = await createHoldViaApi(app, first, event.id, [seat.id]);
    const checkout = await checkoutReq(app, first, hold.id);
    expect(checkout.status).toBe(201);
    const orderId = (checkout.body as CheckoutBody).order.id;

    // One millisecond before expiry the hold is still active.
    clock.advance(TTL_MS - 1);
    const stillActive = await getHoldReq(app, first, hold.id);
    expect(stillActive.status).toBe(200);
    expect((stillActive.body as HoldBody).status).toBe('active');

    // At expires_at the hold is expired on the very next read (lazy expiry, no sweep).
    clock.advance(1);
    const expired = await getHoldReq(app, first, hold.id);
    expect(expired.status).toBe(200);
    const expiredBody = expired.body as HoldBody;
    expect(expiredBody.status).toBe('expired');
    expect(expiredBody.seats[0]?.status).toBe('available');
    expect(expiredBody.orderId).toBe(orderId);

    expect(seatStatusInDb(db, seat.id)).toBe('available');
    const orderRow = db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', orderId);
    expect(orderRow?.status).toBe('expired');
    const hs = db.get<{ active: number }>('SELECT active FROM hold_seats WHERE hold_id = ?', hold.id);
    expect(hs?.active).toBe(0);

    // Event detail/list report the seat available again.
    const detail = await request(app).get(`/api/events/${event.id}`);
    expect(detail.status).toBe(200);
    expect((detail.body as EventDetailBody).seats.find((s) => s.id === seat.id)?.status).toBe('available');
    const list = await request(app).get('/api/events');
    expect(list.status).toBe(200);
    const listItem = (list.body as { items: Array<{ id: string; availableSeats: number }> }).items.find(
      (item) => item.id === event.id,
    );
    expect(listItem?.availableSeats).toBe(6);

    // Another user can claim the seat; the old hold's checkout is 409 HOLD_EXPIRED.
    const reClaim = await postHold(app, second, { eventId: event.id, seatIds: [seat.id] });
    expect(reClaim.status).toBe(201);
    const oldCheckout = await checkoutReq(app, first, hold.id);
    expect(oldCheckout.status).toBe(409);
    expect((oldCheckout.body as ErrorBody).error.code).toBe('HOLD_EXPIRED');
    expect((oldCheckout.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.HOLD_EXPIRED);
  });
});

// --- @R20 release ---

describe('DELETE /api/holds/{id} — release @R20', () => {
  it('@R20 releases an active hold, frees seats immediately, and is idempotent', async () => {
    const ctx = createContext();
    const { db, app, clock } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const seat = seatByLabel(event, 'B-1');
    const hold = await createHoldViaApi(app, student, event.id, [seat.id]);

    const first = await releaseReq(app, student, hold.id);
    expect(first.status).toBe(200);
    const body = first.body as HoldBody;
    expect(body.status).toBe('released');
    expect(body.seats[0]?.status).toBe('available');
    expect(seatStatusInDb(db, seat.id)).toBe('available');
    expect(
      db.get<{ active: number }>('SELECT active FROM hold_seats WHERE hold_id = ?', hold.id)?.active,
    ).toBe(0);

    // Release twice -> 200 with the same terminal status, nothing changes.
    const second = await releaseReq(app, student, hold.id);
    expect(second.status).toBe(200);
    expect((second.body as HoldBody).status).toBe('released');

    // A released hold can no longer be checked out.
    const checkout = await checkoutReq(app, student, hold.id);
    expect(checkout.status).toBe(409);
    expect((checkout.body as ErrorBody).error.code).toBe('HOLD_EXPIRED');

    // Releasing an expired hold returns 200 with `expired` (lazy expiry first).
    const secondHold = await createHoldViaApi(app, student, event.id, [seatByLabel(event, 'B-2').id]);
    clock.advance(TTL_MS);
    const expiredRelease = await releaseReq(app, student, secondHold.id);
    expect(expiredRelease.status).toBe(200);
    expect((expiredRelease.body as HoldBody).status).toBe('expired');

    // Releasing a converted (already paid) hold returns 200 with `converted`, seats untouched.
    const thirdSeat = seatByLabel(event, 'B-3');
    const convertedHold = await createHoldViaApi(app, student, event.id, [thirdSeat.id]);
    db.run("UPDATE holds SET status = 'converted' WHERE id = ?", convertedHold.id);
    db.run("UPDATE hold_seats SET active = 0 WHERE hold_id = ?", convertedHold.id);
    db.run("UPDATE seats SET status = 'sold' WHERE id = ?", thirdSeat.id);
    const convertedRelease = await releaseReq(app, student, convertedHold.id);
    expect(convertedRelease.status).toBe(200);
    expect((convertedRelease.body as HoldBody).status).toBe('converted');
    expect(seatStatusInDb(db, thirdSeat.id)).toBe('sold');
  });

  it('@R20 unknown id -> 404 HOLD_NOT_FOUND, guest -> 401, missing CSRF -> 403, other student -> 403, admin -> 200', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);
    const admin = await createAdmin(ctx);
    const event = insertEvent(db);
    const seat = seatByLabel(event, 'A-1');
    const hold = await createHoldViaApi(app, owner, event.id, [seat.id]);

    // Unknown hold id.
    const unknown = await releaseReq(app, owner, randomUUID());
    expect(unknown.status).toBe(404);
    expect((unknown.body as ErrorBody).error.code).toBe('HOLD_NOT_FOUND');
    expect((unknown.body as ErrorBody).error.message).toBe(ERROR_MESSAGES.HOLD_NOT_FOUND);

    // Guest (valid CSRF pair, no session) -> 401.
    const guest = await csrfOnly(request(app).delete(`/api/holds/${hold.id}`));
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    // Missing CSRF token -> 403 CSRF_FAILED.
    const noCsrf = await request(app)
      .delete(`/api/holds/${hold.id}`)
      .set('Cookie', cookieHeader({ sid: owner.sid, csrf: owner.csrf }));
    expect(noCsrf.status).toBe(403);
    expect((noCsrf.body as ErrorBody).error.code).toBe('CSRF_FAILED');

    // Another student -> 403 FORBIDDEN and the hold/seat are unchanged.
    const idor = await releaseReq(app, other, hold.id);
    expect(idor.status).toBe(403);
    expect((idor.body as ErrorBody).error.code).toBe('FORBIDDEN');
    expect((await getHoldReq(app, owner, hold.id)).body as HoldBody).toMatchObject({ status: 'active' });
    expect(seatStatusInDb(db, seat.id)).toBe('held');

    // Admin may release a student's hold.
    const byAdmin = await releaseReq(app, admin, hold.id);
    expect(byAdmin.status).toBe(200);
    expect((byAdmin.body as HoldBody).status).toBe('released');
    expect(seatStatusInDb(db, seat.id)).toBe('available');
  });
});

// --- @R21 IDOR ---

describe('hold ownership (IDOR) @R21', () => {
  it('@R21 other student gets 403 on GET/DELETE/checkout; guest 401; unknown 404; admin allowed', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);
    const admin = await createAdmin(ctx);
    const event = insertEvent(db);
    const seat = seatByLabel(event, 'A-1');
    const hold = await createHoldViaApi(app, owner, event.id, [seat.id]);

    // Other student: 403 on every operation, nothing changes.
    const otherGet = await getHoldReq(app, other, hold.id);
    expect(otherGet.status).toBe(403);
    expect((otherGet.body as ErrorBody).error.code).toBe('FORBIDDEN');
    const otherDelete = await releaseReq(app, other, hold.id);
    expect(otherDelete.status).toBe(403);
    const otherCheckout = await checkoutReq(app, other, hold.id);
    expect(otherCheckout.status).toBe(403);
    expect((await getHoldReq(app, owner, hold.id)).body as HoldBody).toMatchObject({ status: 'active' });
    expect(seatStatusInDb(db, seat.id)).toBe('held');
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM orders')?.n).toBe(0);

    // Guest: 401 on all three (DELETE/checkout carry a valid CSRF pair so auth is reached).
    const guestGet = await request(app).get(`/api/holds/${hold.id}`);
    expect(guestGet.status).toBe(401);
    const guestDelete = await csrfOnly(request(app).delete(`/api/holds/${hold.id}`));
    expect(guestDelete.status).toBe(401);
    const guestCheckout = await csrfOnly(request(app).post(`/api/holds/${hold.id}/checkout`));
    expect(guestCheckout.status).toBe(401);

    // Unknown hold id: 404 HOLD_NOT_FOUND for authenticated callers (even non-owners).
    const missing = randomUUID();
    const unknownGet = await getHoldReq(app, other, missing);
    expect(unknownGet.status).toBe(404);
    expect((unknownGet.body as ErrorBody).error.code).toBe('HOLD_NOT_FOUND');
    expect((await releaseReq(app, other, missing)).status).toBe(404);
    expect((await checkoutReq(app, other, missing)).status).toBe(404);

    // Admin: GET 200, checkout 201 (order belongs to the hold owner), DELETE 200.
    const adminGet = await getHoldReq(app, admin, hold.id);
    expect(adminGet.status).toBe(200);
    expect((adminGet.body as HoldBody).id).toBe(hold.id);
    const adminCheckout = await checkoutReq(app, admin, hold.id);
    expect(adminCheckout.status).toBe(201);
    const order = (adminCheckout.body as CheckoutBody).order;
    expect(order.holdId).toBe(hold.id);
    const orderRow = db.get<{ user_id: string }>('SELECT user_id FROM orders WHERE id = ?', order.id);
    expect(orderRow?.user_id).toBe(owner.user.id);
    const adminDelete = await releaseReq(app, admin, hold.id);
    expect(adminDelete.status).toBe(200);
    expect((adminDelete.body as HoldBody).status).toBe('released');
  });

  it('@R21 GET /api/holds/{id} returns 200 with seats and orderId for the owner and rejects malformed ids', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const hold = await createHoldViaApi(app, student, event.id, [seatByLabel(event, 'A-3').id]);

    const res = await getHoldReq(app, student, hold.id);
    expect(res.status).toBe(200);
    const body = res.body as HoldBody;
    expect(body).toEqual(hold);

    const badId = await getHoldReq(app, student, 'not-a-uuid');
    expect(badId.status).toBe(422);
    expect((badId.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
  });
});

// --- @R22 HOLD_LIMIT ---

describe('HOLD_LIMIT @R22', () => {
  it('@R22 4th active hold returns 429 HOLD_LIMIT with Retry-After and retryAfterSeconds; allowed once one expires', async () => {
    const ctx = createContext();
    const { db, app, clock } = ctx;
    const student = await registerViaApi(app);
    const eventA = insertEvent(db, { rows: 1, seatsPerRow: 4 });
    const eventB = insertEvent(db, { rows: 1, seatsPerRow: 2 });

    // Holds spread across two events still count toward the per-user limit (3).
    const h1 = await createHoldViaApi(app, student, eventA.id, [seatByLabel(eventA, 'A-1').id]);
    clock.advance(100_000);
    await createHoldViaApi(app, student, eventA.id, [seatByLabel(eventA, 'A-2').id]);
    clock.advance(100_000);
    await createHoldViaApi(app, student, eventB.id, [seatByLabel(eventB, 'A-1').id]);
    clock.advance(100_000); // now = NOW + 300s; h1 expires at NOW + 600s

    const fourthSeat = seatByLabel(eventA, 'A-3');
    const limited = await postHold(app, student, { eventId: eventA.id, seatIds: [fourthSeat.id] });
    expect(limited.status).toBe(429);
    const body = limited.body as ErrorBody;
    expect(body.error.code).toBe('HOLD_LIMIT');
    expect(body.error.message).toBe(ERROR_MESSAGES.HOLD_LIMIT);
    expect(body.error.details).toEqual({ retryAfterSeconds: 300 });
    expect(limited.headers['retry-after']).toBe('300');
    expect(seatStatusInDb(db, fourthSeat.id)).toBe('available');
    expect(h1.expiresAt).toBe(EXPIRES_ISO);

    // At exactly the earliest hold's expires_at, lazy expiry frees the quota -> allowed again.
    clock.advance(300_000);
    const allowed = await postHold(app, student, { eventId: eventA.id, seatIds: [fourthSeat.id] });
    expect(allowed.status).toBe(201);
    expect(seatStatusInDb(db, fourthSeat.id)).toBe('held');
    const expiredHold = await getHoldReq(app, student, h1.id);
    expect((expiredHold.body as HoldBody).status).toBe('expired');
  });
});

// --- @R23 checkout ---

describe('POST /api/holds/{id}/checkout @R23', () => {
  it('@R23 creates a pending_payment order snapshotting price x seat count; repeat checkout returns 200 same order', async () => {
    const ctx = createContext();
    const { db, app, clock } = ctx;
    const student = await registerViaApi(app);
    const other = await registerViaApi(app);
    const event = insertEvent(db, { priceToman: 120_000, rows: 2, seatsPerRow: 3 });
    const seatA = seatByLabel(event, 'A-1');
    const seatB = seatByLabel(event, 'B-3');
    const hold = await createHoldViaApi(app, student, event.id, [seatA.id, seatB.id]);

    const res = await checkoutReq(app, student, hold.id);
    expect(res.status).toBe(201);
    const body = res.body as CheckoutBody;
    expect(Object.keys(body).sort()).toEqual(['deadlineAt', 'order']);
    expect(body.deadlineAt).toBe(EXPIRES_ISO);

    const order = body.order;
    expect(Object.keys(order).sort()).toEqual([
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
      'totalToman',
      'updatedAt',
    ]);
    expect(order.eventId).toBe(event.id);
    expect(order.eventTitle).toBe('رویداد آزمایشی');
    expect(order.holdId).toBe(hold.id);
    expect(order.status).toBe('pending_payment');
    expect(order.totalToman).toBe(240_000); // 120,000 x 2 seats, snapshotted server-side
    expect(order.seatCount).toBe(2);
    expect(order.failureReason).toBeNull();
    expect(order.refundAmount).toBeNull();
    expect(order.refundedAt).toBeNull();
    expect(order.paidAt).toBeNull();
    expect(order.createdAt).toBe(NOW_ISO);
    expect(order.updatedAt).toBe(NOW_ISO);
    expect(order.seats.map((seat) => seat.label)).toEqual(['A-1', 'B-3']);
    expect(order.seats.every((seat) => seat.status === 'held')).toBe(true);

    // Hold stays active and seats stay held (nothing sold at checkout).
    const holdAfter = await getHoldReq(app, student, hold.id);
    expect(holdAfter.status).toBe(200);
    expect((holdAfter.body as HoldBody).status).toBe('active');
    expect((holdAfter.body as HoldBody).orderId).toBe(order.id);
    expect(seatStatusInDb(db, seatA.id)).toBe('held');
    expect(seatStatusInDb(db, seatB.id)).toBe('held');
    const orderRow = db.get<{ status: string; total_toman: number; seat_count: number; user_id: string }>(
      'SELECT status, total_toman, seat_count, user_id FROM orders WHERE id = ?',
      order.id,
    );
    expect(orderRow).toEqual({
      status: 'pending_payment',
      total_toman: 240_000,
      seat_count: 2,
      user_id: student.user.id,
    });

    // Repeat checkout -> 200 with the same order, no duplicate row.
    clock.advance(30_000);
    const repeat = await checkoutReq(app, student, hold.id);
    expect(repeat.status).toBe(200);
    expect((repeat.body as CheckoutBody).order.id).toBe(order.id);
    expect((repeat.body as CheckoutBody).deadlineAt).toBe(EXPIRES_ISO);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM orders WHERE hold_id = ?', hold.id)?.n).toBe(1);

    // Price change on the event does not alter the snapshotted order; new holds use the new price.
    db.run('UPDATE events SET price_toman = 500000 WHERE id = ?', event.id);
    const repeatAfterPrice = await checkoutReq(app, student, hold.id);
    expect(repeatAfterPrice.status).toBe(200);
    expect((repeatAfterPrice.body as CheckoutBody).order.totalToman).toBe(240_000);

    const otherSeat = seatByLabel(event, 'A-2');
    const otherHold = await createHoldViaApi(app, other, event.id, [otherSeat.id]);
    const otherCheckout = await checkoutReq(app, other, otherHold.id);
    expect(otherCheckout.status).toBe(201);
    expect((otherCheckout.body as CheckoutBody).order.totalToman).toBe(500_000);
  });

  it('@R23 checkout on a released or expired hold is 409 HOLD_EXPIRED; a converted hold returns its order 200', async () => {
    const ctx = createContext();
    const { db, app, clock } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);

    // Released hold -> 409 HOLD_EXPIRED.
    const releasedHold = await createHoldViaApi(app, student, event.id, [seatByLabel(event, 'A-1').id]);
    expect((await releaseReq(app, student, releasedHold.id)).status).toBe(200);
    const releasedCheckout = await checkoutReq(app, student, releasedHold.id);
    expect(releasedCheckout.status).toBe(409);
    expect((releasedCheckout.body as ErrorBody).error.code).toBe('HOLD_EXPIRED');

    // Expired hold (with an order created earlier) -> 409 HOLD_EXPIRED and order expired.
    const expiringHold = await createHoldViaApi(app, student, event.id, [seatByLabel(event, 'A-2').id]);
    const firstCheckout = await checkoutReq(app, student, expiringHold.id);
    expect(firstCheckout.status).toBe(201);
    const orderId = (firstCheckout.body as CheckoutBody).order.id;
    clock.advance(TTL_MS);
    const expiredCheckout = await checkoutReq(app, student, expiringHold.id);
    expect(expiredCheckout.status).toBe(409);
    expect((expiredCheckout.body as ErrorBody).error.code).toBe('HOLD_EXPIRED');
    expect(db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', orderId)?.status).toBe('expired');

    // Converted hold (payment succeeded) -> 200 with the existing paid order.
    const convertedHold = await createHoldViaApi(app, student, event.id, [seatByLabel(event, 'A-3').id]);
    const convertedCheckout = await checkoutReq(app, student, convertedHold.id);
    expect(convertedCheckout.status).toBe(201);
    const convertedOrderId = (convertedCheckout.body as CheckoutBody).order.id;
    db.run("UPDATE holds SET status = 'converted' WHERE id = ?", convertedHold.id);
    db.run("UPDATE hold_seats SET active = 0 WHERE hold_id = ?", convertedHold.id);
    db.run("UPDATE seats SET status = 'sold' WHERE id = ?", seatByLabel(event, 'A-3').id);
    db.run("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ?", NOW_ISO, convertedOrderId);

    const again = await checkoutReq(app, student, convertedHold.id);
    expect(again.status).toBe(200);
    expect((again.body as CheckoutBody).order.id).toBe(convertedOrderId);
    expect((again.body as CheckoutBody).order.status).toBe('paid');
  });

  it('@R23 checkout requires authentication (401) and CSRF (403)', async () => {
    const ctx = createContext();
    const { db, app } = ctx;
    const student = await registerViaApi(app);
    const event = insertEvent(db);
    const hold = await createHoldViaApi(app, student, event.id, [seatByLabel(event, 'A-1').id]);

    const guest = await csrfOnly(request(app).post(`/api/holds/${hold.id}/checkout`));
    expect(guest.status).toBe(401);

    const noCsrf = await request(app)
      .post(`/api/holds/${hold.id}/checkout`)
      .set('Cookie', cookieHeader({ sid: student.sid, csrf: student.csrf }));
    expect(noCsrf.status).toBe(403);
    expect((noCsrf.body as ErrorBody).error.code).toBe('CSRF_FAILED');
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM orders')?.n).toBe(0);
  });
});

// --- expiry sweep + retention purge ---

describe('expiry sweep @R19', () => {
  it('@R19 expireDueHolds expires due holds, frees seats, expires pending orders, and is idempotent', () => {
    const ctx = createContext();
    const { db } = ctx;
    const event = insertEvent(db, { rows: 1, seatsPerRow: 4 });
    const userId = randomUUID();
    db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
      userId,
      'کاربر آزمایشی',
      'sweep@campus.test',
      hashPassword('Passw0rd!', 4),
      NOW_ISO,
    );
    const dueSeat = seatByLabel(event, 'A-1').id;
    const freshSeat = seatByLabel(event, 'A-2').id;
    const dueHold = insertHoldFixture(db, {
      userId,
      eventId: event.id,
      seatIds: [dueSeat],
      expiresAt: '2030-01-01T09:59:59.000Z',
    });
    const freshHold = insertHoldFixture(db, {
      userId,
      eventId: event.id,
      seatIds: [freshSeat],
      expiresAt: EXPIRES_ISO,
    });
    const dueOrder = insertOrderFixture(db, { userId, eventId: event.id, holdId: dueHold });
    const freshOrder = insertOrderFixture(db, { userId, eventId: event.id, holdId: freshHold });

    const expired = expireDueHolds(db, NOW_MS);
    expect(expired).toBe(1);
    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', dueHold)?.status).toBe('expired');
    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', freshHold)?.status).toBe('active');
    expect(seatStatusInDb(db, dueSeat)).toBe('available');
    expect(seatStatusInDb(db, freshSeat)).toBe('held');
    expect(db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', dueOrder)?.status).toBe('expired');
    expect(db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', freshOrder)?.status).toBe(
      'pending_payment',
    );
    expect(db.get<{ active: number }>('SELECT active FROM hold_seats WHERE hold_id = ?', dueHold)?.active).toBe(0);
    expect(db.get<{ active: number }>('SELECT active FROM hold_seats WHERE hold_id = ?', freshHold)?.active).toBe(1);

    // Idempotent: nothing is due on a second run.
    expect(expireDueHolds(db, NOW_MS)).toBe(0);
    expect(expireDueHolds(db, NOW_MS - 1)).toBe(0);
  });

  it('@R19 purgeExpired deletes old idempotency keys (>24 h) and login attempts (>15 min), keeping fresh rows', () => {
    const ctx = createContext();
    const { db, cfg } = ctx;
    const event = insertEvent(db, { rows: 1, seatsPerRow: 1 });
    const userId = randomUUID();
    db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
      userId,
      'کاربر آزمایشی',
      'purge@campus.test',
      hashPassword('Passw0rd!', 4),
      NOW_ISO,
    );
    const holdId = insertHoldFixture(db, {
      userId,
      eventId: event.id,
      seatIds: [seatByLabel(event, 'A-1').id],
      expiresAt: EXPIRES_ISO,
    });
    const orderId = insertOrderFixture(db, { userId, eventId: event.id, holdId });

    // idempotency_keys: one 25 h old (purge), one 23 h old (keep), one fresh (keep).
    const insertKey = (key: string, createdAt: string): void => {
      db.run(
        `INSERT INTO idempotency_keys (key, order_id, request_hash, response_status, response_body, created_at)
         VALUES (?, ?, ?, 200, '{}', ?)`,
        key,
        orderId,
        'hash',
        createdAt,
      );
    };
    insertKey(randomUUID(), '2029-12-31T09:00:00.000Z'); // NOW - 25 h
    insertKey(randomUUID(), '2029-12-31T11:00:00.000Z'); // NOW - 23 h
    insertKey(randomUUID(), '2030-01-01T09:59:00.000Z'); // NOW - 1 min

    // login_attempts: one 16 min old (purge), one 14 min old (keep), one fresh (keep).
    const insertAttempt = (createdAt: string): void => {
      db.run(
        "INSERT INTO login_attempts (kind, email, ip, created_at) VALUES ('login_fail', 'a@b.test', '127.0.0.1', ?)",
        createdAt,
      );
    };
    insertAttempt('2030-01-01T09:44:00.000Z'); // NOW - 16 min
    insertAttempt('2030-01-01T09:46:00.000Z'); // NOW - 14 min
    insertAttempt('2030-01-01T09:59:30.000Z'); // NOW - 30 s

    const counts = purgeExpired(db, cfg, NOW_MS);
    expect(counts).toEqual({ idempotencyKeys: 1, loginAttempts: 1 });
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM idempotency_keys')?.n).toBe(2);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM login_attempts')?.n).toBe(2);

    // Idempotent second run deletes nothing.
    expect(purgeExpired(db, cfg, NOW_MS)).toEqual({ idempotencyKeys: 0, loginAttempts: 0 });
  });

  it('@R19 runSweep runs expiry + purge together and is safe on an empty database', () => {
    const emptyCtx = createContext();
    expect(runSweep(emptyCtx.db, emptyCtx.cfg, NOW_MS)).toEqual({
      timedOutOrders: 0,
      expiredHolds: 0,
      idempotencyKeys: 0,
      loginAttempts: 0,
    });

    const ctx = createContext();
    const { db, cfg } = ctx;
    const event = insertEvent(db, { rows: 1, seatsPerRow: 2 });
    const userId = randomUUID();
    db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
      userId,
      'کاربر آزمایشی',
      'sweep-all@campus.test',
      hashPassword('Passw0rd!', 4),
      NOW_ISO,
    );
    const dueSeat = seatByLabel(event, 'A-1').id;
    const dueHold = insertHoldFixture(db, {
      userId,
      eventId: event.id,
      seatIds: [dueSeat],
      expiresAt: '2030-01-01T09:59:00.000Z',
    });
    const orderId = insertOrderFixture(db, { userId, eventId: event.id, holdId: dueHold });
    db.run(
      `INSERT INTO idempotency_keys (key, order_id, request_hash, response_status, response_body, created_at)
       VALUES (?, ?, 'h', 200, '{}', ?)`,
      randomUUID(),
      orderId,
      '2029-12-30T00:00:00.000Z',
    );
    db.run(
      "INSERT INTO login_attempts (kind, email, ip, created_at) VALUES ('login_ip', NULL, '127.0.0.1', ?)",
      '2029-12-30T00:00:00.000Z',
    );

    expect(runSweep(db, cfg, NOW_MS)).toEqual({
      timedOutOrders: 0,
      expiredHolds: 1,
      idempotencyKeys: 1,
      loginAttempts: 1,
    });
    expect(seatStatusInDb(db, dueSeat)).toBe('available');
    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', dueHold)?.status).toBe('expired');
    expect(db.get<{ status: string }>('SELECT status FROM orders WHERE id = ?', orderId)?.status).toBe('expired');
  });
});
