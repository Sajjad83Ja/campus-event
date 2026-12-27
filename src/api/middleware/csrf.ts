// CSRF guard: Origin/Referer check + double-submit cookie + `X-CSRF-Token` header (design §6; R8).
//
// State-changing requests (any method other than GET/HEAD/OPTIONS) must:
//   (a) carry `Origin` equal to APP_ORIGIN, or (when Origin is absent) a `Referer` that starts with
//       APP_ORIGIN (origin boundary enforced so `http://host.evil` does not match); and
//   (b) carry `X-CSRF-Token` equal (timing-safe) to the `csrf` cookie value.
// Mismatch/missing -> 403 CSRF_FAILED (Persian message from the shared catalogue).
//
// Exemptions: `POST /api/auth/login` and `POST /api/auth/register` have no session yet, so they are
// exempt from the double-submit token and from requiring an Origin (non-browser clients omit it).
// A browser-supplied Origin on those two routes must still match APP_ORIGIN (blocks login CSRF;
// permission-matrix.md note). GET/HEAD/OPTIONS pass through.
import type { RequestHandler } from 'express';
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@shared/constants';
import type { Config } from '../config';
import { parseCookies } from '../lib/cookies';
import { timingSafeEqualStr } from '../lib/csrf-token';
import { forbidden } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT_AUTH_PATHS = new Set(['/api/auth/login', '/api/auth/register']);

/** Trims and strips trailing slashes from an origin (config already normalises via URL.origin). */
export function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function normalizePath(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  return (trimmed === '' ? '/' : trimmed).toLowerCase();
}

function refererMatchesOrigin(referer: string, expectedOrigin: string): boolean {
  const value = referer.trim();
  return value === expectedOrigin || value.startsWith(`${expectedOrigin}/`);
}

export function createCsrfMiddleware(cfg: Config): RequestHandler {
  const expectedOrigin = normalizeOrigin(cfg.appOrigin);

  return (req, _res, next) => {
    const method = req.method.toUpperCase();
    if (SAFE_METHODS.has(method)) {
      next();
      return;
    }

    const path = normalizePath(req.path);
    const origin = req.get('origin');

    if (method === 'POST' && EXEMPT_AUTH_PATHS.has(path)) {
      // Login/register: no CSRF token required; a present Origin must still match (login CSRF).
      if (origin !== undefined && normalizeOrigin(origin) !== expectedOrigin) {
        next(forbidden('CSRF_FAILED'));
        return;
      }
      next();
      return;
    }

    // (a) Origin, or Referer when Origin is absent, must match APP_ORIGIN.
    let originOk = false;
    if (origin !== undefined) {
      originOk = normalizeOrigin(origin) === expectedOrigin;
    } else {
      const referer = req.get('referer');
      if (referer !== undefined) originOk = refererMatchesOrigin(referer, expectedOrigin);
    }
    if (!originOk) {
      next(forbidden('CSRF_FAILED'));
      return;
    }

    // (b) X-CSRF-Token header must equal the csrf cookie value (timing-safe).
    const headerToken = req.get(CSRF_HEADER_NAME);
    const cookieToken = parseCookies(req.headers.cookie)[CSRF_COOKIE_NAME];
    if (!headerToken || !cookieToken || !timingSafeEqualStr(headerToken, cookieToken)) {
      next(forbidden('CSRF_FAILED'));
      return;
    }

    next();
  };
}
