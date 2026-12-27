import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_MESSAGES, ERROR_STATUS, isErrorCode } from '@shared/index';

describe('error catalogue @R45', () => {
  it('@R45 every error code has a Persian message and an HTTP status', () => {
    expect(ERROR_CODES).toHaveLength(22);
    for (const code of ERROR_CODES) {
      expect(ERROR_MESSAGES[code], code).toMatch(/[\u0600-\u06FF]/);
      expect(ERROR_STATUS[code], code).toBeGreaterThanOrEqual(400);
      expect(ERROR_STATUS[code], code).toBeLessThan(600);
    }
  });

  it('@R45 covers the design §8 catalogue and isErrorCode guards unknown strings', () => {
    for (const code of [
      'VALIDATION_FAILED',
      'INVALID_CREDENTIALS',
      'EMAIL_TAKEN',
      'UNAUTHENTICATED',
      'SESSION_EXPIRED',
      'FORBIDDEN',
      'CSRF_FAILED',
      'NOT_FOUND',
      'RATE_LIMITED',
      'HOLD_LIMIT',
      'SEAT_UNAVAILABLE',
      'SEAT_NOT_IN_EVENT',
      'EVENT_CANCELLED',
      'EVENT_STARTED',
      'HOLD_EXPIRED',
      'HOLD_NOT_FOUND',
      'ORDER_NOT_PAYABLE',
      'AMOUNT_MISMATCH',
      'IDEMPOTENCY_KEY_REUSED',
      'PAYMENT_ATTEMPT_USED',
      'SEAT_IN_USE',
      'INTERNAL_ERROR',
    ]) {
      expect(isErrorCode(code), code).toBe(true);
    }
    expect(isErrorCode('NOPE')).toBe(false);
    expect(isErrorCode(undefined)).toBe(false);
    expect(ERROR_STATUS.INTERNAL_ERROR).toBe(500);
    expect(ERROR_STATUS.HOLD_LIMIT).toBe(429);
  });
});
