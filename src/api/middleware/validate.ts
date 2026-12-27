// Request validation middleware (design §8, R44). Validates body/query/params with zod schemas
// from src/shared/schemas.ts, attaches the parsed values to `res.locals.valid` (read with
// `getValid<T>(res, 'body' | 'query' | 'params')`), and forwards an AppError VALIDATION_FAILED
// with Persian field messages on failure. Unknown-key-only failures are 400 (openapi BadRequest,
// design §6/§8); other field-level schema failures are 422 (openapi ValidationError).
import type { RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import { AppError } from './errors';
import { fieldErrorsToRecord, isUnknownKeysOnly, zodIssuesToFieldErrors } from '../lib/zod-errors';

export type ValidationTarget = 'body' | 'query' | 'params';

export interface ValidateSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export interface ValidatedValues {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

const TARGETS: readonly ValidationTarget[] = ['params', 'query', 'body'];

/**
 * Parses `value` with `schema` or throws AppError VALIDATION_FAILED.
 * `targetLabel` names root-level issues (e.g. 'body', 'query', 'Idempotency-Key').
 * `status` overrides the default status (400 for unknown-key-only issues, otherwise 422).
 */
export function parseOrThrow<T>(
  schema: ZodType<T>,
  value: unknown,
  targetLabel: string = 'body',
  status?: number,
): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues;
  const fieldErrors = zodIssuesToFieldErrors(issues, targetLabel);
  throw new AppError('VALIDATION_FAILED', {
    status: status ?? (isUnknownKeysOnly(issues) ? 400 : 422),
    fields: fieldErrorsToRecord(fieldErrors),
    cause: result.error,
  });
}

export function validate(schemas: ValidateSchemas): RequestHandler {
  return (req, res, next) => {
    const valid: ValidatedValues = {};
    const fields: Record<string, string> = {};
    let hasIssues = false;
    let unknownKeysOnly = true;
    let firstError: unknown;

    for (const target of TARGETS) {
      const schema = schemas[target];
      if (!schema) continue;
      const input = target === 'body' ? req.body : target === 'query' ? req.query : req.params;
      const result = schema.safeParse(input);
      if (result.success) {
        valid[target] = result.data;
        continue;
      }
      hasIssues = true;
      firstError ??= result.error;
      if (!isUnknownKeysOnly(result.error.issues)) unknownKeysOnly = false;
      const record = fieldErrorsToRecord(zodIssuesToFieldErrors(result.error.issues, target));
      for (const [field, message] of Object.entries(record)) {
        if (!(field in fields)) fields[field] = message;
      }
    }

    if (hasIssues) {
      next(
        new AppError('VALIDATION_FAILED', {
          status: unknownKeysOnly ? 400 : 422,
          fields,
          cause: firstError,
        }),
      );
      return;
    }

    res.locals.valid = valid;
    next();
  };
}

/** Reads a value parsed by `validate()` from `res.locals.valid`. */
export function getValid<T = unknown>(res: Response, target: ValidationTarget): T {
  const valid = res.locals.valid as ValidatedValues | undefined;
  if (!valid || !(target in valid)) {
    throw new Error(`getValid(${target}): validate() did not run for this target`);
  }
  return valid[target] as T;
}
