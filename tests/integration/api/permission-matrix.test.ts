// Permission-matrix contract tests for B4 operations (rows 17–23 of specs/001/permission-matrix.md)
// plus the CSRF-before-auth cases for the state-changing admin routes.
//
// Every row is exercised against all four caller columns from the matrix:
//   Guest (no session) / Student (owner) / Student (other) / Admin.
// For admin-only routes "Student (owner)" and "Student (other)" both resolve to a plain student
// session, which must be rejected with 403 FORBIDDEN.
//
// The real app is built via createApp(cfg, { db, now }) so the session, CSRF, rate-limit and
// module routers under test are the production wiring.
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
const FUTURE_START = '2030-01-05T12:00:00.000Z';
const FUTURE_END = '2030-01-05T15:00:00.000Z';
const PRICE = 120_000;
const CSRF_ONLY_TOKEN = 'csrf-only-matrix-token-1234567890';
const SUCCESS_CARD = {
  cardNumber: '4242 4242 4242 4242',
  expiry: '12/30',
  cvv2: '123',
  cardholderName: 'سارا محمدی',
};

interface ErrorBody {
  error: { code: string; message: string; fields?: Array<{ field: string; message: string }> };
}

interface TestContext {
  db: Db;
  app: Express;
  cleanup(): void;
}

const contexts: TestContext[] = [];

function createContext(): TestContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-matrix-'));
  const dbPath = join(dir, 'test.db');
  const db = openDatabase(dbPath);
  applySchema(db);
  const cfg: Config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: ORIGIN, DATABASE_PATH: dbPath });
  const now = (): number => NOW_MS;
  const app = createApp(cfg, { db, now });
  const ctx: TestContext = {
    db,
    app,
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

interface Actor {
  sid: string;
  csrf: string;
}

async function createAdmin(app: Express, db: Db): Promise<Actor> {
  const email = 'admin-matrix@campus.edu';
  const password = 'AdminPass1!';
  db.run(
    "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    randomUUID(),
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
  return { sid, csrf };
}

function eventBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'رویداد ماتریس دسترسی',
    description: 'توضیح رویداد',
    venue: 'سالن اصلی',
    startAt: FUTURE_START,
    endAt: FUTURE_END,
    priceToman: PRICE,
    status: 'published',
    rows: 2,
    seatsPerRow: 4,
    ...overrides,
  };
}

async function createEvent(app: Express, admin: Actor, overrides: Record<string, unknown> = {}): Promise<string> {
  const res = await withCsrf(request(app).post('/api/admin/events'), admin.sid, admin.csrf).send(
    eventBody(overrides) as object,
  );
  if (res.status !== 201) throw new Error(`create event failed: ${res.status} ${res.text}`);
  return (res.body as { id: string }).id;
}

function seatIds(db: Db, eventId: string, labels: string[]): string[] {
  return labels.map((label) => {
    const row = db.get<{ id: string }>('SELECT id FROM seats WHERE event_id = ? AND label = ?', eventId, label);
    if (row === undefined) throw new Error(`fixture: no seat ${label}`);
    return row.id;
  });
}

async function buyTicket(app: Express, db: Db, student: RegisteredStudent, eventId: string): Promise<string> {
  const holdRes = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf).send({
    eventId,
    seatIds: seatIds(db, eventId, ['A-1']),
  });
  if (holdRes.status !== 201) throw new Error(`hold failed: ${holdRes.status} ${holdRes.text}`);
  const holdId = (holdRes.body as { id: string }).id;
  const checkout = await withCsrf(request(app).post(`/api/holds/${holdId}/checkout`), student.sid, student.csrf);
  if (checkout.status !== 201) throw new Error(`checkout failed: ${checkout.status} ${checkout.text}`);
  const order = (checkout.body as { order: { id: string; totalToman: number } }).order;
  const attemptRes = await withCsrf(
    request(app).post(`/api/orders/${order.id}/payment-attempts`),
    student.sid,
    student.csrf,
  ).send(SUCCESS_CARD);
  if (attemptRes.status !== 201) throw new Error(`attempt failed: ${attemptRes.status} ${attemptRes.text}`);
  const attemptId = (attemptRes.body as { id: string }).id;
  const confirm = await withCsrf(
    request(app).post(`/api/orders/${order.id}/payment-confirm`),
    student.sid,
    student.csrf,
  )
    .set('Idempotency-Key', randomUUID())
    .send({ attemptId, amountToman: order.totalToman });
  if (confirm.status !== 200) throw new Error(`confirm failed: ${confirm.status} ${confirm.text}`);
  const tickets = await withCsrf(request(app).get('/api/tickets'), student.sid, student.csrf);
  if (tickets.status !== 200) throw new Error(`tickets failed: ${tickets.status} ${tickets.text}`);
  const items = (tickets.body as { items: Array<{ id: string }> }).items;
  if (items.length !== 1) throw new Error(`fixture: expected 1 ticket, got ${items.length}`);
  return items[0]!.id;
}

