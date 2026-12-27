// Express application assembly (design §1, §6, §9; A3, B1).
// Middleware order: x-powered-by off -> trust proxy -> security headers -> request id
// -> JSON body (100 KB, strict) -> CSRF hook -> session hook -> rate-limit hook -> routes
// -> JSON 404 -> error envelope.
//
// Module routers (auth, events, holds, orders + simulated payments, tickets, admin) are mounted in
// `createApp` on the `/api` router built by `buildBaseChain`, where the shared `db`, `cfg` and
// clock are in scope. Payment endpoints live under `/orders` (there is no separate `/payments`
// router). Tests can still bypass createApp and pass their own router through
// `buildBaseChain(cfg, { mount })`.
import express, { Router, type Express, type RequestHandler } from 'express';
import { JSON_BODY_LIMIT_BYTES } from '@shared/constants';
import type { Config } from './config';
import { openDatabase, resolveDatabasePath, type Db } from './db/connection';
import { applySchema } from './db/schema';
import { newId } from './lib/ids';
import { nowIso, systemClock, type Clock } from './lib/time';
import { logger as defaultLogger, type Logger } from './lib/logger';
import { createCsrfMiddleware } from './middleware/csrf';
import { createRateLimitMiddleware } from './middleware/rate-limit';
import { securityHeaders } from './middleware/security-headers';
import { createSessionMiddleware } from './middleware/session';
import { errorHandler, notFoundHandler } from './middleware/errors';
import { createAuthRouter } from './modules/auth/routes';
import { createEventsRouter } from './modules/events/routes';
import { createHoldsRouter } from './modules/holds/routes';
import { createOrdersRouter } from './modules/orders/routes';
import { createTicketsRouter } from './modules/tickets/routes';
import { createAdminRouter } from './modules/admin/routes';

export interface BaseChainOptions {
  /** Replaces the no-op CSRF hook (A4: Origin/Referer + double-submit `X-CSRF-Token`). */
  csrf?: RequestHandler;
  /** Replaces the no-op session hook (A4: `sid` cookie lookup, idle/absolute expiry). */
  session?: RequestHandler;
  /** Replaces the no-op rate-limit hook (A4: DB-backed auth limits). */
  rateLimit?: RequestHandler;
  /** Called with the `/api` router before the 404 and error handlers (tests mount routers here). */
  mount?: (api: Router) => void;
  logger?: Logger;
}

export interface AppOptions extends BaseChainOptions {
  /** Injectable database handle (tests). Defaults to the shared handle for `cfg.databasePath`. */
  db?: Db;
  /** Injectable clock for sessions, lazy expiry and events (tests). Defaults to `systemClock`. */
  now?: Clock;
}

const noop: RequestHandler = (_req, _res, next) => {
  next();
};

/** Router mounted at `/api`: health plus module routers added by later tasks (mount lines live here). */
export const apiRouter: Router = Router();

apiRouter.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', time: nowIso() });
});

/** Base middleware chain + `/api` router + JSON 404 + error envelope. */
export function buildBaseChain(cfg: Config, options: BaseChainOptions = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  if (cfg.trustProxy !== false) app.set('trust proxy', cfg.trustProxy);

  app.use(securityHeaders(cfg));
  app.use((_req, res, next) => {
    res.locals.requestId = newId();
    next();
  });
  app.use(express.json({ limit: JSON_BODY_LIMIT_BYTES, strict: true }));
  app.use(options.csrf ?? noop);
  app.use(options.session ?? noop);
  app.use(options.rateLimit ?? noop);

  const api = Router();
  api.use(apiRouter);
  options.mount?.(api);
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler(options.logger ?? defaultLogger));
  return app;
}

// --- Shared application database handle (B1; reused by B2–B4) ---

const sharedDbs = new Map<string, Db>();

/**
 * Process-wide application connection for `databasePath` (resolved against the repo root,
 * default `DATABASE_PATH` / `db/data/app.db`). File paths are opened once and cached so
 * `createApp` and module code share one handle; `:memory:` returns a fresh connection per call.
 * The schema is applied on open (`applySchema` is idempotent), so a fresh file works.
 */
export function getAppDb(databasePath?: string): Db {
  const resolved = resolveDatabasePath(databasePath);
  if (resolved === ':memory:') {
    const db = openDatabase(resolved);
    applySchema(db);
    return db;
  }
  const existing = sharedDbs.get(resolved);
  if (existing !== undefined && existing.isOpen) return existing;
  const db = openDatabase(resolved);
  applySchema(db);
  sharedDbs.set(resolved, db);
  return db;
}

/** Closes and forgets the cached app connection for `databasePath` (all cached ones when omitted). */
export function closeAppDb(databasePath?: string): void {
  if (databasePath === undefined) {
    for (const db of sharedDbs.values()) db.close();
    sharedDbs.clear();
    return;
  }
  const resolved = resolveDatabasePath(databasePath);
  const db = sharedDbs.get(resolved);
  if (db !== undefined) {
    db.close();
    sharedDbs.delete(resolved);
  }
}

/**
 * Full application: base chain + `/api/health` + module routers (auth, events; B2–B4 add more).
 * The DB handle is opened once per `cfg.databasePath` (or injected via `options.db`), the schema
 * is applied (idempotent), and the same `db`, `cfg`, `now` are passed to every module router.
 */
export function createApp(cfg: Config, options: AppOptions = {}): Express {
  const { db: dbOverride, now: nowOverride, mount: extraMount, ...chainOptions } = options;
  const db = dbOverride ?? getAppDb(cfg.databasePath);
  applySchema(db);
  const now = nowOverride ?? systemClock;

  return buildBaseChain(cfg, {
    csrf: createCsrfMiddleware(cfg),
    session: createSessionMiddleware(db, cfg, now),
    rateLimit: createRateLimitMiddleware(),
    ...chainOptions,
    mount: (api) => {
      // Module routers: each gets the same db, cfg and clock.
      api.use('/orders', createOrdersRouter(db, cfg, now));
      api.use('/tickets', createTicketsRouter(db, cfg, now));
      api.use('/admin', createAdminRouter(db, cfg, now));
      api.use('/auth', createAuthRouter(db, cfg, now));
      api.use('/events', createEventsRouter(db, cfg, now));
      api.use('/holds', createHoldsRouter(db, cfg, now));
      extraMount?.(api);
    },
  });
}
