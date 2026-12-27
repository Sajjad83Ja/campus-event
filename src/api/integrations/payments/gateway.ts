// Simulated payment gateway — pure card classification and attempt deadline math
// (design §7, ADR 0004; R24, R26, R29, R31).
//
// Card data (PAN, expiry, CVV2, cardholder name) lives only in request memory. This module is
// deliberately pure: it never persists, logs or throws with card values. Callers persist only
// the last 4 digits; the outcome at confirm time is derived from the stored `last4` plus the
// documented test-card table (the frozen schema has no outcome column on `payment_attempts`).
import {
  TEST_CARD_DECLINED,
  TEST_CARD_SUCCESS,
  TEST_CARD_TIMEOUT,
  type TestCardOutcome,
} from '@shared/constants';

/** Documented test cards (spaces ignored). Never stored. */
export const SUCCESS_CARD = TEST_CARD_SUCCESS; // 4242 4242 4242 4242
export const DECLINED_CARD = TEST_CARD_DECLINED; // 4000 0000 0000 0002
export const TIMEOUT_CARD = TEST_CARD_TIMEOUT; // 4000 0000 0000 9995

/** Last-4 markers stored on `payment_attempts.last4` (the only card-derived value persisted). */
export const SUCCESS_CARD_LAST4 = '4242';
export const DECLINED_CARD_LAST4 = '0002';
export const TIMEOUT_CARD_LAST4 = '9995';

/** Card class decided by the test-card table. `pending` is a response-only outcome for timeout. */
export type GatewayCardOutcome = TestCardOutcome; // 'success' | 'declined' | 'timeout'
export type AttemptResponseOutcome = 'success' | 'declined' | 'pending';

/** Removes spaces from a card number (design §7: spaces ignored; no Luhn check). */
export function stripCardSpaces(cardNumber: string): string {
  return cardNumber.replace(/\s+/g, '');
}

/**
 * Classifies a card number using the documented test-card table:
 *   4242 4242 4242 4242 -> success
 *   4000 0000 0000 9995 -> timeout
 *   4000 0000 0000 0002 -> declined
 *   anything else       -> declined
 */
export function classifyCard(cardNumber: string): GatewayCardOutcome {
  const digits = stripCardSpaces(cardNumber);
  if (digits === SUCCESS_CARD) return 'success';
  if (digits === TIMEOUT_CARD) return 'timeout';
  return 'declined';
}

/** Last 4 digits of the card number (the only card value allowed to be persisted). */
export function last4(cardNumber: string): string {
  return stripCardSpaces(cardNumber).slice(-4);
}

/**
 * Attempt outcome returned by `POST /payment-attempts`: the timeout card reports `pending`
 * until its deadline (the attempt row itself stays `created`).
 */
export function attemptResponseOutcome(outcome: GatewayCardOutcome): AttemptResponseOutcome {
  return outcome === 'timeout' ? 'pending' : outcome;
}

/**
 * Confirm-time card class derived from the stored `last4` (only last4 is persisted, per the
 * frozen schema). Documented limitation: a non-test card that happens to end in `4242` or
 * `9995` is indistinguishable from the corresponding test card after creation.
 */
export function classifyStoredLast4(storedLast4: string | null): GatewayCardOutcome {
  if (storedLast4 === SUCCESS_CARD_LAST4) return 'success';
  if (storedLast4 === TIMEOUT_CARD_LAST4) return 'timeout';
  return 'declined';
}

/**
 * Attempt deadline: `min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)` (design §7).
 * All arguments are epoch milliseconds.
 */
export function attemptDeadlineMs(nowMs: number, paymentTimeoutMs: number, holdExpiresAtMs: number): number {
  return Math.min(nowMs + paymentTimeoutMs, holdExpiresAtMs);
}
