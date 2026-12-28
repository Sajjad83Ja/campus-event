// Unit tests for A3 lib helpers: logger redaction (@R47), cookies, ids/tokens/hashes,
// csrf timing-safe compare, time, config and parseOrThrow.
import { describe, expect, it } from 'vitest';
import { ConfigError, defaultConfig, loadConfig } from '../../../src/api/config';
import { generateTicketCode, generateToken, isUuid, newId, sha256Hex } from '../../../src/api/lib/ids';
import { isoPlusSeconds, nowIso, nowMs, parseIso, toIso } from '../../../src/api/lib/time';
import {
  clearCookie,
  clearCsrfCookie,
  clearSessionCookie,
  csrfCookieOptions,
  parseCookies,
  serializeCookie,
  sessionCookieOptions,
  setCookie,
  setCsrfCookie,
  setSessionCookie,
} from '../../../src/api/lib/cookies';
import { createLogger, REDACTED, type LogLevel } from '../../../src/api/lib/logger';
import { generateCsrfToken, timingSafeEqualStr } from '../../../src/api/lib/csrf-token';
import { AppError } from '../../../src/api/middleware/errors';
import { parseOrThrow } from '../../../src/api/middleware/validate';
import { TICKET_CODE_REGEX, UUID_V4_REGEX } from '@shared/constants';
import { idempotencyKeySchema, registerSchema } from '@shared/schemas';

const PERSIAN_RE = /[\u0600-\u06FF]/;

function captureLogger(clockMs = Date.UTC(2026, 0, 1, 0, 0, 0)) {
  const lines: Array<{ line: string; level: LogLevel; json: Record<string, unknown> }> = [];
  const logger = createLogger({
    clock: () => clockMs,
    write: (line, level) => {
      lines.push({ line, level, json: JSON.parse(line) as Record<string, unknown> });
    },
  });
  return { logger, lines };
}

describe('logger redaction @R47', () => {
  it('@R47 redacts sensitive keys recursively and keeps safe fields', () => {
    const { logger, lines } = captureLogger();
    logger.info('login attempt', {
      email: 'student@campus.test',
      password: 'hunter2',
      token: 'tok_abc',
      sid: 'session-secret',
      nested: {
        cardNumber: '4242 4242 4242 4242',
        pan: '4111111111111111',
        expiry: '12/25',
        cvv2: '123',
        authorization: 'Bearer abc.def.ghi',
        cookie: 'sid=abc',
        csrfToken: 'csrf-secret',
        cardholderName: 'سارا محمدی',
        card_holder: 'Sara Holder',
        cardholder_name: 'Sara Holder Two',
        safe: 'visible',
      },
    });
    expect(lines).toHaveLength(1);
    const entry = lines[0]!;
    expect(entry.level).toBe('info');
    expect(entry.json.time).toBe('2026-01-01T00:00:00.000Z');
    expect(entry.json.level).toBe('info');
    expect(entry.json.msg).toBe('login attempt');
    expect(entry.json.email).toBe('student@campus.test');
    for (const key of ['password', 'token', 'sid']) {
      expect(entry.json[key], key).toBe(REDACTED);
    }
    const nested = entry.json.nested as Record<string, unknown>;
    for (const key of [
      'cardNumber',
      'pan',
      'expiry',
      'cvv2',
      'authorization',
      'cookie',
      'csrfToken',
      'cardholderName',
      'card_holder',
      'cardholder_name',
    ]) {
      expect(nested[key], key).toBe(REDACTED);
    }
    expect(nested.safe).toBe('visible');
    for (const secret of [
      'hunter2',
      'tok_abc',
      'session-secret',
      '4242 4242 4242 4242',
      '4111111111111111',
      'csrf-secret',
      'سارا محمدی',
      'Sara Holder',
    ]) {
      expect(entry.line, secret).not.toContain(secret);
    }
  });

  it('@R47 redacts secrets embedded in message strings and string values', () => {
    const { logger, lines } = captureLogger();
    logger.warn(
      'auth failed password=hunter2 token: abc.def sid=raw-sid Authorization: Bearer xyz.123 card 4242 4242 4242 4242 cardholderName=SaraHolder',
      { note: 'cookie=sid=abc; csrf=csrf-value; expiry=12/25; cardholder_name=SaraHolder2' },
    );
    expect(lines).toHaveLength(1);
    const { line, json, level } = lines[0]!;
    expect(level).toBe('warn');
    for (const secret of [
      'hunter2',
      'abc.def',
      'raw-sid',
      'xyz.123',
      '4242 4242 4242 4242',
      'csrf-value',
      '12/25',
      'SaraHolder',
    ]) {
      expect(line, secret).not.toContain(secret);
    }
    expect(String(json.msg)).toContain(REDACTED);
    expect(String(json.note)).toContain(REDACTED);
  });

  it('@R47 never throws on circular objects, errors, BigInt or odd values', () => {
    const { logger, lines } = captureLogger();
    const circular: Record<string, unknown> = { name: 'loop', token: 'secret-token' };
    circular.self = circular;
    const arr: unknown[] = [1];
    arr.push(arr);
    const err = new Error('failed password=oops');
    expect(() =>
      logger.error('circular', { circular, arr, big: 10n, err, fn: () => 1, undef: undefined }),
    ).not.toThrow();
    expect(lines).toHaveLength(1);
    const { line, json } = lines[0]!;
    expect(json.level).toBe('error');
    expect(line).not.toContain('secret-token');
    expect(line).not.toContain('oops');
    expect(JSON.stringify(json.circular)).toContain('[Circular]');
    expect(JSON.stringify(json.arr)).toContain('[Circular]');
    expect(json.big).toBe('10');
    expect(json.undef).toBeUndefined();
    const loggedError = json.err as Record<string, unknown>;
    expect(loggedError.name).toBe('Error');
    expect(String(loggedError.stack)).toContain(REDACTED);
  });
});