type Column = 'guest' | 'owner' | 'other' | 'admin';

interface Expectation {
  status: number;
  code?: string;
}

interface MatrixRow {
  row: number;
  operation: string;
  method: 'GET' | 'POST' | 'PATCH';
  /** Builds the path; called once per test so admin mutations can target fresh fixture events. */
  path: (fixtures: Fixtures) => string;
  /** Body for state-changing operations. */
  body?: (fixtures: Fixtures) => object;
  /** Whether the route is CSRF-protected (all state-changing routes are). */
  csrf: boolean;
  expected: Record<Column, Expectation>;
}

interface Fixtures {
  admin: Actor;
  owner: RegisteredStudent;
  other: RegisteredStudent;
  ticketId: string;
  patchTargetId: string;
  cancelTargetId: string;
}

const UNAUTH: Expectation = { status: 401, code: 'UNAUTHENTICATED' };
const FORBIDDEN: Expectation = { status: 403, code: 'FORBIDDEN' };

// Rows 17–23 of specs/001/permission-matrix.md.
const MATRIX: MatrixRow[] = [
  {
    row: 17,
    operation: 'GET /api/tickets',
    method: 'GET',
    path: () => '/api/tickets',
    csrf: false,
    expected: {
      guest: UNAUTH,
      owner: { status: 200 },
      other: { status: 200 },
      admin: { status: 200 },
    },
  },
  {
    row: 18,
    operation: 'GET /api/tickets/{id}',
    method: 'GET',
    path: (f) => `/api/tickets/${f.ticketId}`,
    csrf: false,
    expected: {
      guest: UNAUTH,
      owner: { status: 200 },
      other: FORBIDDEN,
      admin: { status: 200 },
    },
  },
  {
    row: 19,
    operation: 'GET /api/admin/events',
    method: 'GET',
    path: () => '/api/admin/events',
    csrf: false,
    expected: {
      guest: UNAUTH,
      owner: FORBIDDEN,
      other: FORBIDDEN,
      admin: { status: 200 },
    },
  },
  {
    row: 20,
    operation: 'POST /api/admin/events',
    method: 'POST',
    path: () => '/api/admin/events',
    body: () => eventBody({ title: 'رویداد ساخته‌شده توسط مدیر' }),
    csrf: true,
    expected: {
      guest: UNAUTH,
      owner: FORBIDDEN,
      other: FORBIDDEN,
      admin: { status: 201 },
    },
  },
  {
    row: 21,
    operation: 'PATCH /api/admin/events/{id}',
    method: 'PATCH',
    path: (f) => `/api/admin/events/${f.patchTargetId}`,
    body: () => ({ title: 'عنوان ویرایش‌شده' }),
    csrf: true,
    expected: {
      guest: UNAUTH,
      owner: FORBIDDEN,
      other: FORBIDDEN,
      admin: { status: 200 },
    },
  },
  {
    row: 22,
    operation: 'POST /api/admin/events/{id}/cancel',
    method: 'POST',
    path: (f) => `/api/admin/events/${f.cancelTargetId}/cancel`,
    csrf: true,
    expected: {
      guest: UNAUTH,
      owner: FORBIDDEN,
      other: FORBIDDEN,
      admin: { status: 200 },
    },
  },
  {
    row: 23,
    operation: 'GET /api/admin/reservations',
    method: 'GET',
    path: () => '/api/admin/reservations',
    csrf: false,
    expected: {
      guest: UNAUTH,
      owner: FORBIDDEN,
      other: FORBIDDEN,
      admin: { status: 200 },
    },
  },
];

