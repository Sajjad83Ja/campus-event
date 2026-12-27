// Simulated payment gateway service: attempt creation, idempotent confirm, cancel
// (design §5.1–5.3, §7, ADR 0004; R24–R32). All SQL is parameterized; every operation is one
// synchronous `tx()` (BEGIN IMMEDIATE / COMMIT / ROLLBACK on throw).
//
// Card data never leaves request memory: only `last4` and the attempt status are stored; nothing
// here logs request bodies or card fields. The outcome at confirm time is derived from the stored
// `last4` (see integrations/payments/gateway.ts for the documented trade-off).
import type { OrderFailureReason, OrderStatus } from '@shared/constants';
import type { PaymentAttemptCreateInput, PaymentConfirmInput } from '@shared/schemas';
import { assertOwnerOrAdmin, type PublicUser } from '../../authz';
import type { Config } from '../../config';
import { tx, type Db } from '../../db/connection';
import {
  attemptDeadlineMs,
  attemptResponseOutcome,
  classifyStoredLast4,
  last4,
} from '../../integrations/payments/gateway';
import { generateTicketCode, newId } from '../../lib/ids';
import { parseIso, toIso } from '../../lib/time';
import type { ApiErrorEnvelope } from '@shared/error-codes';
import { conflict, errorEnvelope, notFound, unprocessable, type AppError } from '../../middleware/errors';
import { expireDueHoldsInTx } from '../expiry/lazy';
import {
  loadOrderRowById,
  loadTicketsForOrder,
  toOrderStatus,
  type OrderRow,
  type TicketView,
} from '../orders/service';
import { confirmRequestHash } from './idempotency';
import { expireTimedOutAttemptsInTx, releaseHoldInTx } from './timeout';

/** `PaymentAttempt` response body (api/openapi.yaml components.schemas.PaymentAttempt). */
export interface PaymentAttemptView {
  id: string;
  orderId: string;
  outcome: 'success' | 'declined' | 'pending';
  amountToman: number;
  last4: string;
  deadlineAt: string;
}

/** `PaymentConfirmResponse` body for stored/confirm responses. */
export interface ConfirmResponseBody {
  orderId: string;
  status: OrderStatus;
  failureReason?: OrderFailureReason | null;
  refundAmount?: number | null;
  tickets?: TicketView[];
}

/** Raw HTTP response (status + JSON text) so replays return the stored body verbatim. */
export interface StoredHttpResponse {
  status: number;
  body: string;
}

/** `POST /payment-cancel` response body. */
export interface CancelResponseBody {
  orderId: string;
  status: 'cancelled';
}

interface AttemptRow {
  id: string;
  order_id: string;
  status: string;
  last4: string | null;
  amount_toman: number;
  deadline_at: string;
  created_at: string;
  updated_at: string;
}

interface IdempotencyRow {
  key: string;
  order_id: string;
  request_hash: string;
  response_status: number;
  response_body: string;
  created_at: string;
}

interface HoldStateRow {
  id: string;
  status: string;
  expires_at: string;
}

function loadAttemptRow(db: Db, attemptId: string): AttemptRow | undefined {
  return db.get<AttemptRow>(
    `SELECT id, order_id, status, last4, amount_toman, deadline_at, created_at, updated_at
       FROM payment_attempts
      WHERE id = ?`,
    attemptId,
  );
}

function assertSingleChange(result: { changes: number }, label: string): void {
  if (result.changes !== 1) {
    throw new Error(`payment-confirm: expected exactly one row to change for ${label}`);
  }
}

