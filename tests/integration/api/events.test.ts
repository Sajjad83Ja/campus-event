// Integration tests for the B1 events module: GET /api/events, GET /api/events/{id},
// seat statuses and lazy hold expiry (@R10–@R14, @R19).
// Each context opens a temp-file SQLite DB, injects a controllable clock and builds the real
// app via createApp(cfg, { db, now }) so the /auth + /events mount lines and lazy expiry are exercised.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { closeAppDb, createApp, getAppDb } from '../../../src/api/app';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, tx, type Db } from '../../../src/api/db/connection';
import { applySchema, hasSchema } from '../../../src/api/db/schema';
import { expireDueHoldsInTx } from '../../../src/api/modules/expiry/lazy';
import { ERROR_MESSAGES } from '@shared/error-codes';

const ORIGIN = 'http://localhost:5173';
const NOW_MS = Date.UTC(2026, 11, 27, 10, 0, 0); // 2026-12-27T10:00:00.000Z
const NOW_ISO = '2026-12-27T10:00:00.000Z';
const PERSIAN_RE = /[\u0600-\u06FF]/;
const DATE_FILTER_MESSAGE = 'تاریخ فیلتر نامعتبر است.';

interface TestClock {
  now: () => number;
  set(ms: number): void;
  advance(ms: number): void;
}

interface EventsContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

const contexts: EventsContext[] = [];

function createContext(env: NodeJS.ProcessEnv = {}): EventsContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-events-'));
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
  const ctx: EventsContext = {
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
    details?: unknown;
  };
}

interface SummaryBody {
  id: string;
  title: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  totalSeats: number;
  availableSeats: number;
}

interface SeatBody {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  status: string;
}

interface DetailBody {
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
  seats: SeatBody[];
}

