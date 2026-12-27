// Expiry sweep + retention purge (design §5.4; R19). The 30 s timer (C3/server.ts) calls
// `runSweep(db, cfg, now)`; B3 payment code may reuse `expireDueHolds`. All functions are
// synchronous, idempotent, run inside one `tx()`, and are safe on an empty database.
// `now` is epoch milliseconds from the injected clock.
import type { Config } from '../../config';
import { tx, type Db } from '../../db/connection';
import { toIso } from '../../lib/time';
import { purgeLoginAttempts } from '../../middleware/rate-limit';
import { expireTimedOutAttemptsInTx } from '../payments/timeout';
import { expireDueHoldsInTx } from './lazy';

export interface PurgeCounts {
  /** `idempotency_keys` rows older than IDEMPOTENCY_TTL_HOURS deleted. */
  idempotencyKeys: number;
  /** `login_attempts` rows older than LOGIN_WINDOW_MINUTES deleted. */
  loginAttempts: number;
}

export interface SweepCounts extends PurgeCounts {
  /** Timeout-card attempts past deadline failed (order -> failed/gateway_timeout, hold released). */
  timedOutOrders: number;
  /** Active holds transitioned to `expired` (seats freed, pending orders expired). */
  expiredHolds: number;
}

/** Expires every active hold with `expires_at <= now` in one transaction. Returns holds expired. */
export function expireDueHolds(db: Db, now: number): number {
  return tx(db, () => expireDueHoldsInTx(db, now));
}

function purgeInTx(db: Db, cfg: Config, now: number): PurgeCounts {
  const idempotencyKeys = db.run(
    'DELETE FROM idempotency_keys WHERE created_at <= ?',
    toIso(now - cfg.idempotencyTtlMs),
  ).changes;
  const loginAttempts = purgeLoginAttempts(db, cfg, () => now);
  return { idempotencyKeys, loginAttempts };
}

/** Deletes expired idempotency keys (> 24 h) and login attempts (> 15 min) in one transaction. */
export function purgeExpired(db: Db, cfg: Config, now: number): PurgeCounts {
  return tx(db, () => purgeInTx(db, cfg, now));
}

/**
 * Full sweep: timeout-card expiry + due-hold expiry + retention purge in one transaction.
 * Timeout-card attempts run BEFORE lazy hold expiry, matching the read-path order in
 * `modules/payments/timeout.ts` (a due timeout fails with `gateway_timeout` and releases its
 * hold; the hold is then no longer active for `expireDueHoldsInTx`). Returns all counts.
 */
export function runSweep(db: Db, cfg: Config, now: number): SweepCounts {
  return tx(db, () => ({
    timedOutOrders: expireTimedOutAttemptsInTx(db, now),
    expiredHolds: expireDueHoldsInTx(db, now),
    ...purgeInTx(db, cfg, now),
  }));
}
