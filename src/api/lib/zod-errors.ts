// Maps zod v4 issues to the API error envelope's `fields` (dotted path -> Persian message).
// Strict-object unknown-key issues get a Persian message instead of zod's English "Unrecognized key".
import type { ZodError } from 'zod';

export type ZodIssue = ZodError['issues'][number];

export const UNKNOWN_FIELD_MESSAGE = 'این فیلد مجاز نیست.';
export const GENERIC_INVALID_MESSAGE = 'مقدار نامعتبر است.';

const PERSIAN_RE = /[\u0600-\u06FF]/;

function issueMessage(issue: ZodIssue): string {
  if (issue.code === 'unrecognized_keys') return UNKNOWN_FIELD_MESSAGE;
  if (PERSIAN_RE.test(issue.message)) return issue.message;
  return GENERIC_INVALID_MESSAGE;
}

export interface ZodFieldError {
  field: string;
  message: string;
  code: ZodIssue['code'];
}

/** Converts issues to field errors; `rootLabel` names issues that have an empty path. */
export function zodIssuesToFieldErrors(issues: readonly ZodIssue[], rootLabel = 'body'): ZodFieldError[] {
  const out: ZodFieldError[] = [];
  const seen = new Set<string>();
  const push = (field: string, message: string, code: ZodIssue['code']): void => {
    if (seen.has(field)) return;
    seen.add(field);
    out.push({ field, message, code });
  };

  for (const issue of issues) {
    const basePath = issue.path.map(String);
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        push([...basePath, key].join('.'), UNKNOWN_FIELD_MESSAGE, issue.code);
      }
      continue;
    }
    const field = basePath.length > 0 ? basePath.join('.') : rootLabel;
    push(field, issueMessage(issue), issue.code);
  }
  return out;
}

export function fieldErrorsToRecord(errors: readonly ZodFieldError[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const { field, message } of errors) {
    if (!(field in fields)) fields[field] = message;
  }
  return fields;
}

/**
 * True when every issue is an unknown-key (strict object) rejection.
 * Per the frozen contract (openapi BadRequest, design §6/§8) unknown fields are 400;
 * field-level schema violations are 422 (ValidationError).
 */
export function isUnknownKeysOnly(issues: readonly ZodIssue[]): boolean {
  return issues.length > 0 && issues.every((issue) => issue.code === 'unrecognized_keys');
}