interface ListBody {
  items: SummaryBody[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

// --- Fixtures ---

/** Valid UUID v4 with a deterministic numeric suffix. */
function fixedId(n: number): string {
  return `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`;
}

interface EventInput {
  id?: string;
  title?: string;
  description?: string;
  venue?: string;
  startAt?: string;
  endAt?: string;
  priceToman?: number;
  status?: 'draft' | 'published' | 'cancelled';
  rows?: number;
  seatsPerRow?: number;
}

interface SeatFixture {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
}

function insertEvent(db: Db, input: EventInput = {}): { id: string; seats: SeatFixture[] } {
  const id = input.id ?? randomUUID();
  const rows = input.rows ?? 1;
  const seatsPerRow = input.seatsPerRow ?? 2;
  db.run(
    `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.title ?? 'رویداد آزمایشی',
    input.description ?? '',
    input.venue ?? 'سالن آزمایشی',
    input.startAt ?? '2027-01-10T12:00:00.000Z',
    input.endAt ?? '2027-01-10T15:00:00.000Z',
    input.priceToman ?? 120000,
    input.status ?? 'published',
    rows,
    seatsPerRow,
    '2026-12-01T00:00:00.000Z',
    '2026-12-01T00:00:00.000Z',
  );
  const seats: SeatFixture[] = [];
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

function insertUser(db: Db, email = 'student@campus.test'): string {
  const id = randomUUID();
  db.run(
    "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
    id,
    'دانشجوی آزمایشی',
    email,
    '$2b$12$fixturefixturefixturefixturefixturefixturefixturefixturefi',
    '2026-12-01T00:00:00.000Z',
  );
  return id;
}

function insertHoldForSeats(
  db: Db,
  opts: {
    userId: string;
    eventId: string;
    seatIds: string[];
    expiresAt?: string;
    status?: 'active' | 'converted' | 'released' | 'expired';
    active?: 0 | 1;
  },
): string {
  const holdId = randomUUID();
  const status = opts.status ?? 'active';
  const active = opts.active ?? (status === 'active' ? 1 : 0);
  const expiresAt = opts.expiresAt ?? '2026-12-27T10:10:00.000Z';
  db.run(
    'INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    holdId,
    opts.userId,
    opts.eventId,
    status,
    expiresAt,
    '2026-12-27T09:50:00.000Z',
    '2026-12-27T09:50:00.000Z',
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

let ticketCounter = 0;

function nextTicketCode(): string {
  ticketCounter += 1;
  const base = ticketCounter.toString(32).toUpperCase().padStart(4, '0');
  return `${base}${'A'.repeat(24 - base.length)}`;
}

/** Sells a seat through a converted hold + paid order + ticket so invariants I2/I3 hold. */
function sellSeat(db: Db, opts: { userId: string; eventId: string; seatId: string }): void {
  const holdId = insertHoldForSeats(db, {
    userId: opts.userId,
    eventId: opts.eventId,
    seatIds: [opts.seatId],
    status: 'converted',
  });
  const orderId = randomUUID();
  db.run(
    `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, created_at, paid_at, updated_at)
     VALUES (?, ?, ?, ?, 'paid', 120000, 1, ?, ?, ?)`,
    orderId,
    opts.userId,
    holdId,
    opts.eventId,
    '2026-12-27T09:00:00.000Z',
    '2026-12-27T09:01:00.000Z',
    '2026-12-27T09:01:00.000Z',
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
    '2026-12-27T09:01:00.000Z',
  );
  db.run("UPDATE seats SET status = 'sold' WHERE id = ?", opts.seatId);
}

function listIds(body: ListBody): string[] {
  return body.items.map((item) => item.id);
}

// --- @R10 list visibility and ordering ---

describe('GET /api/events — list @R10', () => {
  it('@R10 lists only published non-ended events ordered by start_at with deterministic tie-break', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const ongoing = insertEvent(db, {
      id: fixedId(7),
      title: 'رویداد در حال برگزاری',
      startAt: '2026-12-27T08:00:00.000Z',
      endAt: '2026-12-27T11:00:00.000Z',
      rows: 1,
      seatsPerRow: 3,
    });
    const endingNow = insertEvent(db, {
      id: fixedId(8),
      title: 'رویداد پایان‌یافته همین لحظه',
      startAt: '2026-12-27T07:00:00.000Z',
      endAt: NOW_ISO, // end_at === now -> excluded (end_at > now)
    });
    const ended = insertEvent(db, {
      id: fixedId(6),
      title: 'رویداد گذشته',
      startAt: '2026-12-20T10:00:00.000Z',
      endAt: '2026-12-26T10:00:00.000Z',
    });
    const b = insertEvent(db, {
      id: fixedId(2),
      title: 'رویداد ب',
      startAt: '2027-01-05T12:00:00.000Z',
      endAt: '2027-01-05T15:00:00.000Z',
    });
    const a = insertEvent(db, {
      id: fixedId(1),
      title: 'رویداد الف',
      venue: 'سالن اصلی',
      startAt: '2027-01-10T12:00:00.000Z',
      endAt: '2027-01-10T15:00:00.000Z',
      priceToman: 150000,
      rows: 2,
      seatsPerRow: 2,
    });
    const c = insertEvent(db, {
      id: fixedId(3),
      title: 'رویداد ج',
      startAt: '2027-01-10T12:00:00.000Z', // same start_at as a -> id tie-break
      endAt: '2027-01-10T15:00:00.000Z',
    });
    const draft = insertEvent(db, {
      id: fixedId(4),
      title: 'پیش‌نویس',
      status: 'draft',
      startAt: '2027-01-01T12:00:00.000Z',
      endAt: '2027-01-01T15:00:00.000Z',
    });
    const cancelled = insertEvent(db, {
      id: fixedId(5),
      title: 'لغوشده',
      status: 'cancelled',
      startAt: '2027-01-02T12:00:00.000Z',
      endAt: '2027-01-02T15:00:00.000Z',
    });

    const res = await request(app).get('/api/events');
    expect(res.status).toBe(200);
    const body = res.body as ListBody;
    expect(listIds(body)).toEqual([ongoing.id, b.id, a.id, c.id]);
    expect(body.meta).toEqual({ page: 1, pageSize: 20, total: 4, totalPages: 1 });

    const aSummary = body.items.find((item) => item.id === a.id);
    expect(aSummary).toEqual({
      id: a.id,
      title: 'رویداد الف',
      venue: 'سالن اصلی',
      startAt: '2027-01-10T12:00:00.000Z',
      endAt: '2027-01-10T15:00:00.000Z',
      priceToman: 150000,
      totalSeats: 4,
      availableSeats: 4,
    });
    expect(Object.keys(aSummary ?? {}).sort()).toEqual([
      'availableSeats',
      'endAt',
      'id',
      'priceToman',
      'startAt',
      'title',
      'totalSeats',
      'venue',
    ]);
    for (const hidden of [endingNow.id, ended.id, draft.id, cancelled.id]) {
      expect(res.text).not.toContain(hidden);
    }
  });
});

// --- @R11 search and date filters ---

describe('GET /api/events — search and date filters @R11', () => {
  it('@R11 q matches title or venue case-insensitively (ASCII) and treats wildcards literally', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const t1 = insertEvent(db, {
      id: fixedId(101),
      title: 'Campus Tech Night',
      venue: 'Hall A',
      startAt: '2027-02-01T12:00:00.000Z',
      endAt: '2027-02-01T15:00:00.000Z',
    });
    const t2 = insertEvent(db, {
      id: fixedId(102),
      title: 'همایش سالانه',
      venue: 'CAMPUS Auditorium',
      startAt: '2027-02-01T12:00:00.000Z',
      endAt: '2027-02-01T15:00:00.000Z',
    });
    const t3 = insertEvent(db, {
      id: fixedId(103),
      title: 'رویداد دیگر',
      venue: 'سالن دیگر',
      startAt: '2027-02-01T12:00:00.000Z',
      endAt: '2027-02-01T15:00:00.000Z',
    });

    const byTitleOrVenue = await request(app).get('/api/events').query({ q: 'campus' });
    expect(byTitleOrVenue.status).toBe(200);
    expect(listIds(byTitleOrVenue.body as ListBody)).toEqual([t1.id, t2.id]);

    const byVenuePhrase = await request(app).get('/api/events').query({ q: 'CAMPUS Auditorium' });
    expect(listIds(byVenuePhrase.body as ListBody)).toEqual([t2.id]);

    const byPersian = await request(app).get('/api/events').query({ q: 'همایش' });
    expect(listIds(byPersian.body as ListBody)).toEqual([t2.id]);

    // instr() is literal: '%' is not a wildcard, so it matches nothing here.
    const wildcard = await request(app).get('/api/events').query({ q: '%' });
    expect(wildcard.status).toBe(200);
    expect((wildcard.body as ListBody).items).toEqual([]);
    expect(t3.id).toBeTruthy();

    const noMatch = await request(app).get('/api/events').query({ q: 'zzz-no-such-event' });
    expect(noMatch.status).toBe(200);
    expect(noMatch.body).toEqual({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
  });

  it('@R11 from/to use Asia/Tehran day bounds on start_at for Jalali (Latin + Persian digits) and ISO dates', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    // 1405/10/12 == 2027-01-02 (Gregorian); Tehran is fixed UTC+03:30.
    const e0 = insertEvent(db, {
      id: fixedId(110),
      startAt: '2027-01-01T20:30:00.000Z', // Tehran 1405/10/12 00:00:00.000 (inclusive start)
      endAt: '2027-01-02T18:00:00.000Z',
    });
    const e1 = insertEvent(db, {
      id: fixedId(111),
      startAt: '2027-01-01T21:00:00.000Z', // Tehran 1405/10/12 00:30
      endAt: '2027-01-02T18:00:00.000Z',
    });
    const e2 = insertEvent(db, {
      id: fixedId(112),
      startAt: '2027-01-01T20:00:00.000Z', // Tehran 1405/10/11 23:30 (previous day)
      endAt: '2027-01-02T18:00:00.000Z',
    });
    const e3 = insertEvent(db, {
      id: fixedId(113),
      startAt: '2027-01-02T20:00:00.000Z', // Tehran 1405/10/12 23:30
      endAt: '2027-01-03T18:00:00.000Z',
    });
    const eEnd = insertEvent(db, {
      id: fixedId(115),
      startAt: '2027-01-02T20:29:59.999Z', // Tehran 1405/10/12 23:59:59.999 (inclusive end)
      endAt: '2027-01-03T18:00:00.000Z',
    });
    const e4 = insertEvent(db, {
      id: fixedId(114),
      startAt: '2027-01-02T20:30:00.000Z', // Tehran 1405/10/13 00:00
      endAt: '2027-01-03T18:00:00.000Z',
    });

    const day12 = [e0.id, e1.id, e3.id, eEnd.id];

    const jalali = await request(app).get('/api/events').query({ from: '1405/10/12', to: '1405/10/12' });
    expect(jalali.status).toBe(200);
    expect(listIds(jalali.body as ListBody)).toEqual(day12);

    const persianDigits = await request(app)
      .get('/api/events')
      .query({ from: '۱۴۰۵/۱۰/۱۲', to: '۱۴۰۵/۱۰/۱۲' });
    expect(persianDigits.status).toBe(200);
    expect(listIds(persianDigits.body as ListBody)).toEqual(day12);

    const iso = await request(app).get('/api/events').query({ from: '2027-01-02', to: '2027-01-02' });
    expect(iso.status).toBe(200);
    expect(listIds(iso.body as ListBody)).toEqual(day12);

    const fromOnly = await request(app).get('/api/events').query({ from: '1405/10/13' });
    expect(listIds(fromOnly.body as ListBody)).toEqual([e4.id]);

    const toOnly = await request(app).get('/api/events').query({ to: '1405/10/11' });
    expect(listIds(toOnly.body as ListBody)).toEqual([e2.id]);

    const mixed = await request(app).get('/api/events').query({ from: '2027-01-02', to: '1405/10/12' });
    expect(listIds(mixed.body as ListBody)).toEqual(day12);

    // from > to is an empty range -> 200 with an empty list.
    const inverted = await request(app).get('/api/events').query({ from: '1405/10/13', to: '1405/10/11' });
    expect(inverted.status).toBe(200);
    expect(inverted.body).toEqual({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
  });

  it('@R11 rejects impossible or malformed dates with 422 VALIDATION_FAILED and Persian fields', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    // 1408/12/30 is a real leap-year date (2030-03-20) and must be accepted.
    const leapDayEvent = insertEvent(db, {
      id: fixedId(120),
      startAt: '2030-03-20T08:30:00.000Z', // Tehran 2030-03-20 12:00
      endAt: '2030-03-20T15:00:00.000Z',
    });

    const leapAccepted = await request(app)
      .get('/api/events')
      .query({ from: '1408/12/30', to: '1408/12/30' });
    expect(leapAccepted.status).toBe(200);
    expect(listIds(leapAccepted.body as ListBody)).toEqual([leapDayEvent.id]);

    // 1403 is a leap year (Esfand has 30 days) -> accepted as a valid range with no matching events.
    const leap1403 = await request(app)
      .get('/api/events')
      .query({ from: '1403/12/30', to: '1403/12/30' });
    expect(leap1403.status).toBe(200);
    expect((leap1403.body as ListBody).items).toEqual([]);

    const badCases: Array<[Record<string, string>, string[]]> = [
      [{ from: '1405/07/31' }, ['from']], // month 7 has 30 days
      [{ to: '1405/12/30' }, ['to']], // 1405 is not a leap year
      [{ from: '1404/12/30' }, ['from']], // 1404 is not a leap year
      [{ from: '1403/12/31' }, ['from']], // Esfand never has 31 days
      [{ from: '1405/13/01' }, ['from']], // month 13
      [{ from: '1405/00/10' }, ['from']], // month 0
      [{ from: '2026-02-30' }, ['from']], // impossible ISO date
      [{ from: 'not-a-date' }, ['from']],
      [{ from: '۱۴۰۵/۰۷/۳۱' }, ['from']], // Persian digits, impossible day
      [{ from: '1405/07/31', to: '1405/12/30' }, ['from', 'to']],
    ];

    for (const [query, expectedFields] of badCases) {
      const res = await request(app).get('/api/events').query(query);
      const body = res.body as ErrorBody;
      expect(res.status, JSON.stringify(query)).toBe(422);
      expect(body.error.code, JSON.stringify(query)).toBe('VALIDATION_FAILED');
      expect(body.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
      expect(body.error.fields?.map((f) => f.field).sort()).toEqual(expectedFields);
      for (const field of body.error.fields ?? []) {
        expect(field.message).toMatch(PERSIAN_RE);
      }
    }

    const specific = await request(app).get('/api/events').query({ from: '1405/07/31' });
    expect((specific.body as ErrorBody).error.fields).toEqual([
      { field: 'from', message: DATE_FILTER_MESSAGE },
    ]);
  });
});

// --- @R12 detail ---

describe('GET /api/events/{id} — detail @R12', () => {
  it('@R12 returns the published event with ordered seats and never exposes holder information', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const event = insertEvent(db, {
      id: fixedId(201),
      title: 'کنسرت پاییزی',
      description: 'توضیحات کامل رویداد',
      venue: 'تالار وحدت',
      startAt: '2027-02-10T15:30:00.000Z',
      endAt: '2027-02-10T18:00:00.000Z',
      priceToman: 250000,
      rows: 2,
      seatsPerRow: 3,
    });
    const holderId = insertUser(db, 'hidden-holder@campus.test');
    const heldSeat = event.seats.find((seat) => seat.label === 'A-2');
    if (!heldSeat) throw new Error('fixture missing seat A-2');
    const holdId = insertHoldForSeats(db, {
      userId: holderId,
      eventId: event.id,
      seatIds: [heldSeat.id],
      expiresAt: '2026-12-27T10:10:00.000Z', // still active at NOW_MS
    });

    const res = await request(app).get(`/api/events/${event.id}`);
    expect(res.status).toBe(200);
    const body = res.body as DetailBody;

    expect(body).toEqual({
      id: event.id,
      title: 'کنسرت پاییزی',
      description: 'توضیحات کامل رویداد',
      venue: 'تالار وحدت',
      startAt: '2027-02-10T15:30:00.000Z',
      endAt: '2027-02-10T18:00:00.000Z',
      priceToman: 250000,
      status: 'published',
      rows: 2,
      seatsPerRow: 3,
      seats: event.seats.map((seat) => ({
        id: seat.id,
        rowLabel: seat.rowLabel,
        seatNumber: seat.seatNumber,
        label: seat.label,
        status: seat.label === 'A-2' ? 'held' : 'available',
      })),
    });
    expect(Object.keys(body).sort()).toEqual([
      'description',
      'endAt',
      'id',
      'priceToman',
      'rows',
      'seats',
      'seatsPerRow',
      'startAt',
      'status',
      'title',
      'venue',
    ]);
    expect(body.seats.map((seat) => seat.label)).toEqual(['A-1', 'A-2', 'A-3', 'B-1', 'B-2', 'B-3']);
    for (const seat of body.seats) {
      expect(Object.keys(seat).sort()).toEqual(['id', 'label', 'rowLabel', 'seatNumber', 'status']);
    }

    // No holder / hold / user data anywhere in the payload.
    expect(res.text).not.toContain(holderId);
    expect(res.text).not.toContain(holdId);
    expect(res.text).not.toContain('hidden-holder@campus.test');
    expect(res.text).not.toMatch(/holdId|holder|userId|email|expiresAt/i);
  });

  it('@R12 unknown, draft and cancelled event ids return 404 NOT_FOUND; malformed ids return 422', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const draft = insertEvent(db, { id: fixedId(202), status: 'draft' });
    const cancelled = insertEvent(db, { id: fixedId(203), status: 'cancelled' });
    const unknownId = fixedId(204);

    for (const id of [unknownId, draft.id, cancelled.id]) {
      const res = await request(app).get(`/api/events/${id}`);
      expect(res.status, id).toBe(404);
      expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND } });
    }

    const malformed = await request(app).get('/api/events/not-a-uuid');
    expect(malformed.status).toBe(422);
    const body = malformed.body as ErrorBody;
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
    expect(body.error.fields).toEqual([{ field: 'id', message: 'شناسه نامعتبر است.' }]);
  });
});

// --- @R13 seat statuses ---

describe('seat statuses @R13', () => {
  it('@R13 reports available/held/sold seats in detail and counts only available seats in the list', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const event = insertEvent(db, {
      id: fixedId(301),
      startAt: '2027-03-10T12:00:00.000Z',
      endAt: '2027-03-10T15:00:00.000Z',
      rows: 2,
      seatsPerRow: 2, // A-1, A-2, B-1, B-2
    });
    const [a1, a2, b1, b2] = event.seats;
    if (!a1 || !a2 || !b1 || !b2) throw new Error('fixture missing seats');

    const userId = insertUser(db);
    insertHoldForSeats(db, {
      userId,
      eventId: event.id,
      seatIds: [a2.id],
      expiresAt: '2026-12-27T10:10:00.000Z', // active, not expired
    });
    sellSeat(db, { userId, eventId: event.id, seatId: b1.id });

    const detailRes = await request(app).get(`/api/events/${event.id}`);
    expect(detailRes.status).toBe(200);
    const detail = detailRes.body as DetailBody;
    expect(detail.seats.map((seat) => [seat.label, seat.status])).toEqual([
      ['A-1', 'available'],
      ['A-2', 'held'],
      ['B-1', 'sold'],
      ['B-2', 'available'],
    ]);

    const listRes = await request(app).get('/api/events');
    expect(listRes.status).toBe(200);
    const item = (listRes.body as ListBody).items.find((entry) => entry.id === event.id);
    expect(item).toEqual({
      id: event.id,
      title: 'رویداد آزمایشی',
      venue: 'سالن آزمایشی',
      startAt: '2027-03-10T12:00:00.000Z',
      endAt: '2027-03-10T15:00:00.000Z',
      priceToman: 120000,
      totalSeats: 4,
      availableSeats: 2,
    });
  });
});

// --- @R14 pagination ---

describe('GET /api/events — pagination @R14', () => {
  it('@R14 paginates with meta total/totalPages and returns 200 empty list on zero matches', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const ids: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const ev = insertEvent(db, {
        id: fixedId(400 + i),
        title: `رویداد شماره ${i}`,
        startAt: `2027-03-0${i}T12:00:00.000Z`,
        endAt: `2027-03-0${i}T15:00:00.000Z`,
      });
      ids.push(ev.id);
    }

    const page1 = await request(app).get('/api/events').query({ page: 1, pageSize: 2 });
    expect(page1.status).toBe(200);
    const p1 = page1.body as ListBody;
    expect(listIds(p1)).toEqual([ids[0], ids[1]]);
    expect(p1.meta).toEqual({ page: 1, pageSize: 2, total: 5, totalPages: 3 });

    const page3 = await request(app).get('/api/events').query({ page: 3, pageSize: 2 });
    const p3 = page3.body as ListBody;
    expect(listIds(p3)).toEqual([ids[4]]);
    expect(p3.meta).toEqual({ page: 3, pageSize: 2, total: 5, totalPages: 3 });

    const page4 = await request(app).get('/api/events').query({ page: 4, pageSize: 2 });
    expect(page4.status).toBe(200);
    expect(page4.body).toEqual({ items: [], meta: { page: 4, pageSize: 2, total: 5, totalPages: 3 } });

    const zeroMatches = await request(app).get('/api/events').query({ q: 'no-such-title', page: 2, pageSize: 5 });
    expect(zeroMatches.status).toBe(200);
    expect(zeroMatches.body).toEqual({ items: [], meta: { page: 2, pageSize: 5, total: 0, totalPages: 0 } });

    const badQueries: Array<Record<string, string>> = [
      { pageSize: '51' },
      { pageSize: '0' },
      { pageSize: 'abc' },
      { page: '0' },
      { page: '-1' },
      { page: 'abc' },
      { page: '1.5' },
    ];
    for (const query of badQueries) {
      const res = await request(app).get('/api/events').query(query);
      expect(res.status, JSON.stringify(query)).toBe(422);
      const body = res.body as ErrorBody;
      expect(body.error.code).toBe('VALIDATION_FAILED');
      const field = Object.keys(query)[0];
      expect(body.error.fields?.map((f) => f.field)).toEqual([field]);
      expect(body.error.fields?.[0]?.message).toMatch(PERSIAN_RE);
    }

    const unknownKey = await request(app).get('/api/events').query({ role: 'admin' });
    expect(unknownKey.status).toBe(400);
    expect((unknownKey.body as ErrorBody).error.code).toBe('VALIDATION_FAILED');
    expect((unknownKey.body as ErrorBody).error.fields).toEqual([
      { field: 'role', message: 'این فیلد مجاز نیست.' },
    ]);
  });

  it('@R14 defaults to page 1 and pageSize 20 with an empty list on a fresh database', async () => {
    const ctx = createContext();
    const res = await request(ctx.app).get('/api/events');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });
  });
});

// --- @R19 lazy expiry ---

describe('lazy hold expiry @R19', () => {
  it('@R19 list reports seats of expired holds as available and writes expiry through before any sweep', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const event = insertEvent(db, {
      id: fixedId(501),
      startAt: '2027-04-01T12:00:00.000Z',
      endAt: '2027-04-01T15:00:00.000Z',
      rows: 1,
      seatsPerRow: 3, // A-1, A-2, A-3
    });
    const [a1, a2, a3] = event.seats;
    if (!a1 || !a2 || !a3) throw new Error('fixture missing seats');
    const userId = insertUser(db);

    // A-1: expires exactly at now (due: expires_at <= now).
    const holdExact = insertHoldForSeats(db, {
      userId,
      eventId: event.id,
      seatIds: [a1.id],
      expiresAt: NOW_ISO,
    });
    // A-2: expired one millisecond ago, with a pending_payment order attached.
    const holdExpired = insertHoldForSeats(db, {
      userId,
      eventId: event.id,
      seatIds: [a2.id],
      expiresAt: '2026-12-27T09:59:59.999Z',
    });
    const orderId = randomUUID();
    db.run(
      `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'pending_payment', 120000, 1, ?, ?)`,
      orderId,
      userId,
      holdExpired,
      event.id,
      '2026-12-27T09:50:00.000Z',
      '2026-12-27T09:50:00.000Z',
    );
    // A-3: still active.
    const holdActive = insertHoldForSeats(db, {
      userId,
      eventId: event.id,
      seatIds: [a3.id],
      expiresAt: '2026-12-27T10:05:00.000Z',
    });

    // Before any read: nothing has expired in the DB yet.
    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', a1.id)?.status).toBe('held');
    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', a2.id)?.status).toBe('held');
    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', holdExpired)?.status).toBe('active');

    const listRes = await request(app).get('/api/events');
    expect(listRes.status).toBe(200);
    const item = (listRes.body as ListBody).items.find((entry) => entry.id === event.id);
    expect(item?.totalSeats).toBe(3);
    expect(item?.availableSeats).toBe(2); // A-1 + A-2 available, A-3 still held

    // Lazy expiry wrote through during the read.
    expect(db.get<{ status: string; updated_at: string }>('SELECT status, updated_at FROM holds WHERE id = ?', holdExact)).toEqual({
      status: 'expired',
      updated_at: NOW_ISO,
    });
    expect(db.get<{ status: string; updated_at: string }>('SELECT status, updated_at FROM holds WHERE id = ?', holdExpired)).toEqual({
      status: 'expired',
      updated_at: NOW_ISO,
    });
    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', holdActive)?.status).toBe('active');

    const activeRows = db.all<{ hold_id: string; active: number }>(
      'SELECT hold_id, active FROM hold_seats WHERE hold_id IN (?, ?, ?) ORDER BY hold_id',
      holdExact,
      holdExpired,
      holdActive,
    );
    const activeByHold = new Map(activeRows.map((row) => [row.hold_id, row.active]));
    expect(activeByHold.get(holdExact)).toBe(0);
    expect(activeByHold.get(holdExpired)).toBe(0);
    expect(activeByHold.get(holdActive)).toBe(1);

    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', a1.id)?.status).toBe('available');
    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', a2.id)?.status).toBe('available');
    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', a3.id)?.status).toBe('held');

    expect(db.get<{ status: string; updated_at: string }>('SELECT status, updated_at FROM orders WHERE id = ?', orderId)).toEqual({
      status: 'expired',
      updated_at: NOW_ISO,
    });

    // I5 after the read: no active hold is past its expires_at.
    const due = db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM holds WHERE status = 'active' AND expires_at <= ?",
      NOW_ISO,
    );
    expect(due?.n).toBe(0);

    // Detail agrees with the list.
    const detailRes = await request(app).get(`/api/events/${event.id}`);
    expect(detailRes.status).toBe(200);
    expect((detailRes.body as DetailBody).seats.map((seat) => [seat.label, seat.status])).toEqual([
      ['A-1', 'available'],
      ['A-2', 'available'],
      ['A-3', 'held'],
    ]);
  });

  it('@R19 detail read alone expires due holds and frees their seats', async () => {
    const ctx = createContext();
    const { db, app } = ctx;

    const event = insertEvent(db, {
      id: fixedId(502),
      startAt: '2027-04-05T12:00:00.000Z',
      endAt: '2027-04-05T15:00:00.000Z',
    });
    const [seat] = event.seats;
    if (!seat) throw new Error('fixture missing seat');
    const userId = insertUser(db);
    const holdId = insertHoldForSeats(db, {
      userId,
      eventId: event.id,
      seatIds: [seat.id],
      expiresAt: '2026-12-27T09:00:00.000Z', // long expired
    });

    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seat.id)?.status).toBe('held');

    const detailRes = await request(app).get(`/api/events/${event.id}`);
    expect(detailRes.status).toBe(200);
    const detail = detailRes.body as DetailBody;
    expect(detail.seats.find((entry) => entry.id === seat.id)?.status).toBe('available');

    expect(db.get<{ status: string }>('SELECT status FROM holds WHERE id = ?', holdId)?.status).toBe('expired');
    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seat.id)?.status).toBe('available');

    const listRes = await request(app).get('/api/events');
    const item = (listRes.body as ListBody).items.find((entry) => entry.id === event.id);
    expect(item?.availableSeats).toBe(2);
  });

  it('@R19 expireDueHoldsInTx is idempotent inside a caller transaction', () => {
    const ctx = createContext();
    const { db } = ctx;

    const event = insertEvent(db, { id: fixedId(503), startAt: '2027-04-10T12:00:00.000Z', endAt: '2027-04-10T15:00:00.000Z' });
    const [seat] = event.seats;
    if (!seat) throw new Error('fixture missing seat');
    const userId = insertUser(db);
    insertHoldForSeats(db, { userId, eventId: event.id, seatIds: [seat.id], expiresAt: '2026-12-27T09:00:00.000Z' });

    const first = tx(db, () => expireDueHoldsInTx(db, NOW_MS));
    expect(first).toBe(1);
    const second = tx(db, () => expireDueHoldsInTx(db, NOW_MS));
    expect(second).toBe(0);
    expect(db.get<{ status: string }>('SELECT status FROM seats WHERE id = ?', seat.id)?.status).toBe('available');
  });
});

// --- app wiring ---

describe('app wiring: createApp mounts /auth and /events on one shared DB', () => {
  it('opens a fresh file database once, applies the schema and serves auth + events routers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'campus-event-app-'));
    const dbPath = join(dir, 'fresh.db');
    try {
      const cfg = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: ORIGIN, DATABASE_PATH: dbPath });
      const app = createApp(cfg);

      const db = getAppDb(dbPath);
      expect(db.isOpen).toBe(true);
      expect(hasSchema(db)).toBe(true);
      expect(getAppDb(dbPath)).toBe(db);

      const health = await request(app).get('/api/health');
      expect(health.status).toBe(200);

      const emptyList = await request(app).get('/api/events');
      expect(emptyList.status).toBe(200);
      expect(emptyList.body).toEqual({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } });

      const me = await request(app).get('/api/auth/me');
      expect(me.status).toBe(401);
      expect((me.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

      // The app's events router reads the same handle that getAppDb() returns.
      const { id } = insertEvent(db, {
        startAt: '2099-01-01T12:00:00.000Z',
        endAt: '2099-01-01T15:00:00.000Z',
      });
      const after = await request(app).get('/api/events');
      expect(listIds(after.body as ListBody)).toEqual([id]);
    } finally {
      closeAppDb(dbPath);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
