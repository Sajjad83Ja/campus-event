// Framework-light HTTP client for the Campus Event API (frozen contract api/openapi.yaml).
//
// Responsibilities:
//   - JSON encode/decode, credentials: 'same-origin'
//   - CSRF: on non-GET requests, read the `csrf` cookie (readable by JS) and send it as
//     `X-CSRF-Token`. Never sent on GET (there is no cookie read for safe methods).
//   - Error envelope `{ error: { code, message, fields?, details? } }` -> ApiError with a
//     user-facing Persian message (fallback to a generic Persian message when the body is
//     not a valid envelope).
//   - Retry idempotent GET/HEAD requests on 5xx / network failure up to 2 times. Never retry
//     mutations, never retry 4xx, never retry aborted requests.
//   - Auth hooks: 401 (except INVALID_CREDENTIALS from login) -> onUnauthorized,
//     403 (except CSRF_FAILED) -> onForbidden. The router wires these to /login?next=... and /403.
import { ERROR_MESSAGES, isErrorCode } from '@shared/error-codes';
import type { ApiErrorDetails, ErrorCode, ErrorField } from '@shared/error-codes';

export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Error codes surfaced by the client: every server code plus the client-only network failure. */
export type ApiErrorCode = ErrorCode | 'NETWORK_ERROR';

export const NETWORK_ERROR_CODE = 'NETWORK_ERROR' as const;
export const NETWORK_ERROR_MESSAGE = 'اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.';

export const CSRF_COOKIE_NAME = 'csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';

export const DEFAULT_GET_RETRIES = 2;
export const DEFAULT_RETRY_DELAY_MS = 150;

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue>;

export interface ApiErrorInit {
  status: number;
  code: ApiErrorCode;
  message: string;
  fields?: ErrorField[];
  details?: ApiErrorDetails;
  retryAfterSeconds?: number;
}

/** Normalised API failure. `status` is 0 for network failures (no HTTP response). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly fields: ErrorField[];
  readonly details?: ApiErrorDetails;
  readonly retryAfterSeconds?: number;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.fields = init.fields ?? [];
    this.details = init.details;
    this.retryAfterSeconds = init.retryAfterSeconds;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

export function isUnauthorizedError(error: unknown): error is ApiError & { status: 401 } {
  return error instanceof ApiError && error.status === 401;
}

export function isForbiddenError(error: unknown): error is ApiError & { status: 403 } {
  return error instanceof ApiError && error.status === 403;
}

/** Wrong email/password on login: a form error, never a session-expiry redirect. */
export function isInvalidCredentialsError(
  error: unknown,
): error is ApiError & { code: 'INVALID_CREDENTIALS' } {
  return error instanceof ApiError && error.code === 'INVALID_CREDENTIALS';
}

export function isNetworkError(error: unknown): error is ApiError & { code: 'NETWORK_ERROR' } {
  return error instanceof ApiError && error.code === NETWORK_ERROR_CODE;
}

export function isValidationError(
  error: unknown,
): error is ApiError & { code: 'VALIDATION_FAILED' } {
  return error instanceof ApiError && error.code === 'VALIDATION_FAILED';
}

// ---------------------------------------------------------------------------
// auth hooks (wired once by App.tsx; unit tests can reset them)
// ---------------------------------------------------------------------------

export interface AuthErrorHandlers {
  onUnauthorized?: (error: ApiError) => void;
  onForbidden?: (error: ApiError) => void;
}

let authErrorHandlers: AuthErrorHandlers = {};

export function setAuthErrorHandlers(handlers: AuthErrorHandlers): void {
  authErrorHandlers = { ...handlers };
}

export function resetAuthErrorHandlers(): void {
  authErrorHandlers = {};
}

function notifyAuthHandlers(error: ApiError): void {
  try {
    if (error.status === 401 && error.code !== 'INVALID_CREDENTIALS') {
      authErrorHandlers.onUnauthorized?.(error);
    } else if (error.status === 403 && error.code !== 'CSRF_FAILED') {
      authErrorHandlers.onForbidden?.(error);
    }
  } catch {
    // A failing navigation hook must never mask the original API error.
  }
}

// ---------------------------------------------------------------------------
// CSRF cookie
// ---------------------------------------------------------------------------

/** Reads a cookie value from document.cookie (returns null outside a browser). */
export function readCookie(name: string): string | null {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') return null;
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) {
      const raw = trimmed.slice(eq + 1);
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

export function readCsrfToken(): string | null {
  const token = readCookie(CSRF_COOKIE_NAME);
  return token && token.length > 0 ? token : null;
}

// ---------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------

export function buildQueryString(query?: QueryParams): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.append(key, String(value));
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export function buildUrl(path: string, query?: QueryParams): string {
  return `${path}${buildQueryString(query)}`;
}

/** Fills `{name}` placeholders in a contract path and URI-encodes each value. */
export function buildPath(template: string, params: Record<string, string>): string {
  return template.replace(/\{([^}]+)\}/g, (_match, key: string) => {
    const value = params[key];
    if (value === undefined) {
      throw new Error(`Missing path parameter "${key}" for ${template}`);
    }
    return encodeURIComponent(value);
  });
}

// ---------------------------------------------------------------------------
// fetch options + core request
// ---------------------------------------------------------------------------