function storeResponse(
  db: Db,
  key: string,
  orderId: string,
  requestHash: string,
  nowIso: string,
  status: number,
  body: ConfirmResponseBody | ApiErrorEnvelope,
): StoredHttpResponse {
  const text = JSON.stringify(body);
  db.run(
    `INSERT INTO idempotency_keys (key, order_id, request_hash, response_status, response_body, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    key,
    orderId,
    requestHash,
    status,
    text,
    nowIso,
  );
  return { status, body: text };
}

type AttemptTxResult = { ok: true; body: PaymentAttemptView } | { ok: false; error: AppError };

/**
 * `POST /api/orders/{id}/payment-attempts` (R24, design §7).
 * Validates the order is pending_payment with an active unexpired hold, supersedes any existing
 * `created` attempt, and inserts a single-use attempt with `amount_toman = order.total_toman` and
 * `deadline_at = min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)`. Returns 201 with the
 * decided outcome (`pending` for the timeout card before its deadline).
 */
export function createPaymentAttempt(
  db: Db,
  cfg: Config,
  now: number,
  orderId: string,
  user: PublicUser,
  input: PaymentAttemptCreateInput,
): PaymentAttemptView {
  const nowIso = toIso(now);

  // Ownership pre-check (read-only), then commit lazy expiry before the main transaction so a
  // 404/403 throw never rolls back expiry work.
  const preOrder = loadOrderRowById(db, orderId);
  if (preOrder === undefined) throw notFound('NOT_FOUND');
  assertOwnerOrAdmin(user, preOrder.user_id);
  tx(db, () => {
    expireTimedOutAttemptsInTx(db, now);
    expireDueHoldsInTx(db, now);
  });

  const result = tx<AttemptTxResult>(db, () => {
    const order = loadOrderRowById(db, orderId);
    if (order === undefined) throw notFound('NOT_FOUND');
    assertOwnerOrAdmin(user, order.user_id);

    const status = toOrderStatus(order.status);
    if (status === 'expired') {
      // The hold expired/released before payment; no ticket, no new attempt (design §7).
      return { ok: false, error: conflict('HOLD_EXPIRED') };
    }
    if (status !== 'pending_payment') {
      return { ok: false, error: conflict('ORDER_NOT_PAYABLE') };
    }

    const hold = db.get<HoldStateRow>('SELECT id, status, expires_at FROM holds WHERE id = ?', order.hold_id);
    if (hold === undefined || hold.status !== 'active' || parseIso(hold.expires_at) <= now) {
      db.run(
        "UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending_payment'",
        nowIso,
        orderId,
      );
      releaseHoldInTx(db, order.hold_id, nowIso);
      return { ok: false, error: conflict('HOLD_EXPIRED') };
    }

    // A new attempt supersedes any still-`created` attempt for this order.
    db.run(
      "UPDATE payment_attempts SET status = 'cancelled', updated_at = ? WHERE order_id = ? AND status = 'created'",
      nowIso,
      orderId,
    );

    const deadlineAt = toIso(attemptDeadlineMs(now, cfg.paymentTimeoutMs, parseIso(hold.expires_at)));
    const storedLast4 = last4(input.cardNumber);
    // The response outcome is derived from the SAME stored-last4 classification confirm uses
    // (`classifyStoredLast4`), never from the full PAN, so the attempt response and the confirm
    // outcome can never disagree. Documented last4-only limitation (frozen schema persists only
    // `last4`, no outcome column): a non-test card ending in 4242/9995 behaves like that test
    // card (e.g. 1111 1111 1111 4242 reports 'success' and pays, ...9995 reports 'pending' and
    // times out); a non-test card like 4111 1111 1111 1111 reports 'declined' and declines.
    const cardClass = classifyStoredLast4(storedLast4);
    const attemptId = newId();
    db.run(
      `INSERT INTO payment_attempts (id, order_id, status, last4, amount_toman, deadline_at, created_at, updated_at)
       VALUES (?, ?, 'created', ?, ?, ?, ?, ?)`,
      attemptId,
      orderId,
      storedLast4,
      order.total_toman,
      deadlineAt,
      nowIso,
      nowIso,
    );

    return {
      ok: true,
      body: {
        id: attemptId,
        orderId,
        outcome: attemptResponseOutcome(cardClass),
        amountToman: order.total_toman,
        last4: storedLast4,
        deadlineAt,
      },
    };
  });

  if (!result.ok) throw result.error;
  return result.body;
}

/** Shared HOLD_EXPIRED path: order -> expired (from pending_payment), release hold, store 409. */
function holdExpiredResponse(
  db: Db,
  order: OrderRow,
  key: string,
  requestHash: string,
  nowIso: string,
): StoredHttpResponse {
  db.run(
    "UPDATE orders SET status = 'expired', updated_at = ? WHERE id = ? AND status = 'pending_payment'",
    nowIso,
    order.id,
  );
  releaseHoldInTx(db, order.hold_id, nowIso);
  return storeResponse(db, key, order.id, requestHash, nowIso, 409, errorEnvelope('HOLD_EXPIRED'));
}

/**
 * `POST /api/orders/{id}/payment-confirm` (R25–R27, R29–R31; design §7).
 * One transaction: ownership -> idempotency lookup (replay / reuse) -> timeout + lazy expiry ->
 * amount check -> terminal order handling -> attempt single-use check -> hold check -> outcome.
 * Stored responses: every 200 outcome and the 409 HOLD_EXPIRED; validation failures and
 * deterministic 409 ORDER_NOT_PAYABLE / PAYMENT_ATTEMPT_USED / 422s are never stored.
 */
export function confirmPayment(
  db: Db,
  now: number,
  orderId: string,
  user: PublicUser,
  idempotencyKey: string,
  input: PaymentConfirmInput,
): StoredHttpResponse {
  const nowIso = toIso(now);
  const requestHash = confirmRequestHash(orderId, input.attemptId, input.amountToman);

  // Ownership pre-check (read-only) so a non-owner never triggers expiry work or sees a stored reply.
  const preOrder = loadOrderRowById(db, orderId);
  if (preOrder === undefined) throw notFound('NOT_FOUND');
  assertOwnerOrAdmin(user, preOrder.user_id);

  // Lazy timeout-attempt + hold expiry commits even when the confirm below ends in a thrown
  // error (409 ORDER_NOT_PAYABLE / PAYMENT_ATTEMPT_USED, 422 AMOUNT_MISMATCH): those errors roll
  // back the main transaction, and the expiry side effects must not be undone with it.
  tx(db, () => {
    expireTimedOutAttemptsInTx(db, now, input.attemptId);
    expireDueHoldsInTx(db, now);
  });

  return tx<StoredHttpResponse>(db, () => {
    const preOrder = loadOrderRowById(db, orderId);
    if (preOrder === undefined) throw notFound('NOT_FOUND');
    assertOwnerOrAdmin(user, preOrder.user_id);

    // 1. Idempotency lookup by key: same payload -> replay stored response verbatim; different -> 422.
    const existing = db.get<IdempotencyRow>(
      `SELECT key, order_id, request_hash, response_status, response_body, created_at
         FROM idempotency_keys
        WHERE key = ?`,
      idempotencyKey,
    );
    if (existing !== undefined) {
      if (existing.request_hash === requestHash) {
        return { status: existing.response_status, body: existing.response_body };
      }
      throw unprocessable('IDEMPOTENCY_KEY_REUSED');
    }

    // 2. Timeout-attempt expiry (excluding this attempt so a confirm at/after its deadline can
    //    return the timeout outcome) + lazy hold expiry.
    expireTimedOutAttemptsInTx(db, now, input.attemptId);
    expireDueHoldsInTx(db, now);

    const order = loadOrderRowById(db, orderId);
    if (order === undefined) throw notFound('NOT_FOUND');

    // 3. Amount is compared to the stored snapshot; never used to set the price (R31).
    if (input.amountToman !== order.total_toman) {
      throw unprocessable('AMOUNT_MISMATCH');
    }

    const status = toOrderStatus(order.status);

    // 4. Paid/refunded: return current state with tickets under this key, no state change (R25).
    if (status === 'paid' || status === 'refunded') {
      const body: ConfirmResponseBody = {
        orderId,
        status,
        tickets: loadTicketsForOrder(db, orderId),
      };
      if (status === 'refunded') body.refundAmount = order.refund_amount;
      return storeResponse(db, idempotencyKey, orderId, requestHash, nowIso, 200, body);
    }

    // 5. Failed/cancelled: deterministic 409 ORDER_NOT_PAYABLE, not stored (R27, R29).
    if (status === 'failed' || status === 'cancelled') {
      throw conflict('ORDER_NOT_PAYABLE');
    }

    // 6. Expired: the hold TTL elapsed before confirmation. With a valid single-use `created`
    //    attempt for this order -> 409 HOLD_EXPIRED, stored (R30). Any other attempt state
    //    (missing, foreign, timed_out/used/cancelled) -> deterministic 409 ORDER_NOT_PAYABLE
    //    (design §5.3), not stored.
    if (status === 'expired') {
      const attempt = loadAttemptRow(db, input.attemptId);
      if (attempt === undefined || attempt.order_id !== orderId || attempt.status !== 'created') {
        throw conflict('ORDER_NOT_PAYABLE');
      }
      releaseHoldInTx(db, order.hold_id, nowIso);
      return storeResponse(db, idempotencyKey, orderId, requestHash, nowIso, 409, errorEnvelope('HOLD_EXPIRED'));
    }

    // 7. pending_payment: the attempt must exist, belong to this order and be single-use `created`.
    const attempt = loadAttemptRow(db, input.attemptId);
    if (attempt === undefined || attempt.order_id !== orderId) throw conflict('PAYMENT_ATTEMPT_USED');
    if (attempt.status === 'timed_out') throw conflict('ORDER_NOT_PAYABLE');
    if (attempt.status !== 'created') throw conflict('PAYMENT_ATTEMPT_USED');

    // 8. Hold must still be active and unexpired; otherwise expire the order and store 409 (R30).
    const hold = db.get<HoldStateRow>('SELECT id, status, expires_at FROM holds WHERE id = ?', order.hold_id);
    if (hold === undefined || hold.status !== 'active' || parseIso(hold.expires_at) <= now) {
      return holdExpiredResponse(db, order, idempotencyKey, requestHash, nowIso);
    }

    const cardClass = classifyStoredLast4(attempt.last4);

    if (cardClass === 'timeout') {
      // Before the deadline: no state change, 200 pending_payment (client polls GET /orders/{id}).
      if (now < parseIso(attempt.deadline_at)) {
        return storeResponse(db, idempotencyKey, orderId, requestHash, nowIso, 200, {
          orderId,
          status: 'pending_payment',
        });
      }
      // At/after the deadline: timeout outcome (R29).
      assertSingleChange(
        db.run(
          "UPDATE payment_attempts SET status = 'timed_out', updated_at = ? WHERE id = ? AND status = 'created'",
          nowIso,
          attempt.id,
        ),
        'attempt timed_out',
      );
      assertSingleChange(
        db.run(
          `UPDATE orders SET status = 'failed', failure_reason = 'gateway_timeout', updated_at = ?
            WHERE id = ? AND status = 'pending_payment'`,
          nowIso,
          orderId,
        ),
        'order failed (gateway_timeout)',
      );
      releaseHoldInTx(db, order.hold_id, nowIso);
      return storeResponse(db, idempotencyKey, orderId, requestHash, nowIso, 200, {
        orderId,
        status: 'failed',
        failureReason: 'gateway_timeout',
      });
    }

    if (cardClass === 'declined') {
      // Declined: order failed, hold released, seats available, no ticket (R27).
      assertSingleChange(
        db.run(
          "UPDATE payment_attempts SET status = 'declined', updated_at = ? WHERE id = ? AND status = 'created'",
          nowIso,
          attempt.id,
        ),
        'attempt declined',
      );
      assertSingleChange(
        db.run(
          `UPDATE orders SET status = 'failed', failure_reason = 'declined', updated_at = ?
            WHERE id = ? AND status = 'pending_payment'`,
          nowIso,
          orderId,
        ),
        'order failed (declined)',
      );
      releaseHoldInTx(db, order.hold_id, nowIso);
      return storeResponse(db, idempotencyKey, orderId, requestHash, nowIso, 200, {
        orderId,
        status: 'failed',
        failureReason: 'declined',
      });
    }

    // Success (R26): order paid, hold converted, seats sold, one ticket per seat, attempt succeeded.
    assertSingleChange(
      db.run(
        "UPDATE orders SET status = 'paid', paid_at = ?, updated_at = ? WHERE id = ? AND status = 'pending_payment'",
        nowIso,
        nowIso,
        orderId,
      ),
      'order paid',
    );
    const converted = db.run(
      `UPDATE holds SET status = 'converted', updated_at = ?
        WHERE id = ? AND status = 'active' AND expires_at > ?`,
      nowIso,
      order.hold_id,
      nowIso,
    );
    if (converted.changes !== 1) throw conflict('HOLD_EXPIRED');

    const seatRows = db.all<{ seat_id: string }>(
      'SELECT seat_id FROM hold_seats WHERE hold_id = ? AND active = 1',
      order.hold_id,
    );
    const seatIds = seatRows.map((row) => row.seat_id);
    if (seatIds.length !== order.seat_count) throw conflict('SEAT_UNAVAILABLE');
    const placeholders = seatIds.map(() => '?').join(', ');
    const sold = db.run(
      `UPDATE seats SET status = 'sold'
        WHERE id IN (${placeholders}) AND status = 'held' AND event_id = ?`,
      ...seatIds,
      order.event_id,
    );
    if (sold.changes !== order.seat_count) throw conflict('SEAT_UNAVAILABLE');
    db.run('UPDATE hold_seats SET active = 0 WHERE hold_id = ? AND active = 1', order.hold_id);

    const insertTicket = db.prepare(
      `INSERT INTO tickets (id, code, order_id, user_id, seat_id, event_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'valid', ?)`,
    );
    for (const seatId of seatIds) {
      insertTicket.run(newId(), generateTicketCode(), orderId, order.user_id, seatId, order.event_id, nowIso);
    }
    assertSingleChange(
      db.run(
        "UPDATE payment_attempts SET status = 'succeeded', updated_at = ? WHERE id = ? AND status = 'created'",
        nowIso,
        attempt.id,
      ),
      'attempt succeeded',
    );

    const tickets = loadTicketsForOrder(db, orderId);
    return storeResponse(db, idempotencyKey, orderId, requestHash, nowIso, 200, {
      orderId,
      status: 'paid',
      tickets,
    });
  });
}

/**
 * `POST /api/orders/{id}/payment-cancel` (R28; design §7).
 * pending_payment -> cancelled, current `created` attempt -> cancelled, hold released, seats
 * available. Already cancelled is idempotent 200; any other terminal status -> 409 ORDER_NOT_PAYABLE.
 */
export function cancelPayment(db: Db, now: number, orderId: string, user: PublicUser): CancelResponseBody {
  const nowIso = toIso(now);

  // Ownership pre-check (read-only), then commit lazy expiry before the main transaction so a
  // 409 ORDER_NOT_PAYABLE rollback never undoes it.
  const preOrder = loadOrderRowById(db, orderId);
  if (preOrder === undefined) throw notFound('NOT_FOUND');
  assertOwnerOrAdmin(user, preOrder.user_id);
  tx(db, () => {
    expireTimedOutAttemptsInTx(db, now);
    expireDueHoldsInTx(db, now);
  });

  return tx<CancelResponseBody>(db, () => {
    const order = loadOrderRowById(db, orderId);
    if (order === undefined) throw notFound('NOT_FOUND');
    assertOwnerOrAdmin(user, order.user_id);

    const status = toOrderStatus(order.status);
    if (status === 'cancelled') return { orderId, status: 'cancelled' };
    if (status !== 'pending_payment') throw conflict('ORDER_NOT_PAYABLE');

    assertSingleChange(
      db.run(
        "UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending_payment'",
        nowIso,
        orderId,
      ),
      'order cancelled',
    );
    db.run(
      "UPDATE payment_attempts SET status = 'cancelled', updated_at = ? WHERE order_id = ? AND status = 'created'",
      nowIso,
      orderId,
    );
    releaseHoldInTx(db, order.hold_id, nowIso);
    return { orderId, status: 'cancelled' };
  });
}
