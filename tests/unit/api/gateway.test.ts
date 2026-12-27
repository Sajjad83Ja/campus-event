// Unit tests for the simulated payment gateway module (@R24, @R26, @R29, @R31):
// test-card classification (spaces ignored, no Luhn), last4 extraction, deadline math
// (min with hold expiry), response outcome mapping and attempt schema validation.
import { describe, expect, it } from 'vitest';
import { VALIDATION_MESSAGES, createPaymentAttemptSchema } from '@shared/schemas';
import {
  DECLINED_CARD,
  DECLINED_CARD_LAST4,
  SUCCESS_CARD,
  SUCCESS_CARD_LAST4,
  TIMEOUT_CARD,
  TIMEOUT_CARD_LAST4,
  attemptDeadlineMs,
  attemptResponseOutcome,
  classifyCard,
  classifyStoredLast4,
  last4,
  stripCardSpaces,
} from '../../../src/api/integrations/payments/gateway';

const FIXED_NOW = new Date('2030-01-01T10:00:00.000Z');

describe('gateway card classification @R24', () => {
  it('@R24 maps the documented test cards with and without spaces', () => {
    expect(SUCCESS_CARD).toBe('4242424242424242');
    expect(DECLINED_CARD).toBe('4000000000000002');
    expect(TIMEOUT_CARD).toBe('4000000000009995');

    expect(classifyCard('4242 4242 4242 4242')).toBe('success');
    expect(classifyCard('4242424242424242')).toBe('success');
    expect(classifyCard('4000 0000 0000 0002')).toBe('declined');
    expect(classifyCard('4000000000000002')).toBe('declined');
    expect(classifyCard('4000 0000 0000 9995')).toBe('timeout');
    expect(classifyCard('4000000000009995')).toBe('timeout');
  });

  it('@R24 treats any other number as declined and strips all whitespace', () => {
    expect(classifyCard('4111 1111 1111 1111')).toBe('declined');
    expect(classifyCard('5555555555554444')).toBe('declined');
    expect(classifyCard('0000 0000 0000 0000')).toBe('declined');
    expect(classifyCard('  4242   4242 4242 4242 ')).toBe('success');
    expect(stripCardSpaces(' 4242 4242 4242 4242 ')).toBe('4242424242424242');
  });

  it('@R24 extracts last4 from spaced and unspaced numbers', () => {
    expect(last4('4242 4242 4242 4242')).toBe(SUCCESS_CARD_LAST4);
    expect(last4('4242424242424242')).toBe('4242');
    expect(last4('4000 0000 0000 0002')).toBe(DECLINED_CARD_LAST4);
    expect(last4('4000 0000 0000 9995')).toBe(TIMEOUT_CARD_LAST4);
    expect(last4('4111 1111 1111 1111')).toBe('1111');
  });

  it('@R24 maps timeout to the pending response outcome and keeps success/declined', () => {
    expect(attemptResponseOutcome('success')).toBe('success');
    expect(attemptResponseOutcome('declined')).toBe('declined');
    expect(attemptResponseOutcome('timeout')).toBe('pending');
  });

  it('@R24 classifies a stored last4 for confirm (timeout 9995, success 4242, else declined)', () => {
    expect(classifyStoredLast4('4242')).toBe('success');
    expect(classifyStoredLast4('9995')).toBe('timeout');
    expect(classifyStoredLast4('0002')).toBe('declined');
    expect(classifyStoredLast4('1111')).toBe('declined');
    expect(classifyStoredLast4(null)).toBe('declined');
  });

  it('@R24 attempt response outcome and confirm classification share the stored-last4 path and always agree', () => {
    // The attempt response outcome is `attemptResponseOutcome(classifyStoredLast4(last4(card)))` —
    // the exact classification confirm uses — so the two can never disagree.
    const attemptOutcomeFor = (cardNumber: string) =>
      attemptResponseOutcome(classifyStoredLast4(last4(cardNumber)));
    const confirmClassFor = (cardNumber: string) => classifyStoredLast4(last4(cardNumber));

    // Canonical test cards: response outcome matches what confirm does (timeout -> pending).
    expect(attemptOutcomeFor('4242 4242 4242 4242')).toBe('success');
    expect(confirmClassFor('4242 4242 4242 4242')).toBe('success');
    expect(attemptOutcomeFor('4000 0000 0000 0002')).toBe('declined');
    expect(confirmClassFor('4000 0000 0000 0002')).toBe('declined');
    expect(attemptOutcomeFor('4000 0000 0000 9995')).toBe('pending');
    expect(confirmClassFor('4000 0000 0000 9995')).toBe('timeout');

    // Documented last4-only limitation: a non-test card ending in 4242/9995 collides with the
    // test card's stored last4, and both the attempt response and confirm treat it the same way.
    expect(attemptOutcomeFor('1111 1111 1111 4242')).toBe('success');
    expect(confirmClassFor('1111 1111 1111 4242')).toBe('success');
    expect(attemptOutcomeFor('1111 1111 1111 9995')).toBe('pending');
    expect(confirmClassFor('1111 1111 1111 9995')).toBe('timeout');

    // Non-colliding non-test cards are declined by both paths.
    expect(attemptOutcomeFor('4111 1111 1111 1111')).toBe('declined');
    expect(confirmClassFor('4111 1111 1111 1111')).toBe('declined');
  });
});

