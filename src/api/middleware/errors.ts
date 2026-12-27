// Typed application errors, the error envelope and the terminal error middleware (design §8, R45).
// Never leaks stacks, SQL or internal messages to clients; 5xx details are logged server-side only.
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import {
  ERROR_MESSAGES,
  ERROR_STATUS,
  type ApiErrorBody,
  type ApiErrorDetails,
  type ApiErrorEnvelope,
  type ErrorCode,
  type ErrorField,
} from '@shared/error-codes';
import { DbError } from '../db/connection';
import { logger as defaultLogger, type Logger } from '../lib/logger';
import { fieldErrorsToRecord, isUnknownKeysOnly, zodIssuesToFieldErrors } from '../lib/zod-errors';

export interface AppErrorOptions {
  /** Override the catalogue default HTTP status. */
  status?: number;
  /** Persian user-facing message; defaults to ERROR_MESSAGES[code]. */
  message?: string;
  /** Field-level errors: dotted path -> Persian message. */
  fields?: Record<string, string>;
  /** Structured details (e.g. SEAT_UNAVAILABLE conflicts, RATE_LIMITED retryAfterSeconds). */
  details?: unknown;
  cause?: unknown;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields: Record<string, string> | undefined;
  readonly details: unknown;

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? ERROR_MESSAGES[code], options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.status = options.status ?? ERROR_STATUS[code];
    this.fields = options.fields ? { ...options.fields } : undefined;
    this.details = options.details;
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

export function badRequest(code: ErrorCode = 'VALIDATION_FAILED', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 400 });
}

export function unauthorized(code: ErrorCode = 'UNAUTHENTICATED', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 401 });
}

export function forbidden(code: ErrorCode = 'FORBIDDEN', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 403 });
}

export function notFound(code: ErrorCode = 'NOT_FOUND', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 404 });
}

export function conflict(code: ErrorCode = 'SEAT_UNAVAILABLE', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 409 });
}

export function unprocessable(code: ErrorCode = 'VALIDATION_FAILED', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 422 });
}

export function tooManyRequests(code: ErrorCode = 'RATE_LIMITED', options: AppErrorOptions = {}): AppError {
  return new AppError(code, { ...options, status: 429 });
}

export function internal(options: AppErrorOptions = {}): AppError {
  return new AppError('INTERNAL_ERROR', { ...options, status: 500 });
}

function normalizeFields(fields: Record<string, string> | ErrorField[] | undefined): ErrorField[] | undefined {
  if (!fields) return undefined;
  const list: ErrorField[] = Array.isArray(fields)
    ? fields.map((entry) => ({ field: entry.field, message: entry.message }))
    : Object.entries(fields).map(([field, message]) => ({ field, message }));
  return list.length > 0 ? list : undefined;
}

/** Builds the frozen error envelope: `{ error: { code, message, fields?, details? } }`. */
export function errorEnvelope(
  code: ErrorCode,
  message: string = ERROR_MESSAGES[code],
  fields?: Record<string, string> | ErrorField[],
  details?: unknown,
): ApiErrorEnvelope {
  const error: ApiErrorBody = { code, message };
  const normalizedFields = normalizeFields(fields);
  if (normalizedFields) error.fields = normalizedFields;
  if (details !== undefined) error.details = details as ApiErrorDetails;
  return { error };
}

/** Terminal 404: JSON envelope, never HTML. */
export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json(errorEnvelope('NOT_FOUND', ERROR_MESSAGES.NOT_FOUND));
};

/** body-parser / express.json failures (malformed JSON, strict-mode violation, too large, bad charset). */
function bodyParserFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const candidate = err as Error & { type?: unknown; status?: unknown; statusCode?: unknown };
  const type = typeof candidate.type === 'string' ? candidate.type : '';
  if (type === 'entity.parse.failed' || type === 'entity.too.large') return true;
  if (type.startsWith('encoding.') || type.startsWith('charset.')) return true;
  if (type === 'request.aborted' || type === 'request.size.invalid') return true;
  return err instanceof SyntaxError && 'body' in candidate && (candidate.status === 400 || candidate.statusCode === 400);
}

function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof DbError) return new AppError(err.code, { status: err.status, message: err.message, cause: err });
  if (err instanceof ZodError) {
    const issues = err.issues;
    const fieldErrors = zodIssuesToFieldErrors(issues, 'body');
    return new AppError('VALIDATION_FAILED', {
      status: isUnknownKeysOnly(issues) ? 400 : 422,
      fields: fieldErrorsToRecord(fieldErrors),
      cause: err,
    });
  }
  if (bodyParserFailure(err)) return new AppError('VALIDATION_FAILED', { status: 400, cause: err });
  return new AppError('INTERNAL_ERROR', { status: 500, cause: err });
}

function retryAfterSeconds(details: unknown): number | undefined {
  if (details && typeof details === 'object' && 'retryAfterSeconds' in details) {
    const value = (details as { retryAfterSeconds?: unknown }).retryAfterSeconds;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  }
  return undefined;
}

/** Express 5 error middleware: `(err, req, res, next)`. */
export function errorHandler(log: Logger = defaultLogger): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const failure = toAppError(err);
    const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined;

    if (failure.status >= 500) {
      log.error('request failed', {
        requestId,
        method: req.method,
        path: req.path,
        status: failure.status,
        code: failure.code,
        error: err,
      });
    }

    const retryAfter = retryAfterSeconds(failure.details);
    if (retryAfter !== undefined) {
      res.setHeader('Retry-After', String(Math.ceil(retryAfter)));
    }

    if (failure.code === 'INTERNAL_ERROR') {
      res.status(failure.status).json(errorEnvelope('INTERNAL_ERROR', ERROR_MESSAGES.INTERNAL_ERROR));
      return;
    }
    res.status(failure.status).json(errorEnvelope(failure.code, failure.message, failure.fields, failure.details));
  };
}
