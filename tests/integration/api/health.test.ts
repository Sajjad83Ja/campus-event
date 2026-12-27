// Integration tests for the A3 API skeleton: health, JSON 404, error envelope, malformed JSON,
// validate middleware and the full security header matrix (@R44 @R45 @R48).
import type { RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildBaseChain, createApp } from '../../../src/api/app';
import { loadConfig, type Config } from '../../../src/api/config';
import { DbError } from '../../../src/api/db/connection';
import { createLogger } from '../../../src/api/lib/logger';
import { conflict, notFound, tooManyRequests } from '../../../src/api/middleware/errors';
import { CSP_POLICY, HSTS_VALUE, PERMISSIONS_POLICY } from '../../../src/api/middleware/security-headers';
import { getValid, validate } from '../../../src/api/middleware/validate';
import { UUID_V4_REGEX } from '@shared/constants';
import { ERROR_MESSAGES } from '@shared/error-codes';
import {
  createHoldSchema,
  eventsListQuerySchema,
  idParamSchema,
  registerSchema,
  type RegisterInput,
} from '@shared/schemas';

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DATABASE_PATH: ':memory:',
  APP_ORIGIN: 'http://localhost:5173',
};

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const PERSIAN_RE = /[\u0600-\u06FF]/;
const EXPECTED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

function testConfig(overrides: NodeJS.ProcessEnv = {}): Config {
  return loadConfig({ ...TEST_ENV, ...overrides });
}

function productionConfig(): Config {
  return loadConfig({ ...TEST_ENV, NODE_ENV: 'production', APP_ORIGIN: 'http://localhost:3001' });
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
  if (api) expect(res.headers['cache-control']).toBe('no-store');
  if (production) {
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers['strict-transport-security']).toBe(HSTS_VALUE);
  } else {
    expect(res.headers['strict-transport-security']).toBeUndefined();
  }
}

