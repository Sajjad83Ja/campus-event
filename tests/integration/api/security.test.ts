// Integration tests for the final C3 wiring: security headers on 200/4xx/500, HSTS in
// production, CSRF through the full app, error envelope shape across codes, log redaction,
// and production SPA serving (static + index fallback + traversal + missing dist) (@R44 @R45
// @R47 @R48). All requests go through the real `createApp` assembly.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Router } from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { ERROR_MESSAGES, type ErrorCode } from '@shared/error-codes';
import { createApp } from '../../../src/api/app';
import { loadConfig, type Config } from '../../../src/api/config';
import { createLogger, REDACTED } from '../../../src/api/lib/logger';
import { CSP_POLICY, HSTS_VALUE, PERMISSIONS_POLICY } from '../../../src/api/middleware/security-headers';
import { ORIGIN, registerViaApi, withCsrf } from '../auth/helpers';

const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const PERSIAN_RE = /[\u0600-\u06FF]/;
const SPA_INDEX = '<!doctype html><html lang="fa" dir="rtl"><body><div id="root">SPA-FIXTURE-INDEX</div></body></html>';
const SPA_ASSET = "console.log('SPA-FIXTURE-ASSET');\n";
const SPA_SECRET = 'campus-event-spa-secret-fixture';

const silentLogger = createLogger({ write: () => {} });

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function testConfig(overrides: NodeJS.ProcessEnv = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    APP_ORIGIN: ORIGIN,
    ...overrides,
  });
}

function productionConfig(overrides: NodeJS.ProcessEnv = {}): Config {
  return loadConfig({
    NODE_ENV: 'production',
    DATABASE_PATH: ':memory:',
    APP_ORIGIN: ORIGIN,
    ...overrides,
  });
}

interface ErrorBody {
  error: {
    code: string;
    message: string;
    fields?: Array<{ field: string; message: string }>;
    details?: { retryAfterSeconds?: number; [key: string]: unknown };
  };
}

function expectSecurityHeaders(
  res: request.Response,
  options: { production?: boolean; api?: boolean } = {},
): void {
  const production = options.production ?? false;
  const api = options.api ?? true;
  expect(res.headers['content-security-policy']).toBe(EXPECTED_CSP);
  expect(res.headers['content-security-policy']).toBe(CSP_POLICY);
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.headers['x-frame-options']).toBe('DENY');
  expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(res.headers['permissions-policy']).toBe(PERMISSIONS_POLICY);
  expect(res.headers['x-powered-by']).toBeUndefined();
  if (api) {
    expect(res.headers['cache-control']).toBe('no-store');
  } else {
    expect(res.headers['cache-control']).not.toBe('no-store');
  }
  if (production) {
    expect(res.headers['strict-transport-security']).toBe(HSTS_VALUE);
  } else {
    expect(res.headers['strict-transport-security']).toBeUndefined();
  }
}

function expectEnvelope(
  res: request.Response,
  status: number,
  code: ErrorCode,
  options: { fields?: boolean } = {},
): ErrorBody {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  const body = res.body as ErrorBody;
  expect(Object.keys(body)).toEqual(['error']);
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_MESSAGES[code]);
  expect(body.error.message).toMatch(PERSIAN_RE);
  if (options.fields) {
    expect(Array.isArray(body.error.fields)).toBe(true);
    expect(body.error.fields!.length).toBeGreaterThan(0);
    for (const field of body.error.fields!) {
      expect(field.field.length).toBeGreaterThan(0);
      expect(field.message).toMatch(PERSIAN_RE);
    }
  } else if (code !== 'RATE_LIMITED') {
    expect(body.error.fields).toBeUndefined();
  }
  expectSecurityHeaders(res);
  return body;
}

// --- Security headers @R48 ---

