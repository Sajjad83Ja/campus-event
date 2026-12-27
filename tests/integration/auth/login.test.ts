// Integration tests for POST /api/auth/login and POST /api/auth/logout (R4, R5, R6; design §6).
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { UUID_V4_REGEX } from '@shared/constants';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { hashPassword } from '../../../src/api/auth/passwords';
import { sha256Hex } from '../../../src/api/lib/ids';
import { toIso } from '../../../src/api/lib/time';
import {
  cookieHeader,
  createAuthTestContext,
  findSetCookie,
  getMe,
  getSetCookies,
  loginViaApi,
  ORIGIN,
  registerViaApi,
  setCookieValue,
  START_MS,
  withCsrf,
  type AuthTestContext,
} from './helpers';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const SID_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const contexts: AuthTestContext[] = [];

function newContext(options: Parameters<typeof createAuthTestContext>[0] = {}): AuthTestContext {
  const ctx = createAuthTestContext(options);
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

function sessionIds(ctx: AuthTestContext): string[] {
  return ctx.db.all<{ id: string }>('SELECT id FROM sessions ORDER BY created_at, id').map((row) => row.id);
}

function loginAttempts(ctx: AuthTestContext, kind: string, email?: string): number {
  const row = email === undefined
    ? ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM login_attempts WHERE kind = ?', kind)
    : ctx.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM login_attempts WHERE kind = ? AND email = ?',
        kind,
        email,
      );
  return row?.n ?? 0;
}

describe('POST /api/auth/login @R4 @R5', () => {
  it('@R4 wrong password and unknown email return the identical 401 INVALID_CREDENTIALS body', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    const wrong = await loginViaApi(ctx.app, student.email, 'WrongPass1');
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: ERROR_MESSAGES.INVALID_CREDENTIALS },
    });
    expect(Object.keys((wrong.body as { error: object }).error).sort()).toEqual(['code', 'message']);
    expect(ERROR_MESSAGES.INVALID_CREDENTIALS).toMatch(PERSIAN_RE);
    expect(getSetCookies(wrong)).toHaveLength(0);
    expect(wrong.text).not.toContain(student.password);

    const unknown = await loginViaApi(ctx.app, 'nobody@campus.edu', 'WrongPass1');
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(wrong.body);
    expect(unknown.text).toBe(wrong.text);
    expect(getSetCookies(unknown)).toHaveLength(0);

    // Both failures are recorded under the lowercased email; no new session was created.
    expect(loginAttempts(ctx, 'login_fail', student.email)).toBe(1);
    expect(loginAttempts(ctx, 'login_fail', 'nobody@campus.edu')).toBe(1);
    expect(loginAttempts(ctx, 'login_ip')).toBe(2);
    expect(sessionIds(ctx)).toHaveLength(1);
  });

  it('@R4 @R5 successful login returns 200 user, issues a NEW sid (no fixation) and rotates the csrf cookie', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app, { email: 'sara@campus.edu' });

    // Email is trimmed + compared case-insensitively.
    const res = await loginViaApi(ctx.app, '  SARA@Campus.EDU  ', student.password);
    expect(res.status).toBe(200);
    const body = res.body as { user: Record<string, unknown> };
    expect(Object.keys(body)).toEqual(['user']);
    expect(body.user).toEqual(student.user);
    expect(body.user.id).toMatch(UUID_V4_REGEX);
    expect(res.text).not.toContain(student.password);
    expect(res.text).not.toContain('password');

    const newSid = setCookieValue(res, 'sid');
    const newCsrf = setCookieValue(res, 'csrf');
    expect(newSid).toBeDefined();
    expect(newCsrf).toBeDefined();
    expect(newSid).toMatch(SID_TOKEN_RE);
    expect(newSid).not.toBe(student.sid);
    expect(newCsrf).not.toBe(student.csrf);
    expect(newSid).not.toContain(student.email);
    expect(newSid).not.toContain('student');
    expect(newCsrf).not.toContain(student.email);

    const sidCookie = findSetCookie(res, 'sid');
    const csrfCookie = findSetCookie(res, 'csrf');
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('SameSite=Lax');
    expect(sidCookie).toContain('Path=/');
    expect(sidCookie).toContain('Max-Age=43200');
    expect(sidCookie).not.toContain('Secure');
    expect(csrfCookie).not.toContain('HttpOnly');
    expect(csrfCookie).toContain('SameSite=Lax');
    expect(csrfCookie).toContain('Path=/');
    expect(csrfCookie).toContain('Max-Age=43200');

    // A fresh session row exists; the pre-login row is a different session (not reused).
    const ids = sessionIds(ctx);
    expect(ids).toHaveLength(2);
    expect(ids).toContain(sha256Hex(student.sid));
    expect(ids).toContain(sha256Hex(newSid!));
    const newRow = ctx.db.get<{ user_id: string; created_at: string; expires_at: string }>(
      'SELECT user_id, created_at, expires_at FROM sessions WHERE id = ?',
      sha256Hex(newSid!),
    );
    expect(newRow?.user_id).toBe(student.user.id);
    expect(newRow?.created_at).toBe(toIso(START_MS));
    expect(newRow?.expires_at).toBe(toIso(START_MS + ctx.cfg.sessionAbsoluteMs));

    // The new sid authenticates /me.
    const me = await getMe(ctx.app, newSid!);
    expect(me.status).toBe(200);
    expect((me.body as { user: { email: string } }).user.email).toBe('sara@campus.edu');
  });

  it('@R5 already-authenticated login returns 200 with the current user and creates no new session', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    expect(sessionIds(ctx)).toHaveLength(1);

    const res = await loginViaApi(ctx.app, student.email, student.password, {
      headers: { Cookie: cookieHeader({ sid: student.sid }) },
    });
    expect(res.status).toBe(200);
    expect((res.body as { user: unknown }).user).toEqual(student.user);
    expect(getSetCookies(res)).toHaveLength(0);
    expect(sessionIds(ctx)).toHaveLength(1);
    // No new login attempts recorded for the short-circuited request.
    expect(loginAttempts(ctx, 'login_fail')).toBe(0);
    expect(loginAttempts(ctx, 'login_ip')).toBe(0);

    // The existing session is untouched.
    const me = await getMe(ctx.app, student.sid);
    expect(me.status).toBe(200);
  });

  it('@R4 @R5 an admin account (seeded directly) logs in with role admin and gets a session', async () => {
    const ctx = newContext();
    const adminId = randomUUID();
    ctx.db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
      adminId,
      'مدیر سامانه',
      'admin@campus.edu',
      hashPassword('AdminPass1', 4),
      toIso(START_MS),
    );

    const res = await loginViaApi(ctx.app, 'admin@campus.edu', 'AdminPass1');
    expect(res.status).toBe(200);
    const body = res.body as { user: { id: string; email: string; role: string; name: string; createdAt: string } };
    expect(body.user).toEqual({
      id: adminId,
      name: 'مدیر سامانه',
      email: 'admin@campus.edu',
      role: 'admin',
      createdAt: toIso(START_MS),
    });
    const sid = setCookieValue(res, 'sid');
    expect(sid).toMatch(SID_TOKEN_RE);
    const me = await getMe(ctx.app, sid!);
    expect(me.status).toBe(200);
    expect((me.body as { user: { role: string } }).user.role).toBe('admin');
  });
});