describe('cookies @R47', () => {
  it('parses Cookie headers, ignoring malformed pairs and unsafe names', () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('')).toEqual({});
    const parsed = parseCookies('sid=abc.def; csrf=xyz_123; theme=dark; bad; =empty; sid=second; __proto__=polluted');
    expect(parsed).toEqual({ sid: 'abc.def', csrf: 'xyz_123', theme: 'dark' });
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(false);
    expect(parseCookies('name=hello%20world; quoted="a b"')).toEqual({ name: 'hello world', quoted: 'a b' });
    expect(parseCookies('k=a=b=c')).toEqual({ k: 'a=b=c' });
  });

  it('serializes flags: HttpOnly, SameSite=Lax, Path=/, Secure only in production', () => {
    const dev = serializeCookie('sid', 'abc', { httpOnly: true, sameSite: 'Lax', secure: false, maxAgeSeconds: 43200 });
    expect(dev).toBe('sid=abc; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax');
    const prod = serializeCookie('sid', 'abc', { httpOnly: true, sameSite: 'Lax', secure: true, maxAgeSeconds: 43200 });
    expect(prod).toBe('sid=abc; Path=/; Max-Age=43200; HttpOnly; SameSite=Lax; Secure');
    expect(prod).not.toContain('Domain=');

    const devCfg = { isProduction: false, sessionAbsoluteMs: 12 * 3_600_000 };
    const prodCfg = { isProduction: true, sessionAbsoluteMs: 12 * 3_600_000 };
    expect(sessionCookieOptions(devCfg)).toEqual({
      sameSite: 'Lax',
      secure: false,
      path: '/',
      httpOnly: true,
      maxAgeSeconds: 43200,
    });
    expect(sessionCookieOptions(prodCfg).secure).toBe(true);
    const csrfDev = csrfCookieOptions(devCfg);
    expect(csrfDev.httpOnly).toBe(false);
    expect(csrfDev.sameSite).toBe('Lax');
    expect(csrfCookieOptions(prodCfg).secure).toBe(true);
  });

  it('set/clear cookie append Set-Cookie headers and reject invalid values', () => {
    const appended: Array<{ field: string; value: string }> = [];
    const res = {
      append(field: string, value: string) {
        appended.push({ field, value });
        return this;
      },
    };
    const cfg = { isProduction: false, sessionAbsoluteMs: 7_200_000 };
    setSessionCookie(res, 'tok', cfg);
    setCsrfCookie(res, 'csrf-tok', cfg);
    expect(appended.map((entry) => entry.field)).toEqual(['Set-Cookie', 'Set-Cookie']);
    expect(appended[0]!.value).toBe('sid=tok; Path=/; Max-Age=7200; HttpOnly; SameSite=Lax');
    expect(appended[1]!.value).toBe('csrf=csrf-tok; Path=/; Max-Age=7200; SameSite=Lax');

    clearSessionCookie(res, { isProduction: true });
    clearCsrfCookie(res, { isProduction: false });
    expect(appended[2]!.value).toContain('sid=;');
    expect(appended[2]!.value).toContain('Max-Age=0');
    expect(appended[2]!.value).toContain('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
    expect(appended[2]!.value).toContain('HttpOnly');
    expect(appended[2]!.value).toContain('Secure');
    expect(appended[3]!.value).toContain('csrf=;');
    expect(appended[3]!.value).not.toContain('HttpOnly');

    expect(() => serializeCookie('sid', 'bad;value')).toThrow(TypeError);
    expect(() => serializeCookie('bad name', 'ok')).toThrow(TypeError);
    expect(() => serializeCookie('sid', 'line\nbreak')).toThrow(TypeError);
    expect(() => setCookie(res, 'sid', 'ok')).not.toThrow();
    expect(() => clearCookie(res, 'sid', { httpOnly: true })).not.toThrow();
  });
});