export interface ApiFetchOptions {
  method?: HttpMethod;
  /** JSON request body. Omit for GET/HEAD/DELETE-without-body. */
  body?: unknown;
  /** Query string parameters; undefined/null/'' values are dropped. */
  query?: QueryParams;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Retries for idempotent requests. Defaults to 2 for GET/HEAD, 0 for mutations. */
  retries?: number;
  /** Base backoff between retries in ms. Defaults to 150. */
  retryDelayMs?: number;
  /** Skip the global 401/403 handlers (used by TanStack Query, which routes on its own). */
  suppressAuthHandler?: boolean;
}

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function createAbortError(signal?: AbortSignal): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError(signal));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function readJsonBody(response: Response): Promise<unknown> {
  if (response.status === 204 || response.status === 205) return undefined;
  let text = '';
  if (typeof response.text === 'function') {
    text = await response.text();
  } else if (typeof response.json === 'function') {
    return response.json();
  }
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const STATUS_FALLBACK_CODES: Record<number, ErrorCode> = {
  400: 'VALIDATION_FAILED',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'VALIDATION_FAILED',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
};

function fallbackCodeForStatus(status: number): ErrorCode {
  return STATUS_FALLBACK_CODES[status] ?? 'INTERNAL_ERROR';
}

function parseRetryAfter(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseErrorFields(value: unknown): ErrorField[] {
  if (!Array.isArray(value)) return [];
  const fields: ErrorField[] = [];
  for (const entry of value) {
    if (isRecord(entry) && typeof entry.field === 'string' && typeof entry.message === 'string') {
      fields.push({ field: entry.field, message: entry.message });
    }
  }
  return fields;
}

/** Turns a non-2xx Response into an ApiError, reading the frozen error envelope when present. */
export async function toApiError(response: Response): Promise<ApiError> {
  const status = response.status;
  const body = await readJsonBody(response).catch(() => undefined);
  const headerRetryAfter = parseRetryAfter(response.headers?.get?.('Retry-After'));

  if (isRecord(body) && isRecord(body.error)) {
    const envelope = body.error;
    const rawCode = envelope.code;
    const code: ErrorCode = isErrorCode(rawCode) ? rawCode : fallbackCodeForStatus(status);
    const message =
      typeof envelope.message === 'string' && envelope.message.length > 0
        ? envelope.message
        : ERROR_MESSAGES[code];
    const fields = parseErrorFields(envelope.fields);
    const details = isRecord(envelope.details) ? (envelope.details as ApiErrorDetails) : undefined;
    const detailRetryAfter =
      typeof details?.retryAfterSeconds === 'number' && Number.isFinite(details.retryAfterSeconds)
        ? details.retryAfterSeconds
        : undefined;

    return new ApiError({
      status,
      code,
      message,
      fields,
      details,
      retryAfterSeconds: detailRetryAfter ?? headerRetryAfter,
    });
  }

  const code = fallbackCodeForStatus(status);
  return new ApiError({
    status,
    code,
    message: ERROR_MESSAGES[code],
    retryAfterSeconds: headerRetryAfter,
  });
}

function buildRequestInit(method: HttpMethod, options: ApiFetchOptions): RequestInit {
  const headers: Record<string, string> = { Accept: 'application/json' };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  // CSRF: only unsafe methods carry the token; read the cookie fresh on every call.
  if (!SAFE_METHODS.has(method)) {
    const token = readCsrfToken();
    if (token) headers[CSRF_HEADER_NAME] = token;
  }

  if (options.headers) {
    for (const [key, value] of Object.entries(options.headers)) {
      if (value !== undefined) headers[key] = value;
    }
  }

  const init: RequestInit = {
    method,
    headers,
    credentials: 'same-origin',
  };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  if (options.signal) init.signal = options.signal;
  return init;
}

/**
 * Typed fetch wrapper. Resolves with the parsed JSON body (or undefined for 204/empty),
 * rejects with ApiError for HTTP or network failures, and rethrows AbortError on abort.
 */
export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase() as HttpMethod;
  const idempotent = SAFE_METHODS.has(method);
  const maxRetries = Math.max(
    0,
    options.retries ?? (idempotent ? DEFAULT_GET_RETRIES : 0),
  );
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const url = buildUrl(path, options.query);
  const init = buildRequestInit(method, options);

  let attempt = 0;
  for (;;) {
    let response: Response | null = null;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (isAbortError(error) || options.signal?.aborted) {
        throw isAbortError(error) ? error : createAbortError(options.signal);
      }
      response = null;
    }

    if (response === null) {
      if (idempotent && attempt < maxRetries) {
        attempt += 1;
        await delay(retryDelayMs * attempt, options.signal);
        continue;
      }
      throw new ApiError({
        status: 0,
        code: NETWORK_ERROR_CODE,
        message: NETWORK_ERROR_MESSAGE,
      });
    }

    if (response.ok) {
      return (await readJsonBody(response)) as T;
    }

    const error = await toApiError(response);
    if (idempotent && attempt < maxRetries && error.status >= 500) {
      attempt += 1;
      await delay(retryDelayMs * attempt, options.signal);
      continue;
    }

    if (!options.suppressAuthHandler) notifyAuthHandlers(error);
    throw error;
  }
}

/** Small delay helper exposed for tests and retry-aware callers. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return delay(ms, signal);
}