describe('API skeleton: health, errors, validation, headers @R45 @R48', () => {
  it('@R45 @R48 GET /api/health returns 200 { status: "ok", time: ISO } with security headers', async () => {
    const res = await request(createApp(testConfig())).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const body = res.body as { status: string; time: string };
    expect(body.status).toBe('ok');
    expect(body.time).toMatch(ISO_RE);
    expect(Number.isNaN(Date.parse(body.time))).toBe(false);
    expect(Object.keys(body).sort()).toEqual(['status', 'time']);
    expectSecurityHeaders(res);
  });

  it('@R48 HSTS is sent only in production (on 200 and 404)', async () => {
    const prod = createApp(productionConfig());
    const ok = await request(prod).get('/api/health');
    expect(ok.status).toBe(200);
    expectSecurityHeaders(ok, { production: true });
    const missing = await request(prod).get('/api/nope');
    expect(missing.status).toBe(404);
    expect(missing.headers['strict-transport-security']).toBe(HSTS_VALUE);
    expectSecurityHeaders(missing, { production: true });

    const dev = await request(createApp(testConfig())).get('/api/health');
    expect(dev.headers['strict-transport-security']).toBeUndefined();
    expectSecurityHeaders(dev);
  });

  it('@R45 unknown /api/nope returns a JSON 404 envelope (no HTML) with security headers', async () => {
    const app = createApp(testConfig());
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.text).not.toMatch(/<html|<!doctype/i);
    const body = res.body as { error: { code: string; message: string; fields?: unknown; details?: unknown } };
    expect(Object.keys(body)).toEqual(['error']);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message).toBe(ERROR_MESSAGES.NOT_FOUND);
    expect(body.error.message).toMatch(PERSIAN_RE);
    expect(body.error.fields).toBeUndefined();
    expect(body.error.details).toBeUndefined();
    expectSecurityHeaders(res);

    const nonApi = await request(app).get('/nope');
    expect(nonApi.status).toBe(404);
    expect(nonApi.headers['content-type']).toMatch(/^application\/json/);
    expect((nonApi.body as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    expectSecurityHeaders(nonApi, { api: false });
  });

  it('@R45 thrown route errors return 500 INTERNAL_ERROR with no stack, while the server logs it', async () => {
    const logs: string[] = [];
    const logger = createLogger({ write: (line) => logs.push(line) });
    const app = buildBaseChain(testConfig(), {
      logger,
      mount: (api) => {
        api.get('/boom', () => {
          throw new Error('boom-secret-detail');
        });
        api.get('/boom-async', async () => {
          throw new Error('async-secret-detail');
        });
      },
    });

    const cases: ReadonlyArray<readonly [string, string]> = [
      ['/api/boom', 'boom-secret-detail'],
      ['/api/boom-async', 'async-secret-detail'],
    ];
    for (const [path, secret] of cases) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(500);
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      const body = res.body as { error: { code: string; message: string; fields?: unknown; details?: unknown } };
      expect(body.error.code).toBe('INTERNAL_ERROR');
      expect(body.error.message).toBe(ERROR_MESSAGES.INTERNAL_ERROR);
      expect(body.error.message).toMatch(PERSIAN_RE);
      expect(body.error.fields).toBeUndefined();
      expect(body.error.details).toBeUndefined();
      expect(res.text).not.toContain(secret);
      expect(res.text).not.toMatch(/\.ts\b|\bat \w|stack/i);
      expectSecurityHeaders(res);
    }

    expect(logs.length).toBeGreaterThanOrEqual(2);
    const first = JSON.parse(logs[0]!) as Record<string, unknown>;
    expect(first.level).toBe('error');
    expect(first.code).toBe('INTERNAL_ERROR');
    expect(typeof first.requestId).toBe('string');
    expect(first.requestId).toMatch(UUID_V4_REGEX);
    const loggedError = first.error as Record<string, unknown>;
    expect(String(loggedError.stack)).toContain('boom-secret-detail');
  });

  it('@R45 malformed JSON body returns a 400 VALIDATION_FAILED envelope', async () => {
    const app = createApp(testConfig());
    const res = await request(app).post('/api/anything').set('Content-Type', 'application/json').send('{"broken":');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    const body = res.body as { error: { code: string; message: string } };
    expect(body.error.code).toBe('VALIDATION_FAILED');
    expect(body.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
    expect(body.error.message).toMatch(PERSIAN_RE);
    expect(res.text).not.toMatch(/SyntaxError|JSON at position|at JSON\.parse|\.ts\b/);
    expectSecurityHeaders(res);

    const nonObject = await request(app).post('/api/anything').set('Content-Type', 'application/json').send('"just-a-string"');
    expect(nonObject.status).toBe(400);
    expect((nonObject.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');

    const tooLarge = await request(app)
      .post('/api/anything')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(110 * 1024) }));
    expect(tooLarge.status).toBe(400);
    expect((tooLarge.body as { error: { code: string } }).error.code).toBe('VALIDATION_FAILED');
    expectSecurityHeaders(tooLarge);
  });

  it('@R44 validate() attaches parsed values and returns Persian field errors (422 / 400 unknown key)', async () => {
    const app = buildBaseChain(testConfig(), {
      mount: (api) => {
        api.post('/echo', validate({ body: registerSchema }), (_req, res) => {
          res.status(200).json(getValid<RegisterInput>(res, 'body'));
        });
        api.post('/holds', validate({ body: createHoldSchema() }), (_req, res) => {
          res.status(200).json(getValid(res, 'body'));
        });
        api.get('/items', validate({ query: eventsListQuerySchema }), (_req, res) => {
          res.status(200).json(getValid(res, 'query'));
        });
        api.get('/items/:id', validate({ params: idParamSchema }), (_req, res) => {
          res.status(200).json(getValid(res, 'params'));
        });
      },
    });

    const validBody = { name: 'سارا محمدی', email: '  Sara@Campus.EDU ', password: 'Passw0rd!' };
    const ok = await request(app).post('/api/echo').send(validBody);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ name: 'سارا محمدی', email: 'sara@campus.edu', password: 'Passw0rd!' });

    const invalid = await request(app)
      .post('/api/echo')
      .send({ name: 'س', email: 'not-an-email', password: 'short' });
    expect(invalid.status).toBe(422);
    const invalidBody = invalid.body as {
      error: { code: string; message: string; fields: Array<{ field: string; message: string }> };
    };
    expect(invalidBody.error.code).toBe('VALIDATION_FAILED');
    expect(invalidBody.error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
    expect(invalidBody.error.fields.map((entry) => entry.field).sort()).toEqual(['email', 'name', 'password']);
    for (const entry of invalidBody.error.fields) {
      expect(entry.message, entry.field).toMatch(PERSIAN_RE);
      expect(entry.message, entry.field).not.toMatch(/invalid|expected/i);
    }
    expectSecurityHeaders(invalid);

    // Strict object: unknown key (e.g. role) is rejected as 400 BadRequest (openapi/design §8) with a Persian message.
    const unknownKey = await request(app)
      .post('/api/echo')
      .send({ ...validBody, role: 'admin' });
    expect(unknownKey.status).toBe(400);
    const unknownBody = unknownKey.body as {
      error: { code: string; message: string; fields: Array<{ field: string; message: string }> };
    };
    expect(unknownBody.error.code).toBe('VALIDATION_FAILED');
    expect(unknownBody.error.fields).toEqual([{ field: 'role', message: expect.stringMatching(PERSIAN_RE) }]);
    expect(JSON.stringify(unknownBody)).not.toMatch(/unrecognized/i);
    expectSecurityHeaders(unknownKey);

    // Nested dotted field paths: seatIds[0] -> "seatIds.0".
    const eventId = '11111111-1111-4111-8111-111111111111';
    const nested = await request(app).post('/api/holds').send({ eventId, seatIds: ['not-a-uuid'] });
    expect(nested.status).toBe(422);
    expect((nested.body as { error: { fields: Array<{ field: string; message: string }> } }).error.fields).toEqual([
      { field: 'seatIds.0', message: expect.stringMatching(PERSIAN_RE) },
    ]);

    // Query: coerced numbers with defaults; invalid -> 422; unknown key -> 400; duplicate -> 422.
    const queryOk = await request(app).get('/api/items?page=2&pageSize=5');
    expect(queryOk.status).toBe(200);
    expect(queryOk.body).toEqual({ page: 2, pageSize: 5 });
    const queryDefault = await request(app).get('/api/items');
    expect(queryDefault.status).toBe(200);
    expect(queryDefault.body).toEqual({ page: 1, pageSize: 20 });
    const queryBad = await request(app).get('/api/items?page=0');
    expect(queryBad.status).toBe(422);
    expect((queryBad.body as { error: { fields: Array<{ field: string; message: string }> } }).error.fields).toEqual([
      { field: 'page', message: expect.stringMatching(PERSIAN_RE) },
    ]);
    const queryUnknown = await request(app).get('/api/items?role=admin');
    expect(queryUnknown.status).toBe(400);
    expect((queryUnknown.body as { error: { fields: Array<{ field: string; message: string }> } }).error.fields).toEqual([
      { field: 'role', message: expect.stringMatching(PERSIAN_RE) },
    ]);
    const queryArray = await request(app).get('/api/items?page=1&page=2');
    expect(queryArray.status).toBe(422);

    // Params: UUID v4 required.
    const paramsOk = await request(app).get(`/api/items/${eventId}`);
    expect(paramsOk.status).toBe(200);
    expect(paramsOk.body).toEqual({ id: eventId });
    const paramsBad = await request(app).get('/api/items/not-a-uuid');
    expect(paramsBad.status).toBe(422);
    expect((paramsBad.body as { error: { fields: Array<{ field: string; message: string }> } }).error.fields).toEqual([
      { field: 'id', message: expect.stringMatching(PERSIAN_RE) },
    ]);
  });

  it('@R45 error handler maps AppError helpers, DbError and direct ZodError', async () => {
    const app = buildBaseChain(testConfig(), {
      logger: createLogger({ write: () => {} }),
      mount: (api) => {
        api.get('/conflict', () => {
          throw conflict('SEAT_UNAVAILABLE', { details: { conflicts: ['A-2'] } });
        });
        api.get('/hold-missing', () => {
          throw notFound('HOLD_NOT_FOUND');
        });
        api.get('/limited', () => {
          throw tooManyRequests('RATE_LIMITED', { details: { retryAfterSeconds: 42 } });
        });
        api.get('/db-email', () => {
          throw new DbError('EMAIL_TAKEN');
        });
        api.get('/db-internal', () => {
          throw new DbError('INTERNAL_ERROR', { cause: new Error('SQLITE secret detail') });
        });
        api.post('/zod', (req, res) => {
          registerSchema.parse(req.body);
          res.status(200).json({ ok: true });
        });
      },
    });

    const conflictRes = await request(app).get('/api/conflict');
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body).toEqual({
      error: {
        code: 'SEAT_UNAVAILABLE',
        message: ERROR_MESSAGES.SEAT_UNAVAILABLE,
        details: { conflicts: ['A-2'] },
      },
    });
    expectSecurityHeaders(conflictRes);

    const missingRes = await request(app).get('/api/hold-missing');
    expect(missingRes.status).toBe(404);
    expect(missingRes.body).toEqual({ error: { code: 'HOLD_NOT_FOUND', message: ERROR_MESSAGES.HOLD_NOT_FOUND } });

    const limitedRes = await request(app).get('/api/limited');
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers['retry-after']).toBe('42');
    expect(limitedRes.body).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: ERROR_MESSAGES.RATE_LIMITED,
        details: { retryAfterSeconds: 42 },
      },
    });

    const emailRes = await request(app).get('/api/db-email');
    expect(emailRes.status).toBe(409);
    expect(emailRes.body).toEqual({ error: { code: 'EMAIL_TAKEN', message: ERROR_MESSAGES.EMAIL_TAKEN } });

    const dbInternal = await request(app).get('/api/db-internal');
    expect(dbInternal.status).toBe(500);
    expect(dbInternal.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR } });
    expect(dbInternal.text).not.toContain('SQLITE secret detail');
    expectSecurityHeaders(dbInternal);

    const zodRes = await request(app).post('/api/zod').send({ name: 'س', email: 'bad', password: 'short' });
    expect(zodRes.status).toBe(422);
    const zodBody = zodRes.body as { error: { code: string; fields: Array<{ field: string }> } };
    expect(zodBody.error.code).toBe('VALIDATION_FAILED');
    expect(zodBody.error.fields.map((entry) => entry.field).sort()).toEqual(['email', 'name', 'password']);
  });

  it('@R48 base chain runs csrf -> session -> rateLimit hooks after security headers and before routes', async () => {
    const order: string[] = [];
    const hook = (name: string): RequestHandler => (_req, res, next) => {
      if (order.length === 0) expect(res.getHeader('content-security-policy')).toBe(CSP_POLICY);
      order.push(name);
      next();
    };
    const app = buildBaseChain(testConfig(), {
      csrf: hook('csrf'),
      session: hook('session'),
      rateLimit: hook('rateLimit'),
      mount: (api) => {
        api.get('/order', (_req, res) => {
          order.push('route');
          res.status(200).json({ ok: true });
        });
      },
    });
    const res = await request(app).get('/api/order');
    expect(res.status).toBe(200);
    expect(order).toEqual(['csrf', 'session', 'rateLimit', 'route']);
    expectSecurityHeaders(res);
  });
});
