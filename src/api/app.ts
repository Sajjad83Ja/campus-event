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
import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import {
  constants as zlibConstants,
  createBrotliCompress,
  createGzip,
  type BrotliCompress,
  type Gzip,
} from 'node:zlib';
import express, { Router, type Express, type RequestHandler, type Response } from 'express';
import { isUuidV4, JSON_BODY_LIMIT_BYTES } from '@shared/constants';
import type { Config } from './config';
import { openDatabase, REPO_ROOT, resolveDatabasePath, type Db } from './db/connection';
import { applySchema } from './db/schema';
import { newId } from './lib/ids';
import { nowIso, systemClock, toIso, type Clock } from './lib/time';
import { logger as defaultLogger, type Logger } from './lib/logger';
import { createCsrfMiddleware } from './middleware/csrf';
import { createRateLimitMiddleware } from './middleware/rate-limit';
import { securityHeaders } from './middleware/security-headers';
import { createSessionMiddleware } from './middleware/session';
import { errorHandler, notFoundHandler } from './middleware/errors';
import { createAuthRouter } from './modules/auth/routes';
import { createEventsRouter } from './modules/events/routes';
import { getEventDetail, type EventDetail } from './modules/events/service';
import { withLazyExpiry } from './modules/expiry/lazy';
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
  spa?: SpaOptions | null;
}

