// Idempotency request hash for payment confirmation (design §7; R25).
// Canonical payload: `${orderId}|${attemptId}|${amountToman}` — includes the path order id so a
// key reused on another order (or with another attempt/amount) yields a different hash and is
// rejected with 422 IDEMPOTENCY_KEY_REUSED.
import { sha256Hex } from '../../lib/ids';

export function confirmRequestHash(orderId: string, attemptId: string, amountToman: number): string {
  return sha256Hex(`${orderId}|${attemptId}|${amountToman}`);
}
