// Payment-side expiry helpers (design §7 timeout rule; R19, R27, R28, R29, R30).
// All functions run INSIDE the caller's transaction (never issue BEGIN/COMMIT themselves).
//
// `expireTimedOutAttemptsInTx` is exported for the 30 s sweep / startup (C3) and is also called
// at the start of every orders/payments read and write transaction, right before lazy hold expiry.
//
// Timeout detection: only `payment_attempts.last4` is stored (PAN is never persisted), so a
// timeout-card attempt is identified by `last4 = '9995'` and `deadline_at <= now`. That is the
// documented trade-off of the frozen schema; a declined/other card attempt left `created` is
// simply superseded when the student opens a new attempt (or expires with its hold).
import type { Db } from '../../db/connection';
import { TIMEOUT_CARD_LAST4 } from '../../integrations/payments/gateway';
import { toIso } from '../../lib/time';

/**
 * Releases a hold idempotently: its still-held seats go back to `available`, `hold_seats.active`
 * becomes 0 and an `active` hold becomes `released`. Already released/expired/converted holds
 * are left unchanged. `nowIso` is the ISO timestamp from the caller's injected clock.
 */
export function releaseHoldInTx(db: Db, holdId: string, nowIso: string): void {
  db.run(
    `UPDATE seats SET status = 'available'
      WHERE status = 'held'
        AND id IN (SELECT seat_id FROM hold_seats WHERE hold_id = ? AND active = 1)`,
    holdId,
  );
  db.run('UPDATE hold_seats SET active = 0 WHERE hold_id = ? AND active = 1', holdId);
  db.run(
    "UPDATE holds SET status = 'released', updated_at = ? WHERE id = ? AND status = 'active'",
    nowIso,
    holdId,
  );
}

/**
 * Fails every pending_payment order whose timeout-card attempt has reached its deadline
 * (`deadline_at <= now`): attempt -> `timed_out`, order -> `failed` (reason `gateway_timeout`),
 * hold released (seats available, hold_seats.active = 0).
 *
 * `excludeAttemptId` lets `payment-confirm` skip the attempt it is about to process itself, so
 * a confirm arriving at/after the deadline can return the 200 `failed/gateway_timeout` outcome
 * (design §7 timeout rule) instead of being pre-empted into 409 ORDER_NOT_PAYABLE. A later
 * confirm after a read/sweep already timed it out sees the failed order -> 409 ORDER_NOT_PAYABLE.
 *
 * Returns the number of orders transitioned to `failed`. Idempotent.
 */
export function expireTimedOutAttemptsInTx(db: Db, now: number, excludeAttemptId?: string): number {
  const nowIso = toIso(now);
  const due = db.all<{ id: string; order_id: string; hold_id: string }>(
    `SELECT pa.id, pa.order_id, o.hold_id
       FROM payment_attempts pa
       JOIN orders o ON o.id = pa.order_id
      WHERE pa.status = 'created'
        AND pa.last4 = ?
        AND pa.deadline_at <= ?
        AND o.status = 'pending_payment'`,
    TIMEOUT_CARD_LAST4,
    nowIso,
  );

  let failedOrders = 0;
  for (const row of due) {
    if (excludeAttemptId !== undefined && row.id === excludeAttemptId) continue;
    const attempt = db.run(
      "UPDATE payment_attempts SET status = 'timed_out', updated_at = ? WHERE id = ? AND status = 'created'",
      nowIso,
      row.id,
    );
    if (attempt.changes !== 1) continue;
    const order = db.run(
      `UPDATE orders SET status = 'failed', failure_reason = 'gateway_timeout', updated_at = ?
        WHERE id = ? AND status = 'pending_payment'`,
      nowIso,
      row.order_id,
    );
    if (order.changes === 1) {
      failedOrders += 1;
      releaseHoldInTx(db, row.hold_id, nowIso);
    }
  }
  return failedOrders;
}