function sendAs(
  app: Express,
  row: MatrixRow,
  column: Column,
  fixtures: Fixtures,
): request.Test {
  const path = row.path(fixtures);
  let req = request(app)[row.method.toLowerCase() as 'get' | 'post' | 'patch'](path);
  if (row.body) req = req.send(row.body(fixtures));

  if (column === 'guest') {
    if (row.csrf) {
      // Valid CSRF pair, no session -> passes the CSRF guard, then fails auth with 401.
      req = req
        .set('Origin', ORIGIN)
        .set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`)
        .set('X-CSRF-Token', CSRF_ONLY_TOKEN);
    }
    return req;
  }

  const actor: Actor = column === 'admin' ? fixtures.admin : fixtures[column];
  if (row.csrf) return withCsrf(req, actor.sid, actor.csrf);
  // Safe methods: session cookie only (Origin is harmless but not required).
  return req.set('Cookie', cookieHeader({ sid: actor.sid, csrf: actor.csrf }));
}

describe('permission matrix rows 17–23 (specs/001/permission-matrix.md)', () => {
  it('every row × caller column returns the documented status/code', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);

    const ticketEventId = await createEvent(app, admin);
    const ticketId = await buyTicket(app, db, owner, ticketEventId);
    const patchTargetId = await createEvent(app, admin, { title: 'هدف ویرایش' });
    const cancelTargetId = await createEvent(app, admin, { title: 'هدف لغو' });
    const fixtures: Fixtures = { admin, owner, other, ticketId, patchTargetId, cancelTargetId };

    const columns: Column[] = ['guest', 'owner', 'other', 'admin'];

    for (const row of MATRIX) {
      for (const column of columns) {
        const expected = row.expected[column];
        const res = await sendAs(app, row, column, fixtures);
        const label = `row ${row.row} ${row.operation} as ${column}`;
        expect(res.status, label).toBe(expected.status);
        if (expected.code !== undefined) {
          expect((res.body as ErrorBody).error.code, label).toBe(expected.code);
          expect((res.body as ErrorBody).error.message, label).toBe(
            ERROR_MESSAGES[expected.code as keyof typeof ERROR_MESSAGES],
          );
        } else {
          expect((res.body as ErrorBody).error, label).toBeUndefined();
        }
      }
    }

    // Row 17: self-only listing. Owner sees their ticket; other student and admin see none.
    const ownerList = await sendAs(app, MATRIX[0]!, 'owner', fixtures);
    expect((ownerList.body as { items: Array<{ id: string }> }).items.map((t) => t.id)).toEqual([ticketId]);
    const otherList = await sendAs(app, MATRIX[0]!, 'other', fixtures);
    expect((otherList.body as { items: unknown[] }).items).toEqual([]);
    const adminList = await sendAs(app, MATRIX[0]!, 'admin', fixtures);
    expect((adminList.body as { items: unknown[] }).items).toEqual([]);

    // Row 18: other student's 403 must not leak the ticket code.
    const otherGet = await sendAs(app, MATRIX[1]!, 'other', fixtures);
    const ticketCode = db.get<{ code: string }>('SELECT code FROM tickets WHERE id = ?', ticketId)?.code;
    expect(ticketCode).toBeDefined();
    expect(otherGet.text).not.toContain(ticketCode as string);
    expect(otherGet.body).toEqual({ error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN } });

    // Row 20: the admin's POST actually created one event; the students' POSTs created none.
    const eventCount = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n ?? 0;
    expect(eventCount).toBe(4); // ticketEvent + patchTarget + cancelTarget + admin POST

    // Row 21: admin's PATCH applied; rejected PATCHes left the title intact.
    const patched = db.get<{ title: string }>('SELECT title FROM events WHERE id = ?', patchTargetId);
    expect(patched?.title).toBe('عنوان ویرایش‌شده');

    // Row 22: admin's cancel applied; rejected cancels left it published.
    const cancelled = db.get<{ status: string }>('SELECT status FROM events WHERE id = ?', cancelTargetId);
    expect(cancelled?.status).toBe('cancelled');
  });

  it('unknown resource ids: 401 before 404 for guests; authenticated callers get 404 after role/ownership checks', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const owner = await registerViaApi(app);
    const other = await registerViaApi(app);
    const unknownId = randomUUID();

    // GET /api/tickets/:id unknown id.
    const guest = await request(app).get(`/api/tickets/${unknownId}`);
    expect(guest.status).toBe(401);
    expect((guest.body as ErrorBody).error.code).toBe('UNAUTHENTICATED');

    for (const actor of [owner, other, admin]) {
      const res = await request(app).get(`/api/tickets/${unknownId}`).set('Cookie', cookieHeader({ sid: actor.sid }));
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND } });
    }

    // PATCH /api/admin/events/:id unknown id: student still 403 (role check precedes id lookup), admin 404.
    const studentPatch = await withCsrf(
      request(app).patch(`/api/admin/events/${unknownId}`),
      owner.sid,
      owner.csrf,
    ).send({ title: 'عنوان تازه' });
    expect(studentPatch.status).toBe(403);
    expect((studentPatch.body as ErrorBody).error.code).toBe('FORBIDDEN');

    const adminPatch = await withCsrf(
      request(app).patch(`/api/admin/events/${unknownId}`),
      admin.sid,
      admin.csrf,
    ).send({ title: 'عنوان تازه' });
    expect(adminPatch.status).toBe(404);
    expect((adminPatch.body as ErrorBody).error.code).toBe('NOT_FOUND');

    // POST cancel unknown id: student 403, admin 404.
    const studentCancel = await withCsrf(
      request(app).post(`/api/admin/events/${unknownId}/cancel`),
      owner.sid,
      owner.csrf,
    );
    expect(studentCancel.status).toBe(403);
    const adminCancel = await withCsrf(
      request(app).post(`/api/admin/events/${unknownId}/cancel`),
      admin.sid,
      admin.csrf,
    );
    expect(adminCancel.status).toBe(404);
    expect((adminCancel.body as ErrorBody).error.code).toBe('NOT_FOUND');
  });
});

describe('CSRF guard on admin state-changing routes (row policy: csrfGuard before requireAuth)', () => {
  it('bad Origin -> 403 CSRF_FAILED with a valid admin session and with no session; missing/wrong token -> 403', async () => {
    const ctx = createContext();
    const { app, db } = ctx;
    const admin = await createAdmin(app, db);
    const student = await registerViaApi(app);
    const targetId = await createEvent(app, admin, { title: 'هدف CSRF' });
    const eventsBefore = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n ?? 0;

    interface CsrfRoute {
      name: string;
      build: () => request.Test;
      body?: object;
    }
    const routes: CsrfRoute[] = [
      {
        name: 'POST /api/admin/events',
        build: () => request(app).post('/api/admin/events'),
        body: eventBody({ title: 'نباید ساخته شود' }),
      },
      {
        name: 'PATCH /api/admin/events/:id',
        build: () => request(app).patch(`/api/admin/events/${targetId}`),
        body: { title: 'نباید ویرایش شود' },
      },
      {
        name: 'POST /api/admin/events/:id/cancel',
        build: () => request(app).post(`/api/admin/events/${targetId}/cancel`),
      },
    ];

    const expectCsrfFailed = (res: request.Response, label: string): void => {
      expect(res.status, label).toBe(403);
      expect(res.body, label).toEqual({
        error: { code: 'CSRF_FAILED', message: ERROR_MESSAGES.CSRF_FAILED },
      });
    };

    for (const route of routes) {
      const withBody = (req: request.Test): request.Test => (route.body ? req.send(route.body) : req);

      // 1. Bad Origin with valid admin session + matching token/cookie.
      expectCsrfFailed(
        await withBody(withCsrf(route.build(), admin.sid, admin.csrf, { origin: 'https://evil.example' })),
        `${route.name} bad origin (admin)`,
      );

      // 2. Bad Origin with no session at all (CSRF before auth) -> still 403 CSRF_FAILED.
      expectCsrfFailed(
        await withBody(
          route
            .build()
            .set('Origin', 'https://evil.example')
            .set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`)
            .set('X-CSRF-Token', CSRF_ONLY_TOKEN),
        ),
        `${route.name} bad origin (guest)`,
      );

      // 3. No Origin/Referer at all with valid admin session.
      expectCsrfFailed(
        await withBody(withCsrf(route.build(), admin.sid, admin.csrf, { origin: null })),
        `${route.name} no origin`,
      );

      // 4. Correct Origin, missing X-CSRF-Token.
      expectCsrfFailed(
        await withBody(withCsrf(route.build(), admin.sid, admin.csrf, { csrfHeader: null })),
        `${route.name} missing token`,
      );

      // 5. Correct Origin, wrong X-CSRF-Token.
      expectCsrfFailed(
        await withBody(withCsrf(route.build(), admin.sid, admin.csrf, { csrfHeader: 'not-the-csrf-cookie' })),
        `${route.name} wrong token`,
      );

      // 6. Correct Origin + header but csrf cookie missing.
      expectCsrfFailed(
        await withBody(
          route.build().set('Origin', ORIGIN).set('Cookie', cookieHeader({ sid: admin.sid })).set('X-CSRF-Token', admin.csrf),
        ),
        `${route.name} missing csrf cookie`,
      );

      // 7. Valid CSRF pair, student session -> passes CSRF, fails role -> 403 FORBIDDEN.
      const asStudent = await withBody(withCsrf(route.build(), student.sid, student.csrf));
      expect(asStudent.status, `${route.name} student`).toBe(403);
      expect((asStudent.body as ErrorBody).error.code, `${route.name} student`).toBe('FORBIDDEN');

      // 8. Valid CSRF pair, no session -> passes CSRF, fails auth -> 401 UNAUTHENTICATED.
      const asGuest = await withBody(
        route.build().set('Origin', ORIGIN).set('Cookie', `csrf=${CSRF_ONLY_TOKEN}`).set('X-CSRF-Token', CSRF_ONLY_TOKEN),
      );
      expect(asGuest.status, `${route.name} guest`).toBe(401);
      expect((asGuest.body as ErrorBody).error.code, `${route.name} guest`).toBe('UNAUTHENTICATED');
    }

    // No rejected request created, edited or cancelled anything.
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n).toBe(eventsBefore);
    const target = db.get<{ title: string; status: string }>('SELECT title, status FROM events WHERE id = ?', targetId);
    expect(target).toEqual({ title: 'هدف CSRF', status: 'published' });
  });
});