describe('security headers @R48', () => {
  it('@R48 headers on 200, 401, 404 and 500 responses; HSTS only in production', async () => {
    const boom = {
      logger: silentLogger,
      mount: (api: Router) => {
        api.get('/boom', () => {
          throw new Error('boom-internal-secret');
        });
      },
    };

    const dev = createApp(testConfig(), boom);
    const health = await request(dev).get('/api/health');
    expect(health.status).toBe(200);
    expectSecurityHeaders(health);

    const unauth = await request(dev).get('/api/orders');
    expect(unauth.status).toBe(401);
    expectSecurityHeaders(unauth);

    const missing = await request(dev).get('/api/nope');
    expect(missing.status).toBe(404);
    expectSecurityHeaders(missing);

    const failure = await request(dev).get('/api/boom');
    expect(failure.status).toBe(500);
    expectSecurityHeaders(failure);

    const prod = createApp(productionConfig(), boom);
    const prodOk = await request(prod).get('/api/health');
    expect(prodOk.status).toBe(200);
    expectSecurityHeaders(prodOk, { production: true });

    const prodMissing = await request(prod).get('/api/nope');
    expect(prodMissing.status).toBe(404);
    expectSecurityHeaders(prodMissing, { production: true });

    const prodFailure = await request(prod).get('/api/boom');
    expect(prodFailure.status).toBe(500);
    expectSecurityHeaders(prodFailure, { production: true });
  });
});

// --- Error envelope + CSRF @R44 @R45 ---

describe('error envelope across codes @R44 @R45', () => {
  it('@R44 @R45 returns { error: { code, message } } with Persian messages for 400/401/403/404/409/422/429/500', async () => {
    const app = createApp(testConfig({ LOGIN_MAX_FAILS: '2' }), {
      logger: silentLogger,
      mount: (api) => {
        api.get('/boom', () => {
          throw new Error('boom-internal-secret');
        });
      },
    });

    // 400: strict body rejects unknown keys (mass assignment blocked).
    const massAssign = await request(app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({
        name: 'سارا محمدی',
        email: `mass-${randomUUID()}@campus.edu`,
        password: 'Passw0rd!',
        role: 'admin',
      });
    const bad400 = expectEnvelope(massAssign, 400, 'VALIDATION_FAILED', { fields: true });
    expect(bad400.error.fields).toEqual([{ field: 'role', message: expect.stringMatching(PERSIAN_RE) }]);
    expect(massAssign.text).not.toMatch(/unrecognized|admin/i);

    // 422: invalid field values with a field-level Persian list.
    const invalid = await request(app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: 'س', email: 'not-an-email', password: 'short' });
    const bad422 = expectEnvelope(invalid, 422, 'VALIDATION_FAILED', { fields: true });
    expect(bad422.error.fields!.map((entry) => entry.field).sort()).toEqual(['email', 'name', 'password']);

    // 409: duplicate email.
    const student = await registerViaApi(app);
    const duplicate = await request(app)
      .post('/api/auth/register')
      .set('Origin', ORIGIN)
      .send({ name: student.name, email: student.email, password: student.password });
    expectEnvelope(duplicate, 409, 'EMAIL_TAKEN');

    // 401: protected route without a session.
    const unauth = await request(app).get('/api/orders');
    const body401 = expectEnvelope(unauth, 401, 'UNAUTHENTICATED');
    expect(body401.error.fields).toBeUndefined();

    // 403 CSRF: mutating request without Origin/token through the full app.
    const csrf = await request(app).post('/api/holds').send({ eventId: randomUUID(), seatIds: [] });
    expectEnvelope(csrf, 403, 'CSRF_FAILED');

    // 403 FORBIDDEN: student hitting an admin route (GET is CSRF-safe).
    const adminRoute = await withCsrf(request(app).get('/api/admin/events'), student.sid, student.csrf);
    expectEnvelope(adminRoute, 403, 'FORBIDDEN');

    // 404: unknown API route.
    const missing = await request(app).get('/api/nope');
    expectEnvelope(missing, 404, 'NOT_FOUND');

    // 429: email lockout after LOGIN_MAX_FAILS=2 failures; Retry-After is set.
    const lockedEmail = 'locked@campus.edu';
    const first = await request(app)
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: lockedEmail, password: 'WrongPass1!' });
    expectEnvelope(first, 401, 'INVALID_CREDENTIALS');
    const second = await request(app)
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: lockedEmail, password: 'WrongPass1!' });
    expectEnvelope(second, 401, 'INVALID_CREDENTIALS');
    const limited = await request(app)
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: lockedEmail, password: 'WrongPass1!' });
    const body429 = expectEnvelope(limited, 429, 'RATE_LIMITED');
    expect(limited.headers['retry-after']).toMatch(/^\d+$/);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(typeof body429.error.details?.retryAfterSeconds).toBe('number');
    expect(body429.error.details?.retryAfterSeconds).toBeGreaterThan(0);

    // 500: generic Persian envelope, no stack or internal detail leaked.
    const failure = await request(app).get('/api/boom');
    const body500 = expectEnvelope(failure, 500, 'INTERNAL_ERROR');
    expect(body500).toEqual({ error: { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR } });
    expect(failure.text).not.toContain('boom-internal-secret');
    expect(failure.text).not.toMatch(/\.ts\b|\bat \w|stack/i);
  });

  it('@R44 @R45 CSRF blocks state-changing requests through the full app with 403 CSRF_FAILED', async () => {
    const app = createApp(testConfig(), { logger: silentLogger });
    const student = await registerViaApi(app);
    const body = { eventId: randomUUID(), seatIds: [] };

    const noOrigin = await request(app).post('/api/holds').send(body);
    expectEnvelope(noOrigin, 403, 'CSRF_FAILED');

    const badOrigin = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf, {
      origin: 'http://evil.example',
    }).send(body);
    expectEnvelope(badOrigin, 403, 'CSRF_FAILED');

    const missingOrigin = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf, {
      origin: null,
    }).send(body);
    expectEnvelope(missingOrigin, 403, 'CSRF_FAILED');

    const missingToken = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf, {
      csrfHeader: null,
    }).send(body);
    expectEnvelope(missingToken, 403, 'CSRF_FAILED');

    const wrongToken = await withCsrf(request(app).post('/api/holds'), student.sid, student.csrf, {
      csrfHeader: 'not-the-cookie-token',
    }).send(body);
    expectEnvelope(wrongToken, 403, 'CSRF_FAILED');

    // Authenticated logout is also CSRF-protected.
    const logout = await request(app).post('/api/auth/logout').set('Cookie', `sid=${student.sid}`);
    expectEnvelope(logout, 403, 'CSRF_FAILED');
  });
});