describe('ids, tokens, hashes and ticket codes @R47', () => {
  it('@R47 newId/isUuid produce and validate UUID v4', () => {
    const id = newId();
    expect(id).toMatch(UUID_V4_REGEX);
    expect(isUuid(id)).toBe(true);
    expect(isUuid('abc')).toBe(false);
    expect(isUuid('00000000-0000-1000-8000-000000000000')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it('@R47 generateToken returns base64url with the requested byte length', () => {
    const token = generateToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(Buffer.from(generateToken(16), 'base64url')).toHaveLength(16);
    expect(generateToken()).not.toBe(generateToken());
    expect(() => generateToken(0)).toThrow(RangeError);
  });

  it('@R47 sha256Hex matches known SHA-256 vectors', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('@R47 generateTicketCode returns unique 24-char base32 codes', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const code = generateTicketCode();
      expect(code).toMatch(TICKET_CODE_REGEX);
      expect(code).toHaveLength(24);
      expect(code).toMatch(/^[A-Z2-7]{24}$/);
      codes.add(code);
    }
    expect(codes.size).toBe(200);
  });
});

describe('csrf token helpers @R47', () => {
  it('@R47 generateCsrfToken returns a random 256-bit base64url token', () => {
    const token = generateCsrfToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(generateCsrfToken()).not.toBe(token);
  });

  it('@R47 timingSafeEqualStr compares equal strings and rejects mismatches/length changes', () => {
    expect(timingSafeEqualStr('abc', 'abc')).toBe(true);
    expect(timingSafeEqualStr('abc', 'abd')).toBe(false);
    expect(timingSafeEqualStr('abc', 'abcd')).toBe(false);
    expect(timingSafeEqualStr('', '')).toBe(true);
    expect(timingSafeEqualStr('', 'a')).toBe(false);
  });
});

describe('time helpers', () => {
  it('formats and parses ISO UTC and honours an injected clock', () => {
    expect(toIso(Date.UTC(2026, 11, 27, 10, 0, 0))).toBe('2026-12-27T10:00:00.000Z');
    expect(parseIso('2026-12-27T10:00:00.000Z')).toBe(Date.UTC(2026, 11, 27, 10, 0, 0));
    expect(nowMs(() => 1234)).toBe(1234);
    expect(nowIso(() => 0)).toBe('1970-01-01T00:00:00.000Z');
    expect(isoPlusSeconds('2026-12-27T10:00:00.000Z', 600)).toBe('2026-12-27T10:10:00.000Z');
    expect(() => parseIso('not-a-date')).toThrow(RangeError);
    expect(() => toIso(Number.NaN)).toThrow(RangeError);
  });
});

describe('config loadConfig @R44', () => {
  it('uses design §14 defaults when env is empty (injectable, ignores ambient env)', () => {
    const cfg = defaultConfig();
    expect(cfg.port).toBe(3001);
    expect(cfg.nodeEnv).toBe('development');
    expect(cfg.isProduction).toBe(false);
    expect(cfg.databasePath).toBe('db/data/app.db');
    expect(cfg.appOrigin).toBe('http://localhost:5173');
    expect(cfg.holdTtlSeconds).toBe(600);
    expect(cfg.holdTtlMs).toBe(600_000);
    expect(cfg.paymentTimeoutSeconds).toBe(120);
    expect(cfg.paymentTimeoutMs).toBe(120_000);
    expect(cfg.sessionAbsoluteHours).toBe(12);
    expect(cfg.sessionAbsoluteMs).toBe(43_200_000);
    expect(cfg.sessionIdleHours).toBe(2);
    expect(cfg.sessionIdleMs).toBe(7_200_000);
    expect(cfg.holdLimit).toBe(3);
    expect(cfg.maxSeatsPerHold).toBe(6);
    expect(cfg.loginMaxFails).toBe(5);
    expect(cfg.loginWindowMinutes).toBe(15);
    expect(cfg.loginWindowMs).toBe(900_000);
    expect(cfg.ipMaxAuthPerWindow).toBe(20);
    expect(cfg.idempotencyTtlHours).toBe(24);
    expect(cfg.idempotencyTtlMs).toBe(86_400_000);
    expect(cfg.trustProxy).toBe(false);
  });

  it('reads production defaults, explicit overrides and trust proxy', () => {
    const prod = loadConfig({ NODE_ENV: 'production' });
    expect(prod.isProduction).toBe(true);
    expect(prod.appOrigin).toBe('http://localhost:3001');

    const custom = loadConfig({
      NODE_ENV: 'test',
      PORT: '4000',
      DATABASE_PATH: ':memory:',
      APP_ORIGIN: 'https://events.campus.edu/',
      HOLD_TTL_SECONDS: '5',
      PAYMENT_TIMEOUT_SECONDS: '1',
      SESSION_ABSOLUTE_HOURS: '4',
      SESSION_IDLE_HOURS: '1',
      HOLD_LIMIT: '2',
      MAX_SEATS_PER_HOLD: '4',
      LOGIN_MAX_FAILS: '3',
      LOGIN_WINDOW_MINUTES: '10',
      IP_MAX_AUTH_PER_WINDOW: '7',
      IDEMPOTENCY_TTL_HOURS: '12',
      TRUST_PROXY: '1',
    });
    expect(custom.port).toBe(4000);
    expect(custom.nodeEnv).toBe('test');
    expect(custom.databasePath).toBe(':memory:');
    expect(custom.appOrigin).toBe('https://events.campus.edu');
    expect(custom.holdTtlMs).toBe(5_000);
    expect(custom.paymentTimeoutMs).toBe(1_000);
    expect(custom.sessionAbsoluteMs).toBe(4 * 3_600_000);
    expect(custom.sessionIdleMs).toBe(3_600_000);
    expect(custom.holdLimit).toBe(2);
    expect(custom.maxSeatsPerHold).toBe(4);
    expect(custom.loginMaxFails).toBe(3);
    expect(custom.loginWindowMs).toBe(600_000);
    expect(custom.ipMaxAuthPerWindow).toBe(7);
    expect(custom.idempotencyTtlMs).toBe(12 * 3_600_000);
    expect(custom.trustProxy).toBe(1);
    expect(loadConfig({ TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadConfig({ TRUST_PROXY: '0' }).trustProxy).toBe(false);
  });

  it('rejects out-of-range or malformed values with ConfigError', () => {
    const bad: Array<Record<string, string>> = [
      { PORT: 'abc' },
      { PORT: '0' },
      { PORT: '70000' },
      { HOLD_TTL_SECONDS: '0' },
      { PAYMENT_TIMEOUT_SECONDS: '-1' },
      { HOLD_LIMIT: '0' },
      { MAX_SEATS_PER_HOLD: '501' },
      { LOGIN_MAX_FAILS: '0' },
      { LOGIN_WINDOW_MINUTES: '0' },
      { IP_MAX_AUTH_PER_WINDOW: '0' },
      { IDEMPOTENCY_TTL_HOURS: '0' },
      { NODE_ENV: 'staging' },
      { APP_ORIGIN: 'not-a-url' },
      { APP_ORIGIN: 'ftp://example.com' },
      { TRUST_PROXY: 'abc' },
      { SESSION_ABSOLUTE_HOURS: '2', SESSION_IDLE_HOURS: '3' },
    ];
    for (const env of bad) {
      expect(() => loadConfig(env), JSON.stringify(env)).toThrow(ConfigError);
    }
  });
});

describe('parseOrThrow @R44 @R45', () => {
  const valid = { name: 'سارا محمدی', email: '  Sara@Campus.EDU ', password: 'Passw0rd!' };

  it('returns parsed output on success', () => {
    const parsed = parseOrThrow(registerSchema, valid, 'body');
    expect(parsed.email).toBe('sara@campus.edu');
    expect(parsed.name).toBe('سارا محمدی');
  });

  it('throws AppError 422 with Persian field messages on invalid input', () => {
    let error: unknown;
    try {
      parseOrThrow(registerSchema, { ...valid, password: 'short' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.status).toBe(422);
    expect(appError.code).toBe('VALIDATION_FAILED');
    expect(appError.fields?.password).toMatch(PERSIAN_RE);
  });

  it('maps strict unknown keys to 400 with a Persian message (not zod English)', () => {
    let error: unknown;
    try {
      parseOrThrow(registerSchema, { ...valid, role: 'admin' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.status).toBe(400);
    expect(appError.code).toBe('VALIDATION_FAILED');
    expect(appError.fields?.role).toMatch(PERSIAN_RE);
    expect(appError.fields?.role).not.toMatch(/unrecognized/i);
  });

  it('honours an explicit target label and status override', () => {
    let error: unknown;
    try {
      parseOrThrow(idempotencyKeySchema, 'nope', 'Idempotency-Key', 400);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.status).toBe(400);
    expect(appError.fields).toEqual({ 'Idempotency-Key': expect.stringMatching(PERSIAN_RE) });
  });
});
