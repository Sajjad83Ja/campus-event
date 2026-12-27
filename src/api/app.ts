// Express application assembly (design §1, §6, §9; A3).
// Middleware order: x-powered-by off -> trust proxy -> security headers -> request id
// -> JSON body (100 KB, strict) -> CSRF hook -> session hook -> rate-limit hook -> routes
// -> JSON 404 -> error envelope.
//
// Module owners (A4, B1-B4) add router mount lines ONLY in this file on `apiRouter`.
// Until a mount line lands, tests can pass their router through `buildBaseChain(cfg, { mount })`;
// real CSRF/session/rate-limit middleware (owned by A4) can be injected through the same options.
import express, { Router, type Express, type RequestHandler } from 'express';
import { JSON_BODY_LIMIT_BYTES } from '@shared/constants';
import type { Config } from './config';
import { newId } from './lib/ids';
import { nowIso } from './lib/time';
import { logger as defaultLogger, type Logger } from './lib/logger';
import { securityHeaders } from './middleware/security-headers';
import { errorHandler, notFoundHandler } from './middleware/errors';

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

const noop: RequestHandler = (_req, _res, next) => {
  next();
};

/** Router mounted at `/api`: health plus module routers added by later tasks (mount lines live here). */
export const apiRouter: Router = Router();

apiRouter.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', time: nowIso() });
});

// Later tasks mount module routers here, e.g. (B1):
//   apiRouter.use('/auth', authRouter);
//   apiRouter.use('/events', eventsRouter);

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

/** Full application for A3: base chain + `/api/health` (C3 adds SPA serving and final wiring). */
export function createApp(cfg: Config, options: BaseChainOptions = {}): Express {
  return buildBaseChain(cfg, options);
}