// --- Log redaction @R47 ---

describe('log redaction @R47', () => {
  it('@R47 logs never contain passwords, session tokens, PAN, expiry or CVV on a 500 and request body', async () => {
    const logs: string[] = [];
    const logger = createLogger({ write: (line) => logs.push(line) });
    const app = createApp(testConfig(), {
      logger,
      mount: (api) => {
        api.post('/boom-secret', (req) => {
          const cause = req.body as Record<string, unknown>;
          throw new Error(
            'payment failure password=LeakPw!23 token=LeakToken123 4111 1111 1111 1111',
            { cause },
          );
        });
      },
    });

    const student = await registerViaApi(app, { password: 'RegPassw0rd!X' });
    const sensitiveBody = {
      password: 'BodyPassw0rd!Y',
      cardNumber: '4111 1111 1111 1111',
      expiry: '08/29',
      cvv2: '8642',
      token: 'tok_live_redaction_check',
      cardholderName: 'سارا محمدی',
    };
    const res = await withCsrf(request(app).post('/api/boom-secret'), student.sid, student.csrf).send(
      sensitiveBody,
    );
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR } });
    for (const secret of [
      'RegPassw0rd!X',
      'BodyPassw0rd!Y',
      '4111 1111 1111 1111',
      '08/29',
      'tok_live_redaction_check',
      'LeakPw!23',
      'LeakToken123',
      'سارا محمدی',
      student.sid,
      student.csrf,
    ]) {
      expect(res.text, `response leaked ${secret}`).not.toContain(secret);
    }
    expect(res.text).not.toMatch(/\.ts\b|\bat \w|stack/i);

    expect(logs.length).toBeGreaterThan(0);
    const joined = logs.join('\n');
    expect(joined).toContain(REDACTED);
    for (const secret of [
      'RegPassw0rd!X',
      'BodyPassw0rd!Y',
      '4111 1111 1111 1111',
      '08/29',
      'tok_live_redaction_check',
      'LeakPw!23',
      'LeakToken123',
      'سارا محمدی',
      student.sid,
      student.csrf,
    ]) {
      expect(joined, `log leaked ${secret}`).not.toContain(secret);
    }

    const errorEntry = logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((entry) => entry.level === 'error');
    expect(errorEntry).toBeDefined();
    expect(errorEntry?.code).toBe('INTERNAL_ERROR');
    const loggedError = errorEntry?.error as Record<string, unknown>;
    expect(loggedError.message).toContain(REDACTED);
    const cause = loggedError.cause as Record<string, unknown>;
    for (const key of ['password', 'cardNumber', 'expiry', 'cvv2', 'token', 'cardholderName']) {
      expect(cause[key], key).toBe(REDACTED);
    }
  });
});

