// DB-backed auth rate limiting on the `login_attempts` table (design §6, ADR 0003; R7).
//
//   kinds: 'login_fail' (email + ip), 'login_ip' (ip), 'register_ip' (ip)
//   email lockout: >= LOGIN_MAX_FAILS 'login_fail' rows for the lowercased email in the last
//                  LOGIN_WINDOW_MINUTES -> 429 RATE_LIMITED with details.retryAfterSeconds and
//                  Retry-After (set by errorHandler) = seconds until the oldest in-window failure
//                  leaves the window. Checked BEFORE password verification (correct password is
//                  rejected while locked).
//   IP limit:      >= IP_MAX_AUTH_PER_WINDOW 'login_ip' + 'register_ip' rows for the IP in the
//                  window -> 429 RATE_LIMITED with retryAfterSeconds. Successful and failed
//                  attempts both count; rejected (rate-limited / CSRF-failed) requests do not.
//
// The auth service calls these helpers directly because the limits depend on the submitted email
// and on check ordering; `createRateLimitMiddleware` is the base-chain hook (populates clientIp).
import type { Request, RequestHandler } from 'express';
import type { Config } from '../config';
import type { Db } from '../db/connection';
import { parseIso, toIso, type Clock } from '../lib/time';
import { tooManyRequests } from './errors';

export type AuthIpKind = 'login_ip' | 'register_ip';

export type RateLimitConfig = Pick<Config, 'loginMaxFails' | 'loginWindowMs' | 'ipMaxAuthPerWindow'>;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Seconds until `oldestCreatedAt` falls out of the window, rounded up, at least 1. */
export function computeRetryAfterSeconds(oldestCreatedAt: string, windowMs: number, nowMs: number): number {
  const remainingMs = parseIso(oldestCreatedAt) + windowMs - nowMs;
  return Math.max(1, Math.ceil(remainingMs / 1_000));
}

/**
 * Email lockout check. Counts `login_fail` rows for the email with `created_at > now - window`
 * (a failure at exactly now - window has left the window). Throws 429 RATE_LIMITED when the
 * count reaches LOGIN_MAX_FAILS; otherwise returns.
 */
export function checkLoginEmailRate(db: Db, cfg: RateLimitConfig, email: string, now: Clock): void {
  const nowMs = now();
  const cutoff = toIso(nowMs - cfg.loginWindowMs);
  const rows = db.all<{ created_at: string }>(
    `SELECT created_at FROM login_attempts
      WHERE kind = 'login_fail' AND email = ? AND created_at > ?
      ORDER BY created_at ASC`,
    normalizeEmail(email),
    cutoff,
  );
  if (rows.length < cfg.loginMaxFails) return;
  const oldest = rows[0];
  if (!oldest) return;
  throw tooManyRequests('RATE_LIMITED', {
    details: { retryAfterSeconds: computeRetryAfterSeconds(oldest.created_at, cfg.loginWindowMs, nowMs) },
  });
}

/**
 * IP rate limit check for login + register. Counts `login_ip` and `register_ip` rows for the IP
 * within the window; throws 429 RATE_LIMITED at IP_MAX_AUTH_PER_WINDOW.
 */
export function checkAuthIpRate(db: Db, cfg: RateLimitConfig, ip: string, now: Clock): void {
  const nowMs = now();
  const cutoff = toIso(nowMs - cfg.loginWindowMs);
  const rows = db.all<{ created_at: string }>(
    `SELECT created_at FROM login_attempts
      WHERE ip = ? AND kind IN ('login_ip', 'register_ip') AND created_at > ?
      ORDER BY created_at ASC`,
    ip,
    cutoff,
  );
  if (rows.length < cfg.ipMaxAuthPerWindow) return;
  const oldest = rows[0];
  if (!oldest) return;
  throw tooManyRequests('RATE_LIMITED', {
    details: { retryAfterSeconds: computeRetryAfterSeconds(oldest.created_at, cfg.loginWindowMs, nowMs) },
  });
}

/** Records a failed login for the lowercased email (also for unknown emails, so lockout is uniform). */
export function recordLoginFail(db: Db, email: string, ip: string, now: Clock): void {
  db.run(
    "INSERT INTO login_attempts (kind, email, ip, created_at) VALUES ('login_fail', ?, ?, ?)",
    normalizeEmail(email),
    ip,
    toIso(now()),
  );
}

/** Records an IP-counted auth request ('login_ip' on login attempts, 'register_ip' on register). */
export function recordAuthIp(db: Db, ip: string, kind: AuthIpKind, now: Clock): void {
  db.run(
    'INSERT INTO login_attempts (kind, email, ip, created_at) VALUES (?, NULL, ?, ?)',
    kind,
    ip,
    toIso(now()),
  );
}

/** Clears all `login_fail` rows for an email after a successful login. Returns rows deleted. */
export function clearLoginFails(db: Db, email: string): number {
  return db.run(
    "DELETE FROM login_attempts WHERE kind = 'login_fail' AND email = ?",
    normalizeEmail(email),
  ).changes;
}

/** Purges login_attempts rows that have left the window (used by the B2 sweep). */
export function purgeLoginAttempts(db: Db, cfg: Pick<Config, 'loginWindowMs'>, now: Clock): number {
  return db.run('DELETE FROM login_attempts WHERE created_at <= ?', toIso(now() - cfg.loginWindowMs)).changes;
}

/** Client IP for rate limiting (`req.ip` honours TRUST_PROXY when configured in config.ts). */
export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/**
 * Base-chain rate-limit hook. The DB-backed auth limits are enforced inside the auth service
 * (they depend on the submitted email and must run in a specific order relative to password
 * verification), so this middleware only exposes the resolved client IP on `res.locals.clientIp`.
 */
export function createRateLimitMiddleware(): RequestHandler {
  return (req, res, next) => {
    res.locals.clientIp = clientIp(req);
    next();
  };
}