export interface SpaOptions {
  distDir: string;
  /**
   * Public event detail for `id` (same data as `GET /api/events/:id`), inlined into the
   * `/events/<uuid>` HTML as a non-executable `#event-preload` JSON block. Omitted -> no injection.
   */
  loadEventDetail?: (id: string) => EventDetail | null;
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

// --- Response compression (C2 perf fix: gzip / brotli via node:zlib, no extra dependency) ---
// Mounted early in `buildBaseChain` so it wraps the `/api` routers, `express.static` (hashed
// assets), `res.sendFile` (SPA fallback) and JSON error envelopes alike. The transform wraps
// `res.write` / `res.end`; the decision is made once headers and the body size are known.
// Security headers and `Cache-Control` set before the body are left untouched; the weak ETag
// computed on the uncompressed bytes stays valid, so conditional GET / 304 keeps working.

const COMPRESSION_THRESHOLD_BYTES = 1024;
const COMPRESSIBLE_MIME_TYPES = new Set([
  'text/html',
  'text/css',
  'text/plain',
  'text/javascript',
  'text/xml',
  'application/javascript',
  'application/x-javascript',
  'application/json',
  'application/manifest+json',
  'application/xml',
  'image/svg+xml',
]);

type ContentEncoding = 'br' | 'gzip';

/**
 * Picks the response encoding from an `Accept-Encoding` header: honours q-values, treats `*`
 * as a fallback for unlisted codings, prefers brotli over gzip on a tie, and returns `null`
 * (identity) when no supported coding is acceptable or the header is missing.
 */
export function pickContentEncoding(header: string | string[] | undefined): ContentEncoding | null {
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (raw === undefined || raw.trim() === '') return null;
  let br = -1;
  let gzip = -1;
  let wildcard = -1;
  for (const part of raw.split(',')) {
    const [namePart = '', ...params] = part.split(';');
    const name = namePart.trim().toLowerCase();
    if (name === '') continue;
    let q = 1;
    for (const param of params) {
      const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param);
      if (match !== null) {
        const parsed = Number(match[1]);
        q = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (name === 'br') br = q;
    else if (name === 'gzip' || name === 'x-gzip') gzip = q;
    else if (name === '*') wildcard = q;
  }
  if (br < 0 && wildcard >= 0) br = wildcard;
  if (gzip < 0 && wildcard >= 0) gzip = wildcard;
  if (br <= 0 && gzip <= 0) return null;
  if (br > 0 && br >= gzip) return 'br';
  return gzip > 0 ? 'gzip' : null;
}

function baseMimeType(contentType: unknown): string {
  if (typeof contentType !== 'string') return '';
  const semi = contentType.indexOf(';');
  return (semi === -1 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
}

function chunkByteLength(chunk: unknown): number | undefined {
  if (typeof chunk === 'string') return Buffer.byteLength(chunk);
  if (chunk instanceof Uint8Array) return chunk.byteLength;
  return undefined;
}

type RawWrite = (...args: unknown[]) => boolean;
type RawEnd = (...args: unknown[]) => unknown;

function createCompressionMiddleware(): RequestHandler {
  return (req, res, next) => {
    const encoding = pickContentEncoding(req.headers['accept-encoding']);
    const originalWrite = res.write;
    const originalEnd = res.end;
    const rawWrite = res.write.bind(res) as unknown as RawWrite;
    const rawEnd = res.end.bind(res) as unknown as RawEnd;

    let mode: 'pending' | 'compress' | 'identity' = 'pending';
    let compressor: Gzip | BrotliCompress | null = null;
    let rawPaused = false;
    let callerAwaitingDrain = false;
    let pendingEndCallback: (() => void) | undefined;

    const decide = (chunkSize: number | undefined, isFinal: boolean): boolean => {
      if (res.headersSent) return false;
      const status = res.statusCode;
      // 304 has no body and the sender strips Content-Type, so the MIME type is unknown here:
      // advertise the negotiation unconditionally for caches (SEC-01).
      if (status === 304) {
        res.vary('Accept-Encoding');
        return false;
      }
      if (status < 200 || status === 204) return false;
      const mime = baseMimeType(res.getHeader('content-type'));
      if (!COMPRESSIBLE_MIME_TYPES.has(mime)) return false;
      // Compressible resources always advertise the negotiation, even when this response stays
      // identity (small body, HEAD, Range/206, pre-encoded, no-transform) — SEC-01.
      res.vary('Accept-Encoding');
      if (status === 206) return false;
      if (res.getHeader('content-encoding') !== undefined) return false;
      if (req.headers.range !== undefined) return false;
      const cacheControl = res.getHeader('cache-control');
      if (typeof cacheControl === 'string' && /no-transform/i.test(cacheControl)) return false;
      if (encoding === null || req.method === 'HEAD') return false;
      const declared = res.getHeader('content-length');
      if (declared !== undefined) {
        const length = Number(declared);
        return !(Number.isFinite(length) && length < COMPRESSION_THRESHOLD_BYTES);
      }
      if (isFinal && chunkSize !== undefined && chunkSize < COMPRESSION_THRESHOLD_BYTES) return false;
      return true;
    };

    const startCompressor = (chosen: ContentEncoding): void => {
      res.setHeader('Content-Encoding', chosen);
      // The compressed length is unknown up front: drop Content-Length and stream chunked.
      res.removeHeader('Content-Length');
      compressor =
        chosen === 'br'
          ? createBrotliCompress({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
          : createGzip({ level: 6 });
      const active = compressor;
      // Two independent backpressure signals share the `res` object:
      //  - the raw socket is full (`rawWrite` returned false) -> pause the compressor until the
      //    response emits 'drain';
      //  - the compressor's input buffer is full (`compressor.write` returned false) -> the
      //    caller waits for 'drain' on `res`, so bridge the compressor's 'drain' to `res`.
      // Without the bridge, a source piped into `res` (e.g. `express.static` streaming a file)
      // parks forever: the raw response drained already, so it never emits 'drain' itself.
      const onResDrain = (): void => {
        if (!rawPaused) return;
        rawPaused = false;
        active.resume();
      };
      const onCompressorDrain = (): void => {
        if (!callerAwaitingDrain) return;
        callerAwaitingDrain = false;
        if (!res.destroyed) res.emit('drain');
      };
      active.on('data', (chunk: Buffer) => {
        if (rawWrite(chunk) === false && !rawPaused) {
          rawPaused = true;
          active.pause();
        }
      });
      active.on('drain', onCompressorDrain);
      active.on('end', () => {
        res.off('drain', onResDrain);
        active.off('drain', onCompressorDrain);
        const callback = pendingEndCallback;
        pendingEndCallback = undefined;
        if (callback !== undefined) rawEnd(callback);
        else rawEnd();
      });
      active.on('error', (error: Error) => {
        res.off('drain', onResDrain);
        res.destroy(error);
      });
      res.on('drain', onResDrain);
      res.on('close', () => {
        if (!active.writableEnded) active.destroy();
      });
    };

    const settleMode = (firstChunk: unknown, isFinal: boolean): void => {
      if (mode !== 'pending') return;
      if (decide(chunkByteLength(firstChunk), isFinal) && encoding !== null) {
        mode = 'compress';
        startCompressor(encoding);
      } else {
        mode = 'identity';
        res.write = originalWrite;
        res.end = originalEnd;
      }
    };

    const writeToCompressor = (
      chunk: unknown,
      encOrCb?: BufferEncoding | ((error?: Error | null) => void),
      cb?: (error?: Error | null) => void,
    ): boolean => {
      const active = compressor;
      if (active === null) return false;
      let result: boolean;
      if (typeof encOrCb === 'function') result = active.write(chunk, encOrCb);
      else if (encOrCb !== undefined) result = active.write(chunk, encOrCb, cb);
      else result = active.write(chunk, cb);
      if (!result) callerAwaitingDrain = true;
      return result;
    };

    res.write = function write(this: Response, chunk: unknown, encOrCb?: BufferEncoding | ((error?: Error | null) => void), cb?: (error?: Error | null) => void): boolean {
      settleMode(chunk, false);
      if (mode === 'compress') return writeToCompressor(chunk, encOrCb, cb);
      if (typeof encOrCb === 'function') return rawWrite(chunk, encOrCb);
      if (encOrCb !== undefined) return rawWrite(chunk, encOrCb, cb);
      return rawWrite(chunk, cb);
    } as unknown as Response['write'];

    res.end = function end(this: Response, ...args: unknown[]): Response {
      let chunk: unknown;
      let encOrCb: BufferEncoding | undefined;
      let cb: (() => void) | undefined;
      if (typeof args[0] === 'function') {
        cb = args[0] as () => void;
      } else {
        chunk = args[0];
        if (typeof args[1] === 'function') cb = args[1] as () => void;
        else {
          encOrCb = args[1] as BufferEncoding | undefined;
          cb = args[2] as (() => void) | undefined;
        }
      }
      settleMode(chunk, true);
      if (mode === 'compress' && compressor !== null) {
        pendingEndCallback = cb;
        if (chunk !== undefined && chunk !== null) {
          if (encOrCb !== undefined) compressor.end(chunk, encOrCb);
          else compressor.end(chunk);
        } else {
          compressor.end();
        }
        return this;
      }
      rawEnd(...args);
      return this;
    } as unknown as Response['end'];

    next();
  };
}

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
const EVENT_PRELOAD_PATH = /^\/events\/([^/]+)\/?$/i;

/** Decoded `<id>` segment of `/events/<id>` when it is a UUID v4 (same rule as `idParamSchema`). */
function eventPreloadId(rawPath: string): string | null {
  const raw = EVENT_PRELOAD_PATH.exec(rawPath)?.[1];
  if (raw === undefined) return null;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return isUuidV4(id) ? id : null;
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Inserts the `#event-preload` data block before the first module script, else before `</head>`,
 * else appends it. `<`, `>`, `&`, U+2028 and U+2029 are `\uXXXX`-escaped inside the JSON so the
 * payload cannot close the script element; JSON.parse yields the original values.
 */
function injectEventPreload(html: string, id: string, detail: EventDetail): string {
  const json = JSON.stringify(detail).replace(
    /[<>&\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  const block = `<script type="application/json" id="event-preload" data-event-id="${escapeHtmlAttribute(id)}">${json}</script>`;
  const at =
    /<script[^>]*\btype=["']module["']/i.exec(html)?.index ?? /<\/head>/i.exec(html)?.index;
  if (at === undefined) return html + block;
  return html.slice(0, at) + block + html.slice(at);
}

function mountSpa(app: Express, spa: SpaOptions): void {
  const { distDir, loadEventDetail } = spa;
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
      const id = loadEventDetail === undefined ? null : eventPreloadId(req.path);
      if (id !== null && loadEventDetail !== undefined) {
        let html: string | null = null;
        try {
          const detail = loadEventDetail(id);
          if (detail !== null) html = injectEventPreload(readFileSync(indexHtml, 'utf8'), id, detail);
        } catch {
          // Preload is an optimisation only: any failure falls back to the plain SPA shell.
        }
        if (html !== null) {
          // res.send (not sendFile) computes a weak ETag on the injected body, keeps 304/HEAD
          // working and flows through the compression middleware like the sendFile path.
          res.type('html').send(html);
          return;
        }
      }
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
  app.use(createCompressionMiddleware());
  app.use(express.json({ limit: JSON_BODY_LIMIT_BYTES, strict: true }));
  app.use(options.csrf ?? noop);
  app.use(options.session ?? noop);
  app.use(options.rateLimit ?? noop);

  const api = Router();
  api.use(apiRouter);
  options.mount?.(api);
  app.use('/api', api);

  if (options.spa) mountSpa(app, options.spa);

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
  // Same lookup path as the public `GET /api/events/:id` route (lazy expiry + detail), on the app clock.
  const loadEventDetail = (id: string): EventDetail | null => {
    const nowIso = toIso(now());
    return withLazyExpiry(db, nowIso, () => getEventDetail(db, id));
  };
  const spaConfig: SpaOptions | null =
    webDistDir === null
      ? null
      : webDistDir !== undefined
        ? { distDir: webDistDir, loadEventDetail }
        : spa !== undefined
          ? spa === null
            ? null
            : { loadEventDetail, ...spa }
          : cfg.isProduction
            ? { distDir: DEFAULT_WEB_DIST_DIR, loadEventDetail }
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