// --- Production SPA serving @R48 ---

interface SpaFixture {
  root: string;
  dist: string;
}

function makeSpaFixture(): SpaFixture {
  const root = mkdtempSync(join(tmpdir(), 'campus-event-spa-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), SPA_INDEX);
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), SPA_ASSET);
  // A file outside dist that traversal attempts would try to reach.
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: SPA_SECRET, scripts: { dev: 'vite' }, devDependencies: { vitest: 'x' } }),
  );
  return { root, dist };
}

describe('production SPA serving @R48', () => {
  it('@R48 serves index.html, static assets and API JSON on one origin with CSP and HSTS', async () => {
    const fixture = makeSpaFixture();
    const app = createApp(productionConfig(), { webDistDir: fixture.dist, logger: silentLogger });

    const root = await request(app).get('/');
    expect(root.status).toBe(200);
    expect(root.headers['content-type']).toMatch(/^text\/html/);
    expect(root.text).toContain('SPA-FIXTURE-INDEX');
    expect(root.headers['cache-control']).toBe('no-cache');
    expectSecurityHeaders(root, { production: true, api: false });

    const clientRoute = await request(app).get('/events/xyz');
    expect(clientRoute.status).toBe(200);
    expect(clientRoute.headers['content-type']).toMatch(/^text\/html/);
    expect(clientRoute.text).toContain('SPA-FIXTURE-INDEX');
    expectSecurityHeaders(clientRoute, { production: true, api: false });

    const head = await request(app).head('/');
    expect(head.status).toBe(200);
    expectSecurityHeaders(head, { production: true, api: false });

    const asset = await request(app).get('/assets/app-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['content-type']).toMatch(/javascript/);
    expect(asset.text).toContain('SPA-FIXTURE-ASSET');
    expect(asset.headers['cache-control']).toContain('max-age=31536000');
    expect(asset.headers['cache-control']).toContain('immutable');
    expectSecurityHeaders(asset, { production: true, api: false });

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.headers['content-type']).toMatch(/^application\/json/);
    expect((health.body as { status: string }).status).toBe('ok');
    expectSecurityHeaders(health, { production: true });

    const unknownApiGet = await request(app).get('/api/nope');
    expect(unknownApiGet.status).toBe(404);
    expect(unknownApiGet.headers['content-type']).toMatch(/^application\/json/);
    expect(unknownApiGet.text).not.toMatch(/<html|<!doctype/i);
    expect((unknownApiGet.body as ErrorBody).error.code).toBe('NOT_FOUND');
    expectSecurityHeaders(unknownApiGet, { production: true });

    const unknownApiPost = await withCsrf(
      request(app).post('/api/nope'),
      'unused-sid',
      'csrf-token-for-unknown-post',
    );
    expect(unknownApiPost.status).toBe(404);
    expect(unknownApiPost.headers['content-type']).toMatch(/^application\/json/);
    expect(unknownApiPost.text).not.toMatch(/<html|<!doctype/i);
    expect((unknownApiPost.body as ErrorBody).error.code).toBe('NOT_FOUND');
    expectSecurityHeaders(unknownApiPost, { production: true });

    // Non-GET non-/api is never SPA HTML.
    const nonGet = await withCsrf(
      request(app).post('/events/xyz'),
      'unused-sid',
      'csrf-token-for-unknown-post',
    );
    expect(nonGet.status).toBe(404);
    expect(nonGet.headers['content-type']).toMatch(/^application\/json/);
    expect(nonGet.text).not.toContain('SPA-FIXTURE-INDEX');
    expect((nonGet.body as ErrorBody).error.code).toBe('NOT_FOUND');
    expectSecurityHeaders(nonGet, { production: true, api: false });

    // Traversal attempts never return files outside dist.
    const traversalPaths = [
      '/../package.json',
      '/%2e%2e/package.json',
      '/%2e%2e%2fpackage.json',
      '/..%2f..%2fpackage.json',
      '/assets/%2e%2e/%2e%2e/package.json',
    ];
    for (const path of traversalPaths) {
      const res = await request(app).get(path);
      expect([200, 400, 403, 404], path).toContain(res.status);
      expect(res.text, path).not.toContain(SPA_SECRET);
      expect(res.text, path).not.toContain('"devDependencies"');
      if (res.status === 200) expect(res.text, path).toContain('SPA-FIXTURE-INDEX');
    }
  });

  it('@R48 missing dist dir or disabled SPA never crashes: /api works, non-/api is JSON 404', async () => {
    const missingDir = join(tmpdir(), `campus-event-missing-dist-${randomUUID()}`);
    const missing = createApp(testConfig(), { webDistDir: missingDir, logger: silentLogger });

    const health = await request(missing).get('/api/health');
    expect(health.status).toBe(200);
    expect((health.body as { status: string }).status).toBe('ok');
    expectSecurityHeaders(health);

    for (const path of ['/', '/events/xyz']) {
      const res = await request(missing).get(path);
      expect(res.status, path).toBe(404);
      expect(res.headers['content-type'], path).toMatch(/^application\/json/);
      expect(res.text, path).not.toMatch(/<html|<!doctype/i);
      expect((res.body as ErrorBody).error.code, path).toBe('NOT_FOUND');
    }

    // Existing dist dir without index.html also falls through to JSON 404.
    const emptyDir = mkdtempSync(join(tmpdir(), 'campus-event-empty-dist-'));
    cleanups.push(() => rmSync(emptyDir, { recursive: true, force: true }));
    const empty = createApp(testConfig(), { webDistDir: emptyDir, logger: silentLogger });
    expect((await request(empty).get('/api/health')).status).toBe(200);
    const emptyRoot = await request(empty).get('/');
    expect(emptyRoot.status).toBe(404);
    expect((emptyRoot.body as ErrorBody).error.code).toBe('NOT_FOUND');

    // Dev/test default: no SPA serving unless explicitly enabled.
    const dev = createApp(testConfig(), { logger: silentLogger });
    const devRoot = await request(dev).get('/');
    expect(devRoot.status).toBe(404);
    expect(devRoot.headers['content-type']).toMatch(/^application\/json/);

    // Production can explicitly disable SPA serving.
    const disabled = createApp(productionConfig(), { webDistDir: null, logger: silentLogger });
    const disabledRoot = await request(disabled).get('/');
    expect(disabledRoot.status).toBe(404);
    expect((disabledRoot.body as ErrorBody).error.code).toBe('NOT_FOUND');
    expectSecurityHeaders(disabledRoot, { production: true, api: false });
  });
});
