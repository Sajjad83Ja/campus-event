// Integration tests for DB-backed auth rate limits: email lockout + IP limit (R7; design §6).
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ERROR_MESSAGES } from '@shared/error-codes';
import {
  createAuthTestContext,
  getSetCookies,
  loginViaApi,
  ORIGIN,
  registerViaApi,
  type AuthTestContext,
} from './helpers';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const MINUTE_MS = 60_000;
const WINDOW_MS = 15 * MINUTE_MS;

const contexts: AuthTestContext[] = [];

function newContext(options: Parameters<typeof createAuthTestContext>[0] = {}): AuthTestContext {
  const ctx = createAuthTestContext(options);
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

function countAttempts(ctx: AuthTestContext, where: string, ...params: Array<string | number>): number {
  return (
    ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM login_attempts WHERE ${where}`, ...params)?.n ?? 0
  );
}

function sessionCount(ctx: AuthTestContext): number {
  return ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions')?.n ?? 0;
}

function expectRateLimited(res: request.Response, retryAfterSeconds: number): void {
  expect(res.status).toBe(429);
  expect(res.headers['retry-after']).toBe(String(retryAfterSeconds));
  expect(res.body).toEqual({
    error: {
      code: 'RATE_LIMITED',
      message: ERROR_MESSAGES.RATE_LIMITED,
      details: { retryAfterSeconds },
    },
  });
  expect(ERROR_MESSAGES.RATE_LIMITED).toMatch(PERSIAN_RE);
  expect(getSetCookies(res)).toHaveLength(0);
}

describe('auth rate limits @R7', () => {
  it('@R7 5 failed logins lock the email: the 6th with the CORRECT password returns 429 + Retry-After until the window passes', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    expect(sessionCount(ctx)).toBe(1);

    for (let i = 0; i < 5; i += 1) {
      const fail = await loginViaApi(ctx.app, student.email, 'WrongPass1');
      expect(fail.status).toBe(401);
      expect((fail.body as { error: { code: string } }).error.code).toBe('INVALID_CREDENTIALS');
    }
    expect(countAttempts(ctx, "kind = 'login_fail' AND email = ?", student.email)).toBe(5);
    expect(countAttempts(ctx, "kind = 'login_ip'")).toBe(5);

    // Locked even with the correct password (checked before password verification).
    const locked = await loginViaApi(ctx.app, student.email, student.password);
    expectRateLimited(locked, 900);
    expect(sessionCount(ctx)).toBe(1);

    // 14m59s later the oldest failure still has 1 second left in the window.
    ctx.clock.advance(WINDOW_MS - 1_000);
    const almost = await loginViaApi(ctx.app, student.email, student.password);
    expectRateLimited(almost, 1);
    expect(sessionCount(ctx)).toBe(1);

    // Exactly 15m after the failures they have left the window (`created_at > now - window`) -> allowed.
    ctx.clock.advance(1_000);
    const allowed = await loginViaApi(ctx.app, student.email, student.password);
    expect(allowed.status).toBe(200);
    expect((allowed.body as { user: { email: string } }).user.email).toBe(student.email);
    expect(sessionCount(ctx)).toBe(2);
    expect(countAttempts(ctx, "kind = 'login_fail' AND email = ?", student.email)).toBe(0);
  });

  it('@R7 unknown-email failures are recorded under the lowercased submitted email and locked out identically', async () => {
    const ctx = newContext();
    const submitted = 'Ghost@Campus.EDU';

    for (let i = 0; i < 5; i += 1) {
      const fail = await loginViaApi(ctx.app, submitted, 'WrongPass1');
      expect(fail.status).toBe(401);
      expect((fail.body as { error: { code: string } }).error.code).toBe('INVALID_CREDENTIALS');
    }
    expect(countAttempts(ctx, "kind = 'login_fail' AND email = ?", 'ghost@campus.edu')).toBe(5);
    const emails = ctx.db
      .all<{ email: string }>("SELECT DISTINCT email FROM login_attempts WHERE kind = 'login_fail'")
      .map((row) => row.email);
    expect(emails).toEqual(['ghost@campus.edu']);

    // The 6th attempt is rejected by the rate limiter (429), not by credential verification (401),
    // so unknown and known emails have the same lockout shape.
    const locked = await loginViaApi(ctx.app, submitted, 'WrongPass1');
    expectRateLimited(locked, 900);
    expect(sessionCount(ctx)).toBe(0);
  });

  it('@R7 a successful login clears that email\'s login_fail rows', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);

    for (let i = 0; i < 4; i += 1) {
      expect((await loginViaApi(ctx.app, student.email, 'WrongPass1')).status).toBe(401);
    }
    expect(countAttempts(ctx, "kind = 'login_fail' AND email = ?", student.email)).toBe(4);

    const ok = await loginViaApi(ctx.app, student.email, student.password);
    expect(ok.status).toBe(200);
    expect(countAttempts(ctx, "kind = 'login_fail' AND email = ?", student.email)).toBe(0);

    // The counter starts fresh: 4 more failures still return 401, not 429.
    for (let i = 0; i < 4; i += 1) {
      expect((await loginViaApi(ctx.app, student.email, 'WrongPass1')).status).toBe(401);
    }
    expect(countAttempts(ctx, "kind = 'login_fail' AND email = ?", student.email)).toBe(4);
  });

  it('@R7 IP limit: 20 login+register requests per IP per window -> 21st is 429 with Retry-After; another IP is unaffected; window reset', async () => {
    const ctx = newContext({ env: { TRUST_PROXY: '1' } });
    const ipA = '10.0.0.1';
    const ipB = '10.0.0.2';
    const fromA = { headers: { 'X-Forwarded-For': ipA } };
    const fromB = { headers: { 'X-Forwarded-For': ipB } };

    // 10 registrations + 10 failed logins from IP A = 20 auth requests.
    const students = [];
    for (let i = 0; i < 10; i += 1) {
      students.push(await registerViaApi(ctx.app, {}, fromA));
    }
    for (const student of students) {
      const fail = await loginViaApi(ctx.app, student.email, 'WrongPass1', fromA);
      expect(fail.status).toBe(401);
    }

    const kinds = ctx.db.all<{ kind: string; n: number }>(
      'SELECT kind, COUNT(*) AS n FROM login_attempts WHERE ip = ? GROUP BY kind ORDER BY kind',
      ipA,
    );
    expect(kinds).toEqual([
      { kind: 'login_fail', n: 10 },
      { kind: 'login_ip', n: 10 },
      { kind: 'register_ip', n: 10 },
    ]);
    const ipAuthRows = () =>
      countAttempts(ctx, "ip = ? AND kind IN ('login_ip', 'register_ip')", ipA);
    expect(ipAuthRows()).toBe(20);

    // 21st request from IP A (correct credentials) -> 429, not recorded.
    const limited = await loginViaApi(ctx.app, students[0]!.email, students[0]!.password, fromA);
    expectRateLimited(limited, 900);
    expect(ipAuthRows()).toBe(20);
    expect(countAttempts(ctx, 'ip = ?', ipA)).toBe(30);
    expect(sessionCount(ctx)).toBe(10);

    // A different IP is still allowed and records its own login_ip row.
    const otherIp = await loginViaApi(ctx.app, students[0]!.email, students[0]!.password, fromB);
    expect(otherIp.status).toBe(200);
    expect(countAttempts(ctx, "ip = ? AND kind = 'login_ip'", ipB)).toBe(1);
    expect(ipAuthRows()).toBe(20);

    // After the 15-minute window passes, IP A is allowed again (old rows stay but leave the window).
    ctx.clock.advance(WINDOW_MS + 1);
    const afterWindow = await loginViaApi(ctx.app, students[0]!.email, students[0]!.password, fromA);
    expect(afterWindow.status).toBe(200);
    expect(countAttempts(ctx, "ip = ? AND kind = 'login_ip'", ipA)).toBe(11);
  });

  it('@R7 CSRF/Origin failures and schema validation failures do not count toward rate limits', async () => {
    const ctx = newContext();
    const student = await registerViaApi(ctx.app);
    const attemptsAfterRegister = countAttempts(ctx, '1 = 1');
    expect(attemptsAfterRegister).toBe(1); // register_ip only

    // Evil Origin on login -> 403 before the auth service.
    const evil = await loginViaApi(ctx.app, student.email, student.password, { origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect((evil.body as { error: { code: string } }).error.code).toBe('CSRF_FAILED');

    // Invalid body on login -> 422 before the auth service.
    const invalid = await loginViaApi(ctx.app, 'not-an-email', '');
    expect(invalid.status).toBe(422);

    // Invalid register bodies -> 400 before the auth service.
    const unknownField = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'سارا محمدی', email: 'sara@campus.edu', password: 'Passw0rd!', role: 'admin' });
    expect(unknownField.status).toBe(400);
    const malformed = await request(ctx.app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name":');
    expect(malformed.status).toBe(400);

    expect(countAttempts(ctx, '1 = 1')).toBe(attemptsAfterRegister);
    expect(countAttempts(ctx, "kind IN ('login_fail', 'login_ip')")).toBe(0);
  });
});