describe('gateway attempt deadline math @R24 @R29', () => {
  it('@R24 uses now + payment timeout when the timeout is earlier than the hold expiry', () => {
    const now = 1_000_000;
    expect(attemptDeadlineMs(now, 120_000, now + 600_000)).toBe(now + 120_000);
  });

  it('@R24 clamps to the hold expiry when the hold expires first', () => {
    const now = 1_000_000;
    expect(attemptDeadlineMs(now, 120_000, now + 30_000)).toBe(now + 30_000);
  });

  it('@R29 handles equal timeout and hold expiry deterministically', () => {
    const now = 1_000_000;
    expect(attemptDeadlineMs(now, 60_000, now + 60_000)).toBe(now + 60_000);
    expect(attemptDeadlineMs(now, 1_000, now + 1_000)).toBe(now + 1_000);
  });
});

describe('attempt creation schema validation @R24', () => {
  const schema = createPaymentAttemptSchema(() => FIXED_NOW);
  const valid = {
    cardNumber: '4242 4242 4242 4242',
    expiry: '12/30',
    cvv2: '123',
    cardholderName: 'سارا محمدی',
  };

  function firstFieldError(input: unknown): string | undefined {
    const result = schema.safeParse(input);
    if (result.success) return undefined;
    const issue = result.error.issues[0];
    return issue?.path.map(String).join('.') ?? issue?.message;
  }

  function messageFor(input: unknown, field: string): string | undefined {
    const result = schema.safeParse(input);
    if (result.success) return undefined;
    const issue = result.error.issues.find((candidate) => candidate.path.map(String).join('.') === field);
    return issue?.message;
  }

  it('@R24 accepts a valid card and normalises the card number (spaces stripped)', () => {
    const parsed = schema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.cardNumber).toBe('4242424242424242');
      expect(parsed.data.expiry).toBe('12/30');
      expect(parsed.data.cvv2).toBe('123');
      expect(parsed.data.cardholderName).toBe('سارا محمدی');
    }
  });

  it('@R24 accepts an expiry in the current month/year and a 2-digit or 4-digit CVV2', () => {
    expect(schema.safeParse({ ...valid, expiry: '01/30', cvv2: '12' }).success).toBe(true);
    expect(schema.safeParse({ ...valid, expiry: '01/30', cvv2: '1234' }).success).toBe(true);
    expect(schema.safeParse({ ...valid, cardNumber: '4242424242424242' }).success).toBe(true);
  });

  it('@R24 rejects past expiry with the Persian expiry message', () => {
    expect(firstFieldError({ ...valid, expiry: '12/29' })).toBe('expiry');
    expect(messageFor({ ...valid, expiry: '12/29' }, 'expiry')).toBe(VALIDATION_MESSAGES.expiry);
    expect(firstFieldError({ ...valid, expiry: '13/30' })).toBe('expiry');
    expect(firstFieldError({ ...valid, expiry: '1/30' })).toBe('expiry');
    expect(firstFieldError({ ...valid, expiry: '12-30' })).toBe('expiry');
  });

  it('@R24 rejects invalid CVV2, card number and cardholder name with Persian messages', () => {
    expect(firstFieldError({ ...valid, cvv2: '1' })).toBe('cvv2');
    expect(messageFor({ ...valid, cvv2: '1' }, 'cvv2')).toBe(VALIDATION_MESSAGES.cvv2);
    expect(firstFieldError({ ...valid, cvv2: '12345' })).toBe('cvv2');
    expect(firstFieldError({ ...valid, cvv2: '12a' })).toBe('cvv2');
    expect(firstFieldError({ ...valid, cardNumber: '4242 4242 4242 424' })).toBe('cardNumber');
    expect(messageFor({ ...valid, cardNumber: '4242 4242 4242 424' }, 'cardNumber')).toBe(
      VALIDATION_MESSAGES.cardNumber,
    );
    expect(firstFieldError({ ...valid, cardNumber: '4242-4242-4242-4242' })).toBe('cardNumber');
    expect(firstFieldError({ ...valid, cardholderName: 'A' })).toBe('cardholderName');
    expect(messageFor({ ...valid, cardholderName: 'A' }, 'cardholderName')).toBe(
      VALIDATION_MESSAGES.cardholderName,
    );
  });

  it('@R24 rejects missing fields and unknown fields (strict object)', () => {
    expect(schema.safeParse({}).success).toBe(false);
    const withExtra = schema.safeParse({ ...valid, totalToman: 1000, status: 'paid' });
    expect(withExtra.success).toBe(false);
    if (!withExtra.success) {
      expect(withExtra.error.issues.some((issue) => issue.code === 'unrecognized_keys')).toBe(true);
    }
  });
});
