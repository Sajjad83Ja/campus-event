// Integration tests for the CSRF guard: Origin/Referer + double-submit X-CSRF-Token (R8; design §6).
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { requireAuth } from '../../../src/api/authz';
import {
  cookieHeader,
  createAuthTestContext,
  findSetCookie,
  getMe,
  getSetCookies,
  loginViaApi,
  ORIGIN,
  registerViaApi,
  withCsrf,
  type AuthTestContext,
} from './helpers';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const EVIL = 'https://evil.example';
const PROBE_CSRF = 'probe-csrf-token-1234567890';

const contexts: AuthTestContext[] = [];

function newContext(): AuthTestContext {
  const ctx = createAuthTestContext({
    extraMount: (api) => {
      api.post('/probe', requireAuth, (_req, res) => {
        res.status(200).json({ ok: true });
      });
    },
  });
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

function sessionCount(ctx: AuthTestContext): number {
  return ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')?.n ?? 0;
}

function attemptCount(ctx: AuthTestContext): number {
  return ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM login_attempts')?.n ?? 0;
}

function expectCsrfFailed(res: request.Response): void {
  expect(res.status).toBe(403);
  expect(res.body).toEqual({
    error: { code: 'CSRF_FAILED', message: ERROR_MESSAGES.CSRF_FAILED },
  });
  expect(ERROR_MESSAGES.CSRF_FAILED).toMatch(PERSIAN_RE);
  expect(getSetCookies(res)).toHaveLength(0);
}

describe('CSRF guard @R8', () => {
  it('@R8 state-changing request without Origin/Referer is rejected 403 CSRF_FAILED and changes no state', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    expect(sessionCount(ctx)).toBe(1);

    // Logout with a valid session + matching token, but no Origin and no Referer.
    const logout = await withCsrf(request(ctx.app).post('/api/auth/logout'), student.sid, student.csrf, {
      origin: null,
    });
    expectCsrfFailed(logout);
    expect(sessionCount(ctx)).toBe(1);
    expect((await getMe(ctx.app, student.sid)).status).toBe(200);

    // Same on a generic protected route.
    const probe = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: null,
    });
    expectCsrfFailed(probe);
    expect(sessionCount(ctx)).toBe(1);
  });

  it('@R8 wrong Origin is rejected 403 CSRF_FAILED even with a valid token', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    for (const origin of [EVIL, 'http://localhost:5174', 'null']) {
      const logout = await withCsrf(request(ctx.app).post('/api/auth/logout'), student.sid, student.csrf, {
        origin,
      });
      expectCsrfFailed(logout);
    }
    const probe = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: EVIL,
    });
    expectCsrfFailed(probe);
    expect(sessionCount(ctx)).toBe(1);
    expect((await getMe(ctx.app, student.sid)).status).toBe(200);
  });

  it('@R8 matching Origin but missing or mismatched X-CSRF-Token is rejected 403', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    // Missing header.
    const noHeader = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      csrfHeader: null,
    });
    expectCsrfFailed(noHeader);

    // Mismatched header.
    const wrongHeader = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      csrfHeader: 'definitely-not-the-cookie-value',
    });
    expectCsrfFailed(wrongHeader);

    // Header present but csrf cookie missing.
    const noCookie = await request(ctx.app)
      .post('/api/probe')
      .set('Origin', ORIGIN)
      .set('Cookie', cookieHeader({ sid: student.sid }))
      .set('X-CSRF-Token', student.csrf);
    expectCsrfFailed(noCookie);

    // Cookie and header both present but different values.
    const cookieMismatch = await request(ctx.app)
      .post('/api/probe')
      .set('Origin', ORIGIN)
      .set('Cookie', cookieHeader({ sid: student.sid, csrf: 'cookie-value-aaaa' }))
      .set('X-CSRF-Token', 'header-value-bbbb');
    expectCsrfFailed(cookieMismatch);

    // No state changed by any rejected request.
    expect(sessionCount(ctx)).toBe(1);
    expect((await getMe(ctx.app, student.sid)).status).toBe(200);
  });

  it('@R8 Origin (or Referer fallback) + matching X-CSRF-Token passes; Referer must match on an origin boundary', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    // Origin + matching header/cookie.
    const ok = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });

    // Trailing slash on Origin is normalised.
    const trailingSlash = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: `${ORIGIN}/`,
    });
    expect(trailingSlash.status).toBe(200);

    // No Origin, matching Referer under APP_ORIGIN.
    const refererOk = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: null,
    }).set('Referer', `${ORIGIN}/events/abc`);
    expect(refererOk.status).toBe(200);

    // No Origin, Referer equals the origin exactly.
    const refererExact = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: null,
    }).set('Referer', ORIGIN);
    expect(refererExact.status).toBe(200);

    // Prefix attack: origin-looking Referer on a different host is rejected.
    const refererEvil = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: null,
    }).set('Referer', `${ORIGIN}.evil.example/events`);
    expectCsrfFailed(refererEvil);

    // Referer on a different origin is rejected.
    const refererOther = await withCsrf(request(ctx.app).post('/api/probe'), student.sid, student.csrf, {
      origin: null,
    }).set('Referer', 'https://evil.example/events');
    expectCsrfFailed(refererOther);

    // Logout with everything correct passes and deletes the session.
    const logout = await withCsrf(request(ctx.app).post('/api/auth/logout'), student.sid, student.csrf);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ ok: true });
    expect(sessionCount(ctx)).toBe(0);
  });

  it('@R8 login/register are exempt from the token check but a mismatched Origin is still rejected', async () => {
    const ctx = newContext();
    const base = { name: 'سارا محمدی', email: 'sara@campus.edu', password: 'Passw0rd!' };

    // Register with no Origin and no X-CSRF-Token works.
    const reg = await request(ctx.app).post('/api/auth/register').send(base);
    expect(reg.status).toBe(201);
    expect(findSetCookie(reg, 'sid')).toBeDefined();

    // Login with no Origin and no X-CSRF-Token works.
    const login = await loginViaApi(ctx.app, base.email, base.password, { origin: null });
    expect(login.status).toBe(200);
    expect((login.body as { user: { email: string } }).user.email).toBe('sara@campus.edu');
    const sessionsAfterLogin = sessionCount(ctx);
    const attemptsAfterLogin = attemptCount(ctx);

    // Login with matching Origin but no/garbage X-CSRF-Token still works (header exempt).
    const loginNoToken = await loginViaApi(ctx.app, base.email, base.password, {
      headers: { 'X-CSRF-Token': 'garbage-token' },
    });
    expect(loginNoToken.status).toBe(200);

    // Login with a mismatched Origin is rejected (login CSRF) and records nothing.
    const evilLogin = await loginViaApi(ctx.app, base.email, base.password, { origin: EVIL });
    expectCsrfFailed(evilLogin);
    expect(sessionCount(ctx)).toBe(sessionsAfterLogin + 1); // only loginNoToken's session was added
    expect(attemptCount(ctx)).toBe(attemptsAfterLogin + 1); // only loginNoToken's login_ip was added

    // Register with a mismatched Origin is rejected and creates no account.
    const evilRegister = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', EVIL)
      .send({ name: 'علی کریمی', email: 'ali@campus.edu', password: 'Passw0rd!' });
    expectCsrfFailed(evilRegister);
    const ali = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users WHERE email = ?', 'ali@campus.edu');
    expect(ali?.n).toBe(0);
  });

  it('@R8 safe methods pass; CSRF is enforced before auth', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    // GET with a bad Origin passes the CSRF guard (auth still applies).
    const getMeEvil = await getMe(ctx.app, student.sid, { Origin: EVIL });
    expect(getMeEvil.status).toBe(200);

    // GET without Origin or token: 401 UNAUTHENTICATED, not CSRF_FAILED.
    const getMeNoCookie = await getMe(ctx.app, null);
    expect(getMeNoCookie.status).toBe(401);
    expect((getMeNoCookie.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    // HEAD (safe) on /me: auth applies, CSRF does not (no 403 CSRF_FAILED).
    const head = await request(ctx.app).head('/api/auth/me');
    expect(head.status).toBe(401);

    // OPTIONS is not rejected by the CSRF guard.
    const options = await request(ctx.app).options('/api/probe');
    expect(options.status).not.toBe(403);

    // CSRF runs before auth: bad Origin without a session -> 403 CSRF_FAILED (not 401).
    const probeNoSessionNoOrigin = await request(ctx.app).post('/api/probe').send({});
    expectCsrfFailed(probeNoSessionNoOrigin);

    const logoutNoSessionNoOrigin = await request(ctx.app).post('/api/auth/logout');
    expectCsrfFailed(logoutNoSessionNoOrigin);

    // With valid CSRF but no session -> 401 UNAUTHENTICATED.
    const probeNoSession = await request(ctx.app)
      .post('/api/probe')
      .set('Origin', ORIGIN)
      .set('Cookie', cookieHeader({ csrf: PROBE_CSRF }))
      .set('X-CSRF-Token', PROBE_CSRF);
    expect(probeNoSession.status).toBe(401);
    expect((probeNoSession.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    const logoutNoSession = await request(ctx.app)
      .post('/api/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookieHeader({ csrf: PROBE_CSRF }))
      .set('X-CSRF-Token', PROBE_CSRF);
    expect(logoutNoSession.status).toBe(401);
    expect((logoutNoSession.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    // A fresh login response still carries the rotated csrf cookie (readable by JS).
    const login = await loginViaApi(ctx.app, student.email, student.password);
    const csrfCookie = findSetCookie(login, 'csrf');
    expect(csrfCookie).toBeDefined();
    expect(csrfCookie).not.toContain('HttpOnly');
  });
});
