// Cookie parsing/serialization (design §6). No Domain attribute.
// Session `sid`: HttpOnly; SameSite=Lax; Path=/; Secure in production; Max-Age = session absolute.
// CSRF `csrf`: JS-readable (no HttpOnly); SameSite=Lax; Path=/; Secure in production.
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from '@shared/constants';
import type { Config } from '../config';

export type SameSite = 'Lax' | 'Strict' | 'None';

export interface CookieOptions {
  /** Max-Age in seconds; omitted -> session cookie. */
  maxAgeSeconds?: number;
  httpOnly?: boolean;
  sameSite?: SameSite;
  secure?: boolean;
  path?: string;
}

/** Minimal response surface used by setCookie/clearCookie (Express Response satisfies it). */
export interface CookieResponse {
  append(field: string, value: string): unknown;
}

const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
// RFC 6265 cookie-octet: printable ASCII without whitespace, `"`, `,`, `;` and `\`.
const COOKIE_VALUE_RE = /^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]*$/;
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Parses a `Cookie` request header. First occurrence of a name wins; malformed pairs are skipped. */
export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (!name || UNSAFE_OBJECT_KEYS.has(name) || Object.prototype.hasOwnProperty.call(cookies, name)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep the raw value when percent-encoding is malformed.
    }
    cookies[name] = value;
  }
  return cookies;
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  if (!COOKIE_NAME_RE.test(name)) throw new TypeError(`Invalid cookie name: ${name}`);
  if (!COOKIE_VALUE_RE.test(value)) throw new TypeError(`Invalid cookie value for ${name}`);
  const path = options.path ?? '/';
  if (!path.startsWith('/')) throw new TypeError('Cookie path must start with "/"');

  const parts = [`${name}=${value}`, `Path=${path}`];
  if (options.maxAgeSeconds !== undefined) {
    if (!Number.isFinite(options.maxAgeSeconds)) throw new TypeError('Cookie maxAgeSeconds must be finite');
    parts.push(`Max-Age=${Math.max(0, Math.trunc(options.maxAgeSeconds))}`);
  }
  if (options.httpOnly) parts.push('HttpOnly');
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`);
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

export function setCookie(res: CookieResponse, name: string, value: string, options: CookieOptions = {}): void {
  res.append('Set-Cookie', serializeCookie(name, value, options));
}

export function clearCookie(res: CookieResponse, name: string, options: CookieOptions = {}): void {
  const serialized = serializeCookie(name, '', { ...options, maxAgeSeconds: 0 });
  res.append('Set-Cookie', `${serialized}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`);
}

export type CookieConfig = Pick<Config, 'isProduction' | 'sessionAbsoluteMs'>;

function baseCookieOptions(isProduction: boolean): CookieOptions {
  return { sameSite: 'Lax', secure: isProduction, path: '/' };
}

export function sessionCookieOptions(cfg: CookieConfig): CookieOptions {
  return {
    ...baseCookieOptions(cfg.isProduction),
    httpOnly: true,
    maxAgeSeconds: Math.floor(cfg.sessionAbsoluteMs / 1_000),
  };
}

export function csrfCookieOptions(cfg: CookieConfig): CookieOptions {
  return {
    ...baseCookieOptions(cfg.isProduction),
    httpOnly: false,
    maxAgeSeconds: Math.floor(cfg.sessionAbsoluteMs / 1_000),
  };
}

export function setSessionCookie(res: CookieResponse, token: string, cfg: CookieConfig): void {
  setCookie(res, SESSION_COOKIE_NAME, token, sessionCookieOptions(cfg));
}

export function clearSessionCookie(res: CookieResponse, cfg: Pick<Config, 'isProduction'>): void {
  clearCookie(res, SESSION_COOKIE_NAME, { ...baseCookieOptions(cfg.isProduction), httpOnly: true });
}

export function setCsrfCookie(res: CookieResponse, token: string, cfg: CookieConfig): void {
  setCookie(res, CSRF_COOKIE_NAME, token, csrfCookieOptions(cfg));
}

export function clearCsrfCookie(res: CookieResponse, cfg: Pick<Config, 'isProduction'>): void {
  clearCookie(res, CSRF_COOKIE_NAME, { ...baseCookieOptions(cfg.isProduction), httpOnly: false });
}
