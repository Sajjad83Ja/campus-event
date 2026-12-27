// Lazy hold expiry (design §5.4, R19, I5).
// Runs inside the caller's transaction — never issues BEGIN/COMMIT here, so it can be called
// from `tx(db, ...)` or `withLazyExpiry(db, now, fn)` together with the read/claim it precedes.
import { tx, type Db } from '../../db/connection';
import { toIso } from '../../lib/time';

/** ISO-8601 UTC timestamp string or epoch milliseconds. */
export type ExpiryTime = string | number;

function toNowIso(now: ExpiryTime): string {
  return typeof now === 'number' ? toIso(now) : now;
}

/**
 * Expires every active hold whose `expires_at <= now` (design §5.4, exact statement order):
 *   1. seats held by a due active hold -> `available`
 *   2. `hold_seats` rows of due active holds -> `active = 0`
 *   3. due active holds -> `status = 'expired'`, `updated_at = now`
 *   4. `pending_payment` orders whose hold is `expired` -> `status = 'expired'`, `updated_at = now`
 * Idempotent: a second call changes nothing. Call inside `tx()` (the caller owns the
 * BEGIN IMMEDIATE / COMMIT) so expiry and the following read/claim are one atomic unit.
 * Returns the number of holds transitioned to `expired` by this call.
 */
export function expireDueHoldsInTx(db: Db, now: ExpiryTime): number {
  const nowIso = toNowIso(now);

  db.run(
    `UPDATE seats SET status = 'available'
      WHERE status = 'held' AND id IN (
        SELECT hs.seat_id FROM hold_seats hs JOIN holds h ON h.id = hs.hold_id
         WHERE hs.active = 1 AND h.status = 'active' AND h.expires_at <= ?)`,
    nowIso,
  );

  db.run(
    `UPDATE hold_seats SET active = 0
      WHERE hold_id IN (SELECT id FROM holds WHERE status = 'active' AND expires_at <= ?)`,
    nowIso,
  );

  const expired = db.run(
    `UPDATE holds SET status = 'expired', updated_at = ?
      WHERE status = 'active' AND expires_at <= ?`,
    nowIso,
    nowIso,
  );

  db.run(
    `UPDATE orders SET status = 'expired', updated_at = ?
      WHERE status = 'pending_payment' AND hold_id IN (SELECT id FROM holds WHERE status = 'expired')`,
    nowIso,
  );

  return expired.changes;
}

/**
 * Convenience wrapper: runs `expireDueHoldsInTx(db, now)` and then `fn()` inside one transaction
 * (`tx()` uses BEGIN IMMEDIATE at top level and a SAVEPOINT when already inside a transaction).
 */
export function withLazyExpiry<T>(db: Db, now: ExpiryTime, fn: () => T): T {
  return tx(db, () => {
    expireDueHoldsInTx(db, now);
    return fn();
  });
}
