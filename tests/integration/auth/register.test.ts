// Integration tests for POST /api/auth/register (R1, R2, R3, R44; design §6).
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { UUID_V4_REGEX } from '@shared/constants';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { DUMMY_HASH, dummyVerify, hashPassword, verifyPassword } from '../../../src/api/auth/passwords';
import { sha256Hex } from '../../../src/api/lib/ids';
import { toIso } from '../../../src/api/lib/time';
import {
  createAuthTestContext,
  findSetCookie,
  getSetCookies,
  ORIGIN,
  setCookieValue,
  START_MS,
  type AuthTestContext,
} from './helpers';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const SID_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes base64url = 256 bits

const contexts: AuthTestContext[] = [];

function newContext(options: Parameters<typeof createAuthTestContext>[0] = {}): AuthTestContext {
  const ctx = createAuthTestContext(options);
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

interface UserDbRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: string;
  created_at: string;
}

interface SessionDbRow {
  id: string;
  user_id: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
}

function countUsers(ctx: AuthTestContext): number {
  const row = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users');
  return row?.n ?? 0;
}

describe('POST /api/auth/register @R1 @R2 @R3', () => {
  it('@R1 @R5 valid register returns 201 with the student profile, sets sid + csrf cookies, stores only a bcrypt hash', async () => {
    const ctx = newContext();
    const res = await request(ctx.app).post('/api/auth/register').set('Origin', ORIGIN).send({
      name: '  سارا محمدی  ',
      email: '  Sara@Campus.EDU ',
      password: 'Passw0rd!',
    });

    expect(res.status).toBe(201);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const body = res.body as { user: Record<string, unknown> };
    expect(Object.keys(body)).toEqual(['user']);
    expect(Object.keys(body.user).sort()).toEqual(['createdAt', 'email', 'id', 'name', 'role']);
    expect(body.user.id).toMatch(UUID_V4_REGEX);
    expect(body.user.name).toBe('سارا محمدی');
    expect(body.user.email).toBe('sara@campus.edu');
    expect(body.user.role).toBe('student');
    expect(body.user.createdAt).toBe(toIso(START_MS));
    // Never echo the password or its hash.
    expect(res.text).not.toContain('Passw0rd!');
    expect(res.text).not.toContain('password');
    expect(res.text).not.toMatch(/\$2[aby]\$/);

    // Session cookie: HttpOnly; SameSite=Lax; Path=/; no Secure in non-production; Max-Age = 12h.
    const sidCookie = findSetCookie(res, 'sid');
    const csrfCookie = findSetCookie(res, 'csrf');
    expect(sidCookie).toBeDefined();
    expect(csrfCookie).toBeDefined();
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('SameSite=Lax');
    expect(sidCookie).toContain('Path=/');
    expect(sidCookie).toContain('Max-Age=43200');
    expect(sidCookie).not.toContain('Secure');
    expect(sidCookie).not.toContain('Domain=');
    expect(csrfCookie).not.toContain('HttpOnly');
    expect(csrfCookie).toContain('SameSite=Lax');
    expect(csrfCookie).toContain('Path=/');
    expect(csrfCookie).toContain('Max-Age=43200');
    expect(csrfCookie).not.toContain('Secure');
    expect(csrfCookie).not.toContain('Domain=');
    const sid = setCookieValue(res, 'sid');
    const csrf = setCookieValue(res, 'csrf');
    expect(sid).toMatch(SID_TOKEN_RE);
    expect(csrf?.length).toBeGreaterThanOrEqual(16);
    expect(sidCookie).not.toContain('sara@campus.edu');

    // DB: role hard-coded student, bcrypt hash (test rounds = 4), plaintext never stored.
    const user = ctx.db.get<UserDbRow>(
      'SELECT id, name, email, password_hash, role, created_at FROM users WHERE email = ?',
      'sara@campus.edu',
    );
    if (!user) throw new Error('user row missing');
    expect(user.id).toBe(body.user.id);
    expect(user.role).toBe('student');
    expect(user.name).toBe('سارا محمدی');
    expect(user.password_hash.startsWith('$2b$04$')).toBe(true);
    expect(user.password_hash).not.toContain('Passw0rd!');
    expect(verifyPassword('Passw0rd!', user.password_hash)).toBe(true);
    expect(verifyPassword('WrongPass1', user.password_hash)).toBe(false);

    // Session row stores sha256(sid), not the raw token; expiry = now + 12h.
    const sessions = ctx.db.all<SessionDbRow>('SELECT id, user_id, created_at, last_seen_at, expires_at FROM sessions');
    expect(sessions).toHaveLength(1);
    const session = sessions[0]!;
    expect(session.id).toBe(sha256Hex(sid!));
    expect(session.id).not.toBe(sid);
    expect(session.user_id).toBe(user.id);
    expect(session.created_at).toBe(toIso(START_MS));
    expect(session.last_seen_at).toBe(toIso(START_MS));
    expect(session.expires_at).toBe(toIso(START_MS + ctx.cfg.sessionAbsoluteMs));
  });

  it('@R1 password hashing defaults to bcrypt cost 12 ($2b$12$) and DUMMY_HASH is a fixed cost-12 hash', async () => {
    const hash = hashPassword('Passw0rd!');
    expect(hash.startsWith('$2b$12$')).toBe(true);
    expect(hash).toHaveLength(60);
    expect(verifyPassword('Passw0rd!', hash)).toBe(true);
    expect(verifyPassword('WrongPass1', hash)).toBe(false);
    expect(verifyPassword('Passw0rd!', 'not-a-hash')).toBe(false);

    expect(DUMMY_HASH.startsWith('$2b$12$')).toBe(true);
    expect(DUMMY_HASH).toHaveLength(60);
    expect(dummyVerify('anything')).toBe(false);
    expect(dummyVerify('')).toBe(false);

    // The router default (no bcryptRounds option) also produces $2b$12$ hashes.
    const ctx = newContext({ bcryptRounds: 'default' });
    const res = await request(ctx.app).post('/api/auth/register').send({
      name: 'مریم رضایی',
      email: 'maryam@campus.edu',
      password: 'Passw0rd!',
    });
    expect(res.status).toBe(201);
    const row = ctx.db.get<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE email = ?',
      'maryam@campus.edu',
    );
    if (!row) throw new Error('user row missing');
    expect(row.password_hash.startsWith('$2b$12$')).toBe(true);
    expect(verifyPassword('Passw0rd!', row.password_hash)).toBe(true);
  });

  it('@R5 in production the sid and csrf cookies carry the Secure flag', async () => {
    const ctx = newContext({ env: { NODE_ENV: 'production', APP_ORIGIN: 'http://localhost:3001' } });
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', 'http://localhost:3001')
      .send({ name: 'سارا محمدی', email: 'prod@campus.edu', password: 'Passw0rd!' });
    expect(res.status).toBe(201);
    const sidCookie = findSetCookie(res, 'sid');
    const csrfCookie = findSetCookie(res, 'csrf');
    expect(sidCookie).toContain('Secure');
    expect(sidCookie).toContain('HttpOnly');
    expect(sidCookie).toContain('SameSite=Lax');
    expect(sidCookie).toContain('Path=/');
    expect(csrfCookie).toContain('Secure');
    expect(csrfCookie).not.toContain('HttpOnly');
  });

  it('@R2 duplicate email (case-insensitive, trimmed) returns 409 EMAIL_TAKEN and creates no second account', async () => {
    const ctx = newContext();
    const first = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'سارا محمدی', email: 'sara@campus.edu', password: 'Passw0rd!' });
    expect(first.status).toBe(201);

    const dup = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'سارا دیگر', email: '  SARA@Campus.EDU  ', password: 'OtherPass1' });
    expect(dup.status).toBe(409);
    expect(dup.body).toEqual({
      error: { code: 'EMAIL_TAKEN', message: ERROR_MESSAGES.EMAIL_TAKEN },
    });
    expect(ERROR_MESSAGES.EMAIL_TAKEN).toMatch(PERSIAN_RE);
    expect(getSetCookies(dup)).toHaveLength(0);
    expect(countUsers(ctx)).toBe(1);
    const sessions = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions');
    expect(sessions?.n).toBe(1);
  });

  it('@R2 invalid name/email/password returns 422 with Persian field errors and creates no account', async () => {
    const ctx = newContext();
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'س', email: 'not-an-email', password: 'short' });
    expect(res.status).toBe(422);
    const body = res.body as {
      error: { code: string; message: string; fields: Array<{ field: string; message: string }> };
    };
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
    expect(body.error.fields.map((entry) => entry.field).sort()).toEqual(['email', 'name', 'password']);
    for (const entry of body.error.fields) {
      expect(entry.message, entry.field).toMatch(PERSIAN_RE);
    }
    expect(res.text).not.toContain('not-an-email');
    expect(res.text).not.toContain('short');
    expect(getSetCookies(res)).toHaveLength(0);
    expect(countUsers(ctx)).toBe(0);

    // Password needs at least one letter and one digit.
    const noDigit = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'سارا محمدی', email: 'sara@campus.edu', password: 'abcdefgh' });
    expect(noDigit.status).toBe(422);
    const noDigitBody = noDigit.body as {
      error: { code: string; fields: Array<{ field: string; message: string }> };
    };
    expect(noDigitBody.error.code).toBe('VALIDATION_FAILED');
    expect(noDigitBody.error.fields).toEqual([{ field: 'password', message: expect.stringMatching(PERSIAN_RE) }]);
    expect(countUsers(ctx)).toBe(0);
  });

  it('@R3 unknown fields (role, isAdmin) are rejected with 400 VALIDATION_FAILED and never escalate role', async () => {
    const ctx = newContext();
    const base = { name: 'سارا محمدی', email: 'sara@campus.edu', password: 'Passw0rd!' };

    const withRole = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ ...base, role: 'admin' });
    expect(withRole.status).toBe(400);
    const roleBody = withRole.body as {
      error: { code: string; message: string; fields: Array<{ field: string; message: string }> };
    };
    expect(roleBody.error.code).toBe('VALIDATION_FAILED');
    expect(roleBody.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
    expect(roleBody.error.fields).toEqual([{ field: 'role', message: expect.stringMatching(PERSIAN_RE) }]);
    expect(countUsers(ctx)).toBe(0);

    const withIsAdmin = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ ...base, isAdmin: true });
    expect(withIsAdmin.status).toBe(400);
    expect((withIsAdmin.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
    expect(countUsers(ctx)).toBe(0);

    // A normal registration always gets role student.
    const ok = await request(ctx.app).post('/api/auth/register').set('Origin', ORIGIN).send(base);
    expect(ok.status).toBe(201);
    expect((ok.body as { user: { role: string } }).user.role).toBe('student');
    const row = ctx.db.get<{ role: string }>('SELECT role FROM users WHERE email = ?', 'sara@campus.edu');
    expect(row?.role).toBe('student');
    const admins = ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
    expect(admins?.n).toBe(0);
  });

  it('@R44 malformed JSON body returns 400 VALIDATION_FAILED', async () => {
    const ctx = newContext();
    const res = await request(ctx.app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name": "سارا", "email":');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const body = res.body as { error: { code: string; message: string } };
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
    expect(res.text).not.toMatch(/SyntaxError|JSON at position|at JSON\.parse/);
    expect(countUsers(ctx)).toBe(0);
  });

  it('@R3 register while authenticated behaves as public: creates the account and a new session without logging the first user out', async () => {
    const ctx = newContext();
    const first = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'سارا محمدی', email: 'sara@campus.edu', password: 'Passw0rd!' });
    expect(first.status).toBe(201);
    const sid1 = setCookieValue(first, 'sid');

    const second = await request(ctx.app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .set('Cookie', `sid=${sid1}`)
      .send({ name: 'علی کریمی', email: 'ali@campus.edu', password: 'Passw0rd!' });
    expect(second.status).toBe(201);
    const sid2 = setCookieValue(second, 'sid');
    expect(sid2).toBeDefined();
    expect(sid2).not.toBe(sid1);
    expect((second.body as { user: { role: string } }).user.role).toBe('student');
    expect(countUsers(ctx)).toBe(2);
    const sessions = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sessions');
    expect(sessions?.n).toBe(2);

    // The first session is still valid (no implicit logout).
    const me = await request(ctx.app).get('/api/auth/me').set('Cookie', `sid=${sid1}`);
    expect(me.status).toBe(200);
    expect((me.body as { user: { email: string } }).user.email).toBe('sara@campus.edu');
  });
});
