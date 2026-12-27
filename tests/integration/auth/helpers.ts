// Shared fixtures for tests/integration/auth/** (not a test file).
// Each context opens its own temp-file SQLite DB, injects an injectable clock, lowers bcrypt
// rounds to 4 for speed (unless 'default' is requested) and wires buildBaseChain exactly as B1
// will: session + csrf + rate-limit middleware and the auth router mounted at /api/auth.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express, Router } from 'express';
import request from 'supertest';
import { buildBaseChain } from '../../../src/api/app';
import type { PublicUser } from '../../../src/api/auth/types';
import { loadConfig, type Config } from '../../../src/api/config';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { applySchema } from '../../../src/api/db/schema';
import { createCsrfMiddleware } from '../../../src/api/middleware/csrf';
import { createRateLimitMiddleware } from '../../../src/api/middleware/rate-limit';
import { createSessionMiddleware } from '../../../src/api/middleware/session';
import { createAuthRouter } from '../../../src/api/modules/auth/routes';

export const ORIGIN = 'http://localhost:5173';
export const START_MS = Date.UTC(2026, 11, 27, 10, 0, 0);
export const DEFAULT_PASSWORD = 'Passw0rd!';

export interface TestClock {
  now: () => number;
  set: (ms: number) => void;
  advance: (ms: number) => void;
}

export interface AuthTestContext {
  dir: string;
  dbPath: string;
  db: Db;
  cfg: Config;
  app: Express;
  clock: TestClock;
  cleanup(): void;
}

export interface AuthTestContextOptions {
  env?: NodeJS.ProcessEnv;
  /** bcrypt cost for the auth router; 'default' leaves the router default (12). */
  bcryptRounds?: number | 'default';
  /** Extra routes mounted under /api (e.g. a probe route to test CSRF/auth middleware). */
  extraMount?: (api: Router) => void;
}

export function createAuthTestContext(options: AuthTestContextOptions = {}): AuthTestContext {
  const dir = mkdtempSync(join(tmpdir(), 'campus-event-auth-'));
  const dbPath = join(dir, 'test.db');
  const db = openDatabase(dbPath);
  applySchema(db);

  const cfg = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: ORIGIN,
    DATABASE_PATH: ':memory:',
    ...options.env,
  });

  let current = START_MS;
  const clock: TestClock = {
    now: () => current,
    set: (ms) => {
      current = ms;
    },
    advance: (ms) => {
      current += ms;
    },
  };

  const routerOptions = options.bcryptRounds === 'default' ? {} : { bcryptRounds: options.bcryptRounds ?? 4 };
  const app = buildBaseChain(cfg, {
    session: createSessionMiddleware(db, cfg, clock.now),
    csrf: createCsrfMiddleware(cfg),
    rateLimit: createRateLimitMiddleware(),
    mount: (api) => {
      api.use('/auth', createAuthRouter(db, cfg, clock.now, routerOptions));
      options.extraMount?.(api);
    },
  });

  return {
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
        // already closed (e.g. reopen test)
      }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function getSetCookies(res: request.Response): string[] {
  const header: unknown = res.headers['set-cookie'];
  if (header === undefined) return [];
  if (Array.isArray(header)) return header.map((value) => String(value));
  return [String(header)];
}

export function findSetCookie(res: request.Response, name: string): string | undefined {
  return getSetCookies(res).find((cookie) => cookie.startsWith(`${name}=`));
}

export function setCookieValue(res: request.Response, name: string): string | undefined {
  const cookie = findSetCookie(res, name);
  if (cookie === undefined) return undefined;
  const eq = cookie.indexOf('=');
  return cookie.slice(eq + 1).split(';')[0];
}

export function cookieHeader(cookies: Record<string, string | undefined>): string {
  return Object.entries(cookies)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].length > 0)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

export interface StudentCredentials {
  name: string;
  email: string;
  password: string;
}

let studentCounter = 0;

export function nextStudent(overrides: Partial<StudentCredentials> = {}): StudentCredentials {
  studentCounter += 1;
  return {
    name: 'سارا محمدی',
    email: `student-${studentCounter}@campus.edu`,
    password: DEFAULT_PASSWORD,
    ...overrides,
  };
}

export interface RegisteredStudent extends StudentCredentials {
  user: PublicUser;
  sid: string;
  csrf: string;
  res: request.Response;
}

export interface RequestOptions {
  /** Origin header to send; `null` omits it. Defaults to the test APP_ORIGIN. */
  origin?: string | null;
  /** Extra headers (e.g. X-Forwarded-For, Cookie). */
  headers?: Record<string, string>;
}

function applyRequestOptions(req: request.Test, options: RequestOptions): request.Test {
  let out = req;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) out = out.set('Origin', origin);
  for (const [name, value] of Object.entries(options.headers ?? {})) out = out.set(name, value);
  return out;
}

/** Registers a fresh student through the API and returns the parsed user + sid/csrf cookie values. */
export async function registerViaApi(
  app: Express,
  overrides: Partial<StudentCredentials> = {},
  options: RequestOptions = {},
): Promise<RegisteredStudent> {
  const creds = nextStudent(overrides);
  const res = await applyRequestOptions(request(app).post('/api/auth/register'), options).send(creds);
  const sid = setCookieValue(res, 'sid');
  const csrf = setCookieValue(res, 'csrf');
  if (res.status !== 201 || !sid || !csrf) {
    throw new Error(`registerViaApi failed: ${res.status} ${res.text}`);
  }
  return { ...creds, user: (res.body as { user: PublicUser }).user, sid, csrf, res };
}

export async function loginViaApi(
  app: Express,
  email: string,
  password: string,
  options: RequestOptions = {},
): Promise<request.Response> {
  return applyRequestOptions(request(app).post('/api/auth/login'), options).send({ email, password });
}

export function getMe(app: Express, sid: string | null, extraHeaders: Record<string, string> = {}): request.Test {
  const req = request(app).get('/api/auth/me');
  if (sid !== null) req.set('Cookie', cookieHeader({ sid }));
  for (const [name, value] of Object.entries(extraHeaders)) req.set(name, value);
  return req;
}

/** Adds Origin, Cookie (sid + csrf) and X-CSRF-Token to a supertest request. */
export function withCsrf(
  req: request.Test,
  sid: string,
  csrf: string,
  options: { origin?: string | null; csrfHeader?: string | null } = {},
): request.Test {
  let out = req;
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) out = out.set('Origin', origin);
  out = out.set('Cookie', cookieHeader({ sid, csrf }));
  const header = options.csrfHeader === undefined ? csrf : options.csrfHeader;
  if (header !== null) out = out.set('X-CSRF-Token', header);
  return out;
}
