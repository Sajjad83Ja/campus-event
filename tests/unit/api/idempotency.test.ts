// Unit tests for payment idempotency helpers (@R25): request hash stability, sensitivity to
// each field (orderId, attemptId, amountToman) and Idempotency-Key header validation.
import { describe, expect, it } from 'vitest';
import { VALIDATION_MESSAGES, idempotencyKeySchema } from '@shared/schemas';
import { sha256Hex } from '../../../src/api/lib/ids';
import { confirmRequestHash } from '../../../src/api/modules/payments/idempotency';

const ORDER_A = '11111111-1111-4111-8111-111111111111';
const ORDER_B = '22222222-2222-4222-8222-222222222222';
const ATTEMPT_A = '33333333-3333-4333-8333-333333333333';
const ATTEMPT_B = '44444444-4444-4444-8444-444444444444';

describe('confirmRequestHash @R25', () => {
  it('@R25 is a stable lowercase hex sha256 of orderId|attemptId|amountToman', () => {
    const hash = confirmRequestHash(ORDER_A, ATTEMPT_A, 240_000);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(sha256Hex(`${ORDER_A}|${ATTEMPT_A}|240000`));
    expect(confirmRequestHash(ORDER_A, ATTEMPT_A, 240_000)).toBe(hash);
  });

  it('@R25 differs when the order id changes', () => {
    expect(confirmRequestHash(ORDER_B, ATTEMPT_A, 240_000)).not.toBe(
      confirmRequestHash(ORDER_A, ATTEMPT_A, 240_000),
    );
  });

  it('@R25 differs when the attempt id changes', () => {
    expect(confirmRequestHash(ORDER_A, ATTEMPT_B, 240_000)).not.toBe(
      confirmRequestHash(ORDER_A, ATTEMPT_A, 240_000),
    );
  });

  it('@R25 differs when the amount changes', () => {
    expect(confirmRequestHash(ORDER_A, ATTEMPT_A, 1000)).not.toBe(
      confirmRequestHash(ORDER_A, ATTEMPT_A, 240_000),
    );
    expect(confirmRequestHash(ORDER_A, ATTEMPT_A, 0)).not.toBe(
      confirmRequestHash(ORDER_A, ATTEMPT_A, 240_000),
    );
  });
});

describe('Idempotency-Key schema @R25', () => {
  it('@R25 accepts UUID v4 values (case-insensitive)', () => {
    expect(idempotencyKeySchema.safeParse(ORDER_A).success).toBe(true);
    expect(idempotencyKeySchema.safeParse(ORDER_A.toUpperCase()).success).toBe(true);
  });

  it('@R25 rejects missing, non-UUID, non-v4 and oversized values with the Persian message', () => {
    for (const bad of [undefined, '', 'not-a-uuid', '11111111-1111-1111-8111-111111111111', 123]) {
      const result = idempotencyKeySchema.safeParse(bad);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(VALIDATION_MESSAGES.idempotencyKey);
      }
    }
    const tooLong = `${ORDER_A}${'a'.repeat(255)}`;
    expect(idempotencyKeySchema.safeParse(tooLong).success).toBe(false);
  });
});
