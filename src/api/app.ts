// Express application assembly (design §1, §6, §9, §12; A3, B1, C3).
// Middleware order: x-powered-by off -> trust proxy -> security headers -> request id
// -> JSON body (100 KB, strict) -> CSRF hook -> session hook -> rate-limit hook -> routes
// -> SPA static + fallback (production only) -> JSON 404 -> error envelope.
//
// Module routers (auth, events, holds, orders + simulated payments, tickets, admin) are mounted in
// `createApp` on the `/api` router built by `buildBaseChain`, where the shared `db`, `cfg` and
// clock are in scope. Payment endpoints live under `/orders` (there is no separate `/payments`
// router). Tests can still bypass createApp and pass their own router through
// `buildBaseChain(cfg, { mount })`.
import { existsSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import express, { Router, type Express, type RequestHandler } from 'express';
import { JSON_BODY_LIMIT_BYTES } from '@shared/constants';
import type { Config } from './config';
import { openDatabase, REPO_ROOT, resolveDatabasePath, type Db } from './db/connection';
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

/** Built SPA directory served in production (`vite build` emits `src/web/dist`). */
export const DEFAULT_WEB_DIST_DIR = resolve(REPO_ROOT, 'src', 'web', 'dist');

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
  /** Serve a built SPA from this directory for non-`/api` GET/HEAD (off when omitted). */
  spa?: { distDir: string } | null;
}

export interface AppOptions extends BaseChainOptions {
  /** Injectable database handle (tests). Defaults to the shared handle for `cfg.databasePath`. */
  db?: Db;
  /** Injectable clock for sessions, lazy expiry and events (tests). Defaults to `systemClock`. */
  now?: Clock;
  /**
   * Override SPA serving: a directory path serves that build; `null` disables SPA serving;
   * `undefined` enables it automatically in production from `src/web/dist` (off in dev/test).
   */
  webDistDir?: string | null;
}

const noop: RequestHandler = (_req, _res, next) => {
  next();
};

/** Router mounted at `/api`: health plus module routers added by later tasks (mount lines live here). */
export const apiRouter: Router = Router();

apiRouter.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', time: nowIso() });
});

/**
 * Serves the built SPA on the same origin (production, design §9/§12): static files from
 * `distDir`, then `index.html` for any other non-`/api` GET/HEAD so client routes reach the SPA
 * router (including its 404 page). Unknown `/api/*` and non-GET non-`/api` fall through to the
 * JSON 404 envelope. Missing dist/index is not an error: it simply falls through to 404.
 */
function mountSpa(app: Express, distDir: string): void {
  const root = resolve(distDir);
  const indexHtml = resolve(root, 'index.html');
  const assetsSegment = `${sep}assets${sep}`;
  const staticFiles = express.static(root, {
    index: false,
    redirect: false,
    fallthrough: true,
    dotfiles: 'ignore',
    cacheControl: false,
    setHeaders: (res, filePath) => {
      // Hashed Vite assets are immutable; everything else (index.html, fonts, icons) revalidates.
      res.setHeader(
        'Cache-Control',
        filePath.includes(assetsSegment) ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const lowerPath = req.path.toLowerCase();
    if (lowerPath === '/api' || lowerPath.startsWith('/api/')) {
      next();
      return;
    }
    staticFiles(req, res, (staticError?: unknown) => {
      if (staticError !== undefined) {
        // Traversal / malformed paths: never serve file contents, fall through to JSON 404.
        if (res.headersSent) next(staticError);
        else next();
        return;
      }
      if (res.headersSent) return;
      if (!existsSync(indexHtml)) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml, { cacheControl: false }, (sendError) => {
        if (sendError) {
          if (res.headersSent) next(sendError);
          else next();
        }
      });
    });
  });
}

/** Base middleware chain + `/api` router + optional SPA + JSON 404 + error envelope. */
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

  if (options.spa) mountSpa(app, options.spa.distDir);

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
 * Full application: base chain + `/api/health` + all seven module routers (auth, events, holds,
 * orders + simulated payments, tickets, admin) + production SPA serving.
 * The DB handle is opened once per `cfg.databasePath` (or injected via `options.db`), the schema
 * is applied (idempotent), and the same `db`, `cfg`, `now` are passed to every module router.
 */
export function createApp(cfg: Config, options: AppOptions = {}): Express {
  const { db: dbOverride, now: nowOverride, mount: extraMount, webDistDir, spa, ...chainOptions } = options;
  const db = dbOverride ?? getAppDb(cfg.databasePath);
  applySchema(db);
  const now = nowOverride ?? systemClock;
  const spaConfig =
    webDistDir === null
      ? null
      : webDistDir !== undefined
        ? { distDir: webDistDir }
        : spa !== undefined
          ? spa
          : cfg.isProduction
            ? { distDir: DEFAULT_WEB_DIST_DIR }
            : null;

  return buildBaseChain(cfg, {
    csrf: createCsrfMiddleware(cfg),
    session: createSessionMiddleware(db, cfg, now),
    rateLimit: createRateLimitMiddleware(),
    ...chainOptions,
    ...(spaConfig === null ? {} : { spa: spaConfig }),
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
