// Runtime configuration loaded once from the environment (design §14). Never re-read at call time.
// `loadConfig(env)` is pure and injectable so tests never depend on the developer's .env.
import {
  DEFAULT_APP_ORIGIN_DEV,
  DEFAULT_APP_ORIGIN_PROD,
  DEFAULT_DATABASE_PATH,
  DEFAULT_HOLD_LIMIT,
  DEFAULT_HOLD_TTL_SECONDS,
  DEFAULT_IDEMPOTENCY_TTL_HOURS,
  DEFAULT_IP_MAX_AUTH_PER_WINDOW,
  DEFAULT_LOGIN_MAX_FAILS,
  DEFAULT_LOGIN_WINDOW_MINUTES,
  DEFAULT_MAX_SEATS_PER_HOLD,
  DEFAULT_PAYMENT_TIMEOUT_SECONDS,
  DEFAULT_PORT,
  DEFAULT_SESSION_ABSOLUTE_HOURS,
  DEFAULT_SESSION_IDLE_HOURS,
  MAX_SEATS_PER_EVENT,
} from '@shared/constants';

export type NodeEnv = 'development' | 'production' | 'test';

export interface Config {
  port: number;
  nodeEnv: NodeEnv;
  isProduction: boolean;
  databasePath: string;
  /** Normalised site origin (no trailing slash), e.g. `http://localhost:5173`. */
  appOrigin: string;
  holdTtlSeconds: number;
  holdTtlMs: number;
  paymentTimeoutSeconds: number;
  paymentTimeoutMs: number;
  sessionAbsoluteHours: number;
  sessionAbsoluteMs: number;
  sessionIdleHours: number;
  sessionIdleMs: number;
  holdLimit: number;
  maxSeatsPerHold: number;
  loginMaxFails: number;
  loginWindowMinutes: number;
  loginWindowMs: number;
  ipMaxAuthPerWindow: number;
  idempotencyTtlHours: number;
  idempotencyTtlMs: number;
  /** Express `trust proxy` value; `false` when TRUST_PROXY is unset (design §6). */
  trustProxy: boolean | number;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Env = Record<string, string | undefined>;

function readInt(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const text = raw.trim();
  const value = /^[+-]?\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function readNodeEnv(env: Env): NodeEnv {
  const raw = env.NODE_ENV?.trim();
  if (!raw) return 'development';
  if (raw === 'development' || raw === 'production' || raw === 'test') return raw;
  throw new ConfigError("NODE_ENV must be 'development', 'production' or 'test'");
}

function readAppOrigin(env: Env, isProduction: boolean): string {
  const fallback = isProduction ? DEFAULT_APP_ORIGIN_PROD : DEFAULT_APP_ORIGIN_DEV;
  const raw = env.APP_ORIGIN?.trim();
  if (!raw) return fallback;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError('APP_ORIGIN must be a valid http(s) origin, e.g. http://localhost:5173');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') {
    throw new ConfigError('APP_ORIGIN must be a valid http(s) origin, e.g. http://localhost:5173');
  }
  return url.origin;
}

function readTrustProxy(env: Env): boolean | number {
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false' || lower === '0') return false;
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    if (Number.isSafeInteger(hops) && hops >= 0 && hops <= 100) return hops === 0 ? false : hops;
  }
  throw new ConfigError('TRUST_PROXY must be a hop count (e.g. 1) or true/false');
}

function readDatabasePath(env: Env): string {
  const raw = env.DATABASE_PATH?.trim();
  return raw ? raw : DEFAULT_DATABASE_PATH;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const nodeEnv = readNodeEnv(env);
  const isProduction = nodeEnv === 'production';

  const port = readInt(env, 'PORT', DEFAULT_PORT, 1, 65_535);
  const holdTtlSeconds = readInt(env, 'HOLD_TTL_SECONDS', DEFAULT_HOLD_TTL_SECONDS, 1, 86_400);
  const paymentTimeoutSeconds = readInt(env, 'PAYMENT_TIMEOUT_SECONDS', DEFAULT_PAYMENT_TIMEOUT_SECONDS, 1, 3_600);
  const sessionAbsoluteHours = readInt(env, 'SESSION_ABSOLUTE_HOURS', DEFAULT_SESSION_ABSOLUTE_HOURS, 1, 720);
  const sessionIdleHours = readInt(env, 'SESSION_IDLE_HOURS', DEFAULT_SESSION_IDLE_HOURS, 1, 720);
  if (sessionIdleHours > sessionAbsoluteHours) {
    throw new ConfigError('SESSION_IDLE_HOURS must not exceed SESSION_ABSOLUTE_HOURS');
  }
  const holdLimit = readInt(env, 'HOLD_LIMIT', DEFAULT_HOLD_LIMIT, 1, 100);
  const maxSeatsPerHold = readInt(env, 'MAX_SEATS_PER_HOLD', DEFAULT_MAX_SEATS_PER_HOLD, 1, MAX_SEATS_PER_EVENT);
  const loginMaxFails = readInt(env, 'LOGIN_MAX_FAILS', DEFAULT_LOGIN_MAX_FAILS, 1, 1_000);
  const loginWindowMinutes = readInt(env, 'LOGIN_WINDOW_MINUTES', DEFAULT_LOGIN_WINDOW_MINUTES, 1, 1_440);
  const ipMaxAuthPerWindow = readInt(env, 'IP_MAX_AUTH_PER_WINDOW', DEFAULT_IP_MAX_AUTH_PER_WINDOW, 1, 100_000);
  const idempotencyTtlHours = readInt(env, 'IDEMPOTENCY_TTL_HOURS', DEFAULT_IDEMPOTENCY_TTL_HOURS, 1, 8_760);

  return Object.freeze({
    port,
    nodeEnv,
    isProduction,
    databasePath: readDatabasePath(env),
    appOrigin: readAppOrigin(env, isProduction),
    holdTtlSeconds,
    holdTtlMs: holdTtlSeconds * 1_000,
    paymentTimeoutSeconds,
    paymentTimeoutMs: paymentTimeoutSeconds * 1_000,
    sessionAbsoluteHours,
    sessionAbsoluteMs: sessionAbsoluteHours * 3_600_000,
    sessionIdleHours,
    sessionIdleMs: sessionIdleHours * 3_600_000,
    holdLimit,
    maxSeatsPerHold,
    loginMaxFails,
    loginWindowMinutes,
    loginWindowMs: loginWindowMinutes * 60_000,
    ipMaxAuthPerWindow,
    idempotencyTtlHours,
    idempotencyTtlMs: idempotencyTtlHours * 3_600_000,
    trustProxy: readTrustProxy(env),
  });
}

/** Config built purely from the documented defaults (ignores the ambient environment). */
export function defaultConfig(): Config {
  return loadConfig({});
}
