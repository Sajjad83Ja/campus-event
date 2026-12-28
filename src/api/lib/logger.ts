// Small structured JSON logger with a redaction layer (R47, design §7/§8).
// One JSON object per line: { time, level, msg, ...fields }. info -> stdout, warn/error -> stderr.
// Sensitive keys/values (password, token, sid, cookie, authorization, cardNumber/pan, cardholder
// name, expiry, cvv2) are replaced with "[REDACTED]". Never throws (circular objects, BigInt,
// throwing getters, bad sinks).
import { toIso } from './time';

export const REDACTED = '[REDACTED]';

export type LogLevel = 'info' | 'warn' | 'error';

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface LoggerOptions {
  /** Override output (tests capture lines here). Defaults: info -> stdout, warn/error -> stderr. */
  write?: (line: string, level: LogLevel) => void;
  /** Injectable clock for deterministic timestamps. */
  clock?: () => number;
}

const SENSITIVE_KEY_RE =
  /(password|passwd|pwd|token|secret|cookie|authorization|cardnumber|cardholder|expiry|cvv|sessionid|csrf)|^(pan|sid)$/;

const STRING_KEY_NAMES =
  '(?:x[_-]?csrf[_-]?token|authorization|set[_-]?cookie|cookie|session[_-]?id|card[_-]?number|card[_-]?holder(?:[_-]?name)?|password|passwd|pwd|token|csrf|sid|pan|expiry|cvv2?|secret)';
const SENSITIVE_KEY_VALUE_RE = new RegExp(
  `(?<![A-Za-z0-9_-])(${STRING_KEY_NAMES})("?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,;&}]+)`,
  'gi',
);
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
// 16-digit card number with optional single spaces/hyphens between digits (PAN must never be logged).
const CARD_NUMBER_RE = /(?<!\d)(?:\d[ -]?){15}\d(?!\d)/g;

const MAX_DEPTH = 8;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(normalizeKey(key));
}

/** Redacts sensitive key=value / key: value pairs, auth schemes and card numbers inside free text. */
export function redactString(value: string): string {
  return value
    .replace(AUTH_SCHEME_RE, `$1 ${REDACTED}`)
    .replace(SENSITIVE_KEY_VALUE_RE, (_match, key: string, separator: string, rawValue: string) => {
      const quote = rawValue.startsWith('"') ? '"' : rawValue.startsWith("'") ? "'" : '';
      return `${key}${separator}${quote}${REDACTED}${quote}`;
    })
    .replace(CARD_NUMBER_RE, REDACTED);
}

function sanitize(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null) return null;
  switch (typeof value) {
    case 'string':
      return redactString(value);
    case 'number':
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'undefined':
      return undefined;
    case 'symbol':
    case 'function':
      return `[${typeof value}]`;
    default:
      break;
  }

  const obj = value as object;
  if (obj instanceof Date) return Number.isNaN(obj.getTime()) ? 'Invalid Date' : obj.toISOString();
  if (depth >= MAX_DEPTH) return '[MaxDepth]';
  if (seen.has(obj)) return '[Circular]';
  seen.add(obj);
  try {
    if (obj instanceof Error) {
      const out: Record<string, unknown> = {
        name: obj.name,
        message: redactString(obj.message),
      };
      if (obj.stack) out.stack = redactString(obj.stack);
      if (obj.cause !== undefined) out.cause = sanitize(obj.cause, seen, depth + 1);
      return out;
    }
    if (Array.isArray(obj)) return obj.map((item) => sanitize(item, seen, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(obj)) {
      if (item === undefined) continue;
      out[key] = isSensitiveKey(key) ? REDACTED : sanitize(item, seen, depth + 1);
    }
    return out;
  } catch {
    return '[Unserializable]';
  } finally {
    seen.delete(obj);
  }
}

function defaultWrite(line: string, level: LogLevel): void {
  const stream = level === 'info' ? process.stdout : process.stderr;
  stream.write(`${line}\n`);
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const write = options.write ?? defaultWrite;
  const clock = options.clock ?? (() => Date.now());

  const emit = (level: LogLevel, message: string, fields?: Record<string, unknown>): void => {
    let line: string;
    try {
      const record: Record<string, unknown> = {};
      if (fields) {
        for (const [key, value] of Object.entries(fields)) {
          if (value === undefined) continue;
          record[key] = isSensitiveKey(key) ? REDACTED : sanitize(value, new WeakSet<object>(), 0);
        }
      }
      record.time = toIso(clock());
      record.level = level;
      record.msg = redactString(String(message));
      line = JSON.stringify(record);
    } catch {
      line = JSON.stringify({ time: new Date().toISOString(), level, msg: REDACTED, logError: 'unserializable' });
    }
    try {
      write(line, level);
    } catch {
      // A failing sink must never crash a request.
    }
  };

  return {
    info: (message, fields) => emit('info', message, fields),
    warn: (message, fields) => emit('warn', message, fields),
    error: (message, fields) => emit('error', message, fields),
  };
}

export const logger: Logger = createLogger();
