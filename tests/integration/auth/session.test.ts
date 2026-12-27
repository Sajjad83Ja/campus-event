// Integration tests for session expiry and touch throttling (R9, R6; design §6).
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { findSession } from '../../../src/api/auth/sessions';
import { openDatabase } from '../../../src/api/db/connection';
import { toIso } from '../../../src/api/lib/time';
import {
  cookieHeader,
  createAuthTestContext,
  findSetCookie,
  getMe,
  ORIGIN,
  registerViaApi,
  setCookieValue,
  START_MS,
  type AuthTestContext,
} from './helpers';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const contexts: AuthTestContext[] = [];

function newContext(options: Parameters<typeof createAuthTestContext>[0] = {}): AuthTestContext {
  const ctx = createAuthTestContext(options);
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

function sessionCount(ctx: AuthTestContext): number {
  return ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')?.n ?? 0;
}

function lastSeenAt(ctx: AuthTestContext): string | undefined {
  // The raw token is never stored; these single-session tests read the only session row.
  const rows = ctx.db.all<{ last_seen_at: string }>('SELECT last_seen_at FROM sessions');
  expect(rows).toHaveLength(1);
  return rows[0]?.last_seen_at;
}

describe('session expiry and touch throttling @R9', () => {
  it('@R9 absolute expiry (12h) returns 401 SESSION_EXPIRED even when recently active, and deletes the row', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    // Keep the session active every 1h59m so idle expiry never triggers before the absolute limit.
    for (let i = 0; i < 6; i += 1) {
      ctx.clock.advance(2 * HOUR_MS - MINUTE_MS);
      const active = await getMe(ctx.app, student.sid);
      expect(active.status).toBe(200);
    }
    // Now at t0 + 11h54m with last_seen_at = t0 + 11h54m (recent activity).

    // 7 minutes later the session is 12h01m old (idle only 7 min) -> absolute expiry.
    ctx.clock.advance(7 * MINUTE_MS);
    const res = await getMe(ctx.app, student.sid);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: { code: 'SESSION_EXPIRED', message: ERROR_MESSAGES.SESSION_EXPIRED },
    });
    expect(ERROR_MESSAGES.SESSION_EXPIRED).toMatch(PERSIAN_RE);
    expect(sessionCount(ctx)).toBe(0);

    // The expired row is gone, so the same cookie is now simply unknown.
    const after = await getMe(ctx.app, student.sid);
    expect(after.status).toBe(401);
    expect((after.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
  });

  it('@R9 idle expiry (2h) returns 401 SESSION_EXPIRED and deletes the row; exactly 2h is still valid', async () => {
    const ctx = newContext();
    const u1 = await registerViaApi(ctx.app);
    const u2 = await registerViaApi(ctx.app);
    const u3 = await registerViaApi(ctx.app);
    expect(sessionCount(ctx)).toBe(3);

    // Exactly 2h idle is NOT expired (`now - last_seen > idle`).
    ctx.clock.advance(2 * HOUR_MS);
    const atBoundary1 = await getMe(ctx.app, u1.sid);
    expect(atBoundary1.status).toBe(200);
    const atBoundary2 = await getMe(ctx.app, u2.sid);
    expect(atBoundary2.status).toBe(200);

    // 1 ms later u3 (never touched since creation) has been idle > 2h -> expired.
    ctx.clock.advance(1);
    const expired = await getMe(ctx.app, u3.sid);
    expect(expired.status).toBe(401);
    expect(expired.body).toEqual({
      error: { code: 'SESSION_EXPIRED', message: ERROR_MESSAGES.SESSION_EXPIRED },
    });
    expect(sessionCount(ctx)).toBe(2);

    // u1 was touched at the boundary, so it is still valid (idle 1 ms).
    const stillValid = await getMe(ctx.app, u1.sid);
    expect(stillValid.status).toBe(200);
  });

  it('@R9 last_seen_at is touched at most once per 60 s', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    expect(lastSeenAt(ctx)).toBe(toIso(START_MS));

    // +30 s: no touch yet.
    ctx.clock.advance(30_000);
    expect((await getMe(ctx.app, student.sid)).status).toBe(200);
    expect(lastSeenAt(ctx)).toBe(toIso(START_MS));

    // +61 s total: touched.
    ctx.clock.advance(31_000);
    expect((await getMe(ctx.app, student.sid)).status).toBe(200);
    expect(lastSeenAt(ctx)).toBe(toIso(START_MS + 61_000));

    // +30 s more (91 s total, 30 s since last touch): unchanged.
    ctx.clock.advance(30_000);
    expect((await getMe(ctx.app, student.sid)).status).toBe(200);
    expect(lastSeenAt(ctx)).toBe(toIso(START_MS + 61_000));
  });

  it('@R9 missing or garbage sid on /me returns 401 UNAUTHENTICATED', async () => {
    const ctx = newContext();

    const noCookie = await getMe(ctx.app, null);
    expect(noCookie.status).toBe(401);
    expect(noCookie.body).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });
    expect(ERROR_MESSAGES.UNAUTHENTICATED).toMatch(PERSIAN_RE);
    expect(noCookie.headers['set-cookie']).toBeUndefined();

    const garbage = await getMe(ctx.app, 'garbage');
    expect(garbage.status).toBe(401);
    expect(garbage.body).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });

    // A well-shaped but unknown token is still UNAUTHENTICATED (not SESSION_EXPIRED).
    const unknownToken = 'A'.repeat(43);
    const unknown = await getMe(ctx.app, unknownToken);
    expect(unknown.status).toBe(401);
    expect((unknown.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    // Other cookies without sid are ignored.
    const otherCookie = await request(ctx.app).get('/api/auth/me').set('Cookie', 'theme=dark; csrf=abc');
    expect(otherCookie.status).toBe(401);
    expect((otherCookie.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
  });

  it('@R8 GET /me re-issues the csrf cookie only when it is missing', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    // Cookie present: no new csrf cookie is set.
    const withBoth = await request(ctx.app)
      .get('/api/auth/me')
      .set('Cookie', cookieHeader({ sid: student.sid, csrf: student.csrf }));
    expect(withBoth.status).toBe(200);
    expect(withBoth.headers['set-cookie']).toBeUndefined();

    // Cookie missing: a fresh csrf cookie is issued (JS-readable, SameSite=Lax, Path=/).
    const missing = await request(ctx.app).get('/api/auth/me').set('Cookie', cookieHeader({ sid: student.sid }));
    expect(missing.status).toBe(200);
    const csrfCookie = findSetCookie(missing, 'csrf');
    expect(csrfCookie).toBeDefined();
    expect(csrfCookie).toContain('SameSite=Lax');
    expect(csrfCookie).toContain('Path=/');
    expect(csrfCookie).not.toContain('HttpOnly');
    const value = setCookieValue(missing, 'csrf');
    expect(value?.length).toBeGreaterThanOrEqual(16);
    expect(value).not.toBe(student.csrf);
    expect((missing.body as { user: { email: string } }).user.email).toBe(student.email);
  });

  it('@R9 a session persists across closing and reopening the database file', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    ctx.db.close();

    const reopened = openDatabase(ctx.dbPath);
    try {
      const lookup = findSession(reopened, student.sid, ctx.cfg, ctx.clock.now);
      expect(lookup.status).toBe('valid');
      if (lookup.status === 'valid') {
        expect(lookup.user.email).toBe(student.email);
        expect(lookup.user.id).toBe(student.user.id);
        expect(lookup.sessionId).not.toBe(student.sid);
      }
      // An unknown token is still missing after reopen.
      expect(findSession(reopened, 'garbage', ctx.cfg, ctx.clock.now).status).toBe('missing');
    } finally {
      reopened.close();
    }
  });

  it('@R9 the session cookie value holds only an opaque token (no email or role)', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app, { email: 'opaque@campus.edu' });
    expect(student.sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(student.sid).not.toContain('opaque');
    expect(student.sid).not.toContain('student');
    expect(student.sid).not.toContain('admin');
    const me = await request(ctx.app).get('/api/auth/me').set('Origin', ORIGIN).set('Cookie', `sid=${student.sid}`);
    expect(me.status).toBe(200);
  });
});