describe('POST /api/auth/logout @R6', () => {
  it('@R6 logout deletes the session row, clears sid + csrf cookies, and the old cookie is rejected', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    expect(sessionIds(ctx)).toEqual([sha256Hex(student.sid)]);

    const res = await withCsrf(request(ctx.app).post('/api/auth/logout'), student.sid, student.csrf);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(Object.keys(res.body as object)).toEqual(['ok']);

    const sidCookie = findSetCookie(res, 'sid');
    const csrfCookie = findSetCookie(res, 'csrf');
    expect(sidCookie).toBeDefined();
    expect(csrfCookie).toBeDefined();
    expect(sidCookie).toMatch(/^sid=;/);
    expect(sidCookie).toContain('Max-Age=0');
    expect(sidCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('Path=/');
    expect(sidCookie).toContain('SameSite=Lax');
    expect(csrfCookie).toMatch(/^csrf=;/);
    expect(csrfCookie).toContain('Max-Age=0');
    expect(csrfCookie).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    expect(csrfCookie).not.toContain('HttpOnly');

    // Server-side session row is gone.
    expect(sessionIds(ctx)).toHaveLength(0);

    // The old sid no longer authenticates.
    const me = await getMe(ctx.app, student.sid);
    expect(me.status).toBe(401);
    expect(me.body).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });
    expect(ERROR_MESSAGES.UNAUTHENTICATED).toMatch(PERSIAN_RE);

    // Replaying logout with the old cookie is a guest request -> 401 (CSRF still valid).
    const again = await withCsrf(request(ctx.app).post('/api/auth/logout'), student.sid, student.csrf);
    expect(again.status).toBe(401);
    expect((again.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
  });

  it('@R6 logout without a session returns 401 UNAUTHENTICATED (guest)', async () => {
    const ctx = newContext();
    const res = await request(ctx.app)
      .post('/api/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', 'csrf=csrf-token-value-1234567890')
      .set('X-CSRF-Token', 'csrf-token-value-1234567890');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });
    expect(sessionIds(ctx)).toHaveLength(0);
  });

  it('@R6 an admin session can log out and its row is deleted', async () => {
    const ctx = newContext();
    const adminId = randomUUID();
    ctx.db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
      adminId,
      'مدیر سامانه',
      'admin@campus.edu',
      hashPassword('AdminPass1', 4),
      toIso(START_MS),
    );
    const login = await loginViaApi(ctx.app, 'admin@campus.edu', 'AdminPass1');
    expect(login.status).toBe(200);
    const sid = setCookieValue(login, 'sid')!;
    const csrf = setCookieValue(login, 'csrf')!;
    expect(sessionIds(ctx)).toEqual([sha256Hex(sid)]);

    const logout = await withCsrf(request(ctx.app).post('/api/auth/logout'), sid, csrf);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ ok: true });
    expect(sessionIds(ctx)).toHaveLength(0);
    const me = await getMe(ctx.app, sid);
    expect(me.status).toBe(401);
    expect((me.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
  });
});
