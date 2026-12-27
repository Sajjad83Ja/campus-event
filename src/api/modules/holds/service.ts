// Holds service: atomic claim, read, release and checkout (design §4.1, §5.2, §5.5; R15–R23).
// All SQL for the holds module lives here; statements are parameterized only.
//
// Every exported function runs inside one synchronous `tx(db, ...)` (BEGIN IMMEDIATE / COMMIT /
// ROLLBACK on throw) and calls `expireDueHoldsInTx` first, so expiry + read/claim/release/checkout
// are one atomic unit and no `await` ever spans a transaction. `now` is epoch milliseconds from the
// injected clock; all persisted timestamps are `toIso(now)` strings.
import { ERROR_MESSAGES } from '@shared/error-codes';
import type { HoldCreateInput } from '@shared/schemas';
import type { HoldStatus, OrderFailureReason, OrderStatus, SeatStatus } from '@shared/constants';
import { assertOwnerOrAdmin, type PublicUser } from '../../authz';
import type { Config } from '../../config';
import { tx, type Db } from '../../db/connection';
import { newId } from '../../lib/ids';
import { parseIso, toIso } from '../../lib/time';
import { conflict, notFound, tooManyRequests, unprocessable } from '../../middleware/errors';
import type { SeatView } from '../events/service';
import { expireDueHoldsInTx } from '../expiry/lazy';

/** `Hold` response body (api/openapi.yaml): owner/admin only; seats carry current seat status. */
export interface HoldView {
  id: string;
  eventId: string;
  status: HoldStatus;
  expiresAt: string;
  createdAt: string;
  orderId: string | null;
  seats: SeatView[];
}

/** `Order` response body as returned by checkout (api/openapi.yaml). */
export interface OrderView {
  id: string;
  eventId: string;
  eventTitle: string;
  holdId: string;
  status: OrderStatus;
  totalToman: number;
  seatCount: number;
  failureReason: OrderFailureReason | null;
  refundAmount: number | null;
  refundedAt: string | null;
  createdAt: string;
  paidAt: string | null;
  updatedAt: string;
  seats: SeatView[];
}

/** `CheckoutResponse` (api/openapi.yaml): `deadlineAt` equals the hold's `expiresAt`. */
export interface CheckoutResponse {
  order: OrderView;
  deadlineAt: string;
}

export interface CheckoutResult {
  /** true -> 201 (order created), false -> 200 (existing order returned idempotently). */
  created: boolean;
  body: CheckoutResponse;
}

interface EventRow {
  id: string;
  status: string;
  start_at: string;
  price_toman: number;
}

interface SeatRow {
  id: string;
  row_label: string;
  seat_number: number;
  label: string;
  status: string;
}

interface HoldRow {
  id: string;
  user_id: string;
  event_id: string;
  status: string;
  expires_at: string;
  created_at: string;
  order_id: string | null;
}

interface OrderRow {
  id: string;
  event_id: string;
  event_title: string;
  hold_id: string;
  status: string;
  total_toman: number;
  seat_count: number;
  failure_reason: string | null;
  refund_amount: number | null;
  refunded_at: string | null;
  created_at: string;
  paid_at: string | null;
  updated_at: string;
}

function toSeatStatus(value: string): SeatStatus {
  if (value === 'available' || value === 'held' || value === 'sold') return value;
  throw new Error(`Unexpected seat status in database: ${value}`);
}

function toHoldStatus(value: string): HoldStatus {
  if (value === 'active' || value === 'converted' || value === 'released' || value === 'expired') return value;
  throw new Error(`Unexpected hold status in database: ${value}`);
}

function toOrderStatus(value: string): OrderStatus {
  if (
    value === 'pending_payment' ||
    value === 'paid' ||
    value === 'failed' ||
    value === 'cancelled' ||
    value === 'expired' ||
    value === 'refunded'
  ) {
    return value;
  }
  throw new Error(`Unexpected order status in database: ${value}`);
}

function toFailureReason(value: string | null): OrderFailureReason | null {
  if (value === null) return null;
  if (value === 'declined' || value === 'gateway_timeout') return value;
  throw new Error(`Unexpected order failure reason in database: ${value}`);
}

/** Seats of a hold (current seat status), ordered row then seat number. */
function loadSeatViews(db: Db, holdId: string): SeatView[] {
  const rows = db.all<SeatRow>(
    `SELECT s.id, s.row_label, s.seat_number, s.label, s.status
       FROM hold_seats hs
       JOIN seats s ON s.id = hs.seat_id
      WHERE hs.hold_id = ?
      ORDER BY s.row_label ASC, s.seat_number ASC, s.id ASC`,
    holdId,
  );
  return rows.map((row) => ({
    id: row.id,
    rowLabel: row.row_label,
    seatNumber: row.seat_number,
    label: row.label,
    status: toSeatStatus(row.status),
  }));
}

function loadHoldRow(db: Db, holdId: string): HoldRow | undefined {
  return db.get<HoldRow>(
    `SELECT h.id, h.user_id, h.event_id, h.status, h.expires_at, h.created_at,
            (SELECT o.id FROM orders o WHERE o.hold_id = h.id) AS order_id
       FROM holds h
      WHERE h.id = ?`,
    holdId,
  );
}

function toHoldView(db: Db, row: HoldRow): HoldView {
  return {
    id: row.id,
    eventId: row.event_id,
    status: toHoldStatus(row.status),
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    orderId: row.order_id,
    seats: loadSeatViews(db, row.id),
  };
}

function loadOrderRow(db: Db, holdId: string): OrderRow | undefined {
  return db.get<OrderRow>(
    `SELECT o.id, o.event_id, e.title AS event_title, o.hold_id, o.status, o.total_toman, o.seat_count,
            o.failure_reason, o.refund_amount, o.refunded_at, o.created_at, o.paid_at, o.updated_at
       FROM orders o
       JOIN events e ON e.id = o.event_id
      WHERE o.hold_id = ?`,
    holdId,
  );
}

function toOrderView(db: Db, row: OrderRow): OrderView {
  return {
    id: row.id,
    eventId: row.event_id,
    eventTitle: row.event_title,
    holdId: row.hold_id,
    status: toOrderStatus(row.status),
    totalToman: row.total_toman,
    seatCount: row.seat_count,
    failureReason: toFailureReason(row.failure_reason),
    refundAmount: row.refund_amount,
    refundedAt: row.refunded_at,
    createdAt: row.created_at,
    paidAt: row.paid_at,
    updatedAt: row.updated_at,
    seats: loadSeatViews(db, row.hold_id),
  };
}

/**
 * Claim 1..maxSeats seats of a published, not-yet-started event (design §4.1; R15–R18, R22).
 * All-or-nothing: one conditional `UPDATE seats ... WHERE status='available'` must change every
 * requested seat, otherwise the transaction rolls back and 409 SEAT_UNAVAILABLE lists the labels
 * of the unavailable seats. Any thrown error rolls the whole transaction back (no partial holds).
 */
export function createHold(db: Db, cfg: Config, now: number, userId: string, input: HoldCreateInput): HoldView {
  const nowIso = toIso(now);
  const expiresAt = toIso(now + cfg.holdTtlMs);
  const { eventId, seatIds } = input;
  const placeholders = seatIds.map(() => '?').join(', ');

  return tx(db, () => {
    expireDueHoldsInTx(db, now);

    const event = db.get<EventRow>('SELECT id, status, start_at, price_toman FROM events WHERE id = ?', eventId);
    if (event === undefined) throw notFound('NOT_FOUND');
    if (event.status === 'cancelled') throw conflict('EVENT_CANCELLED');
    if (event.status !== 'published') throw notFound('NOT_FOUND'); // drafts are invisible (R10)
    if (parseIso(event.start_at) <= now) throw conflict('EVENT_STARTED');

    // Every requested seat must belong to this event (R18); unknown/foreign ids -> 422.
    const seatRows = db.all<SeatRow>(
      `SELECT id, row_label, seat_number, label, status
         FROM seats
        WHERE event_id = ? AND id IN (${placeholders})`,
      eventId,
      ...seatIds,
    );
    if (seatRows.length !== seatIds.length) {
      throw unprocessable('SEAT_NOT_IN_EVENT', { fields: { seatIds: ERROR_MESSAGES.SEAT_NOT_IN_EVENT } });
    }

    // HOLD_LIMIT (R22): active, unexpired holds for this user across all events.
    const activeRow = db.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM holds WHERE user_id = ? AND status = 'active' AND expires_at > ?",
      userId,
      nowIso,
    );
    if ((activeRow?.n ?? 0) >= cfg.holdLimit) {
      const earliest = db.get<{ min_expires: string | null }>(
        "SELECT MIN(expires_at) AS min_expires FROM holds WHERE user_id = ? AND status = 'active' AND expires_at > ?",
        userId,
        nowIso,
      );
      const minExpires = earliest?.min_expires ?? null;
      const retryAfterSeconds =
        minExpires === null ? 1 : Math.max(1, Math.ceil((parseIso(minExpires) - now) / 1_000));
      throw tooManyRequests('HOLD_LIMIT', { details: { retryAfterSeconds } });
    }

    // Snapshot which requested seats are already unavailable (for the 409 conflict labels) before
    // the conditional UPDATE flips the available ones to 'held' (a partial UPDATE is rolled back).
    const unavailable = db.all<{ label: string }>(
      `SELECT label FROM seats
        WHERE event_id = ? AND id IN (${placeholders}) AND status <> 'available'
        ORDER BY row_label ASC, seat_number ASC, id ASC`,
      eventId,
      ...seatIds,
    );

    // THE claim: a single conditional write that succeeds only if every seat is available.
    const claim = db.run(
      `UPDATE seats SET status = 'held' WHERE event_id = ? AND id IN (${placeholders}) AND status = 'available'`,
      eventId,
      ...seatIds,
    );
    if (claim.changes !== seatIds.length) {
      // Throwing rolls back the partial UPDATE above -> no seat is left held by this request (R17).
      throw conflict('SEAT_UNAVAILABLE', { details: { conflicts: unavailable.map((row) => row.label) } });
    }

    const holdId = newId();
    db.run(
      `INSERT INTO holds (id, user_id, event_id, status, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?)`,
      holdId,
      userId,
      eventId,
      expiresAt,
      nowIso,
      nowIso,
    );
    // ux_active_claim is the DB backstop (I1): a UNIQUE violation here aborts and rolls back.
    const insertHoldSeat = db.prepare(
      'INSERT INTO hold_seats (hold_id, seat_id, event_id, active) VALUES (?, ?, ?, 1)',
    );
    for (const seatId of seatIds) insertHoldSeat.run(holdId, seatId, eventId);

    const created = loadHoldRow(db, holdId);
    if (created === undefined) throw new Error('createHold: created hold not found');
    return toHoldView(db, created);
  });
}

/**
 * Read a hold after lazy expiry (R19, R21). Unknown id -> 404 HOLD_NOT_FOUND; another student ->
 * 403 FORBIDDEN; owner or admin -> Hold (status reflects expiry, e.g. `expired`).
 */
export function getHold(db: Db, now: number, holdId: string, user: PublicUser): HoldView {
  return tx(db, () => {
    expireDueHoldsInTx(db, now);
    const row = loadHoldRow(db, holdId);
    if (row === undefined) throw notFound('HOLD_NOT_FOUND');
    assertOwnerOrAdmin(user, row.user_id, { notFoundCode: 'HOLD_NOT_FOUND' });
    return toHoldView(db, row);
  });
}

/**
 * Release a hold (R20, design §5.2). Owner or admin. An active hold becomes `released` and its
 * still-held seats become `available`; releasing an already released/expired/converted hold is
 * idempotent (200 with the current status, nothing changes).
 */
export function releaseHold(db: Db, now: number, holdId: string, user: PublicUser): HoldView {
  const nowIso = toIso(now);
  return tx(db, () => {
    expireDueHoldsInTx(db, now);
    const row = loadHoldRow(db, holdId);
    if (row === undefined) throw notFound('HOLD_NOT_FOUND');
    assertOwnerOrAdmin(user, row.user_id, { notFoundCode: 'HOLD_NOT_FOUND' });

    if (toHoldStatus(row.status) === 'active') {
      db.run(
        `UPDATE seats SET status = 'available'
          WHERE status = 'held' AND id IN (SELECT seat_id FROM hold_seats WHERE hold_id = ? AND active = 1)`,
        holdId,
      );
      db.run('UPDATE hold_seats SET active = 0 WHERE hold_id = ? AND active = 1', holdId);
      db.run("UPDATE holds SET status = 'released', updated_at = ? WHERE id = ? AND status = 'active'", nowIso, holdId);
    }

    const updated = loadHoldRow(db, holdId);
    if (updated === undefined) throw notFound('HOLD_NOT_FOUND');
    return toHoldView(db, updated);
  });
}

/**
 * Checkout (R23, design §5.5). Owner or admin.
 * - Active, unexpired hold: an existing order for the hold is returned (200, idempotent); otherwise
 *   a `pending_payment` order is created with `total_toman = event.price_toman × active seat count`
 *   (snapshotted; never from the client) and the hold's `expires_at` as `deadlineAt` (201).
 *   Seats stay `held`; nothing becomes `sold` here.
 * - Converted hold with an existing order: that order is returned (200).
 * - Expired or released hold: 409 HOLD_EXPIRED.
 */
export function checkoutHold(
  db: Db,
  _cfg: Config,
  now: number,
  holdId: string,
  user: PublicUser,
): CheckoutResult {
  const nowIso = toIso(now);
  // On the expired/released path nothing is written except lazy expiry, so the transaction
  // returns null and commits the expiry (R19) before the 409 is thrown below.
  const outcome = tx<CheckoutResult | null>(db, () => {
    expireDueHoldsInTx(db, now);
    const hold = loadHoldRow(db, holdId);
    if (hold === undefined) throw notFound('HOLD_NOT_FOUND');
    assertOwnerOrAdmin(user, hold.user_id, { notFoundCode: 'HOLD_NOT_FOUND' });

    const status = toHoldStatus(hold.status);

    if (status === 'active' && parseIso(hold.expires_at) > now) {
      const existing = loadOrderRow(db, holdId);
      if (existing !== undefined) {
        return { created: false, body: { order: toOrderView(db, existing), deadlineAt: hold.expires_at } };
      }

      const seatCountRow = db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM hold_seats WHERE hold_id = ? AND active = 1',
        holdId,
      );
      const seatCount = seatCountRow?.n ?? 0;
      if (seatCount < 1) return null;

      const event = db.get<{ price_toman: number }>('SELECT price_toman FROM events WHERE id = ?', hold.event_id);
      if (event === undefined) throw notFound('NOT_FOUND');
      const totalToman = event.price_toman * seatCount;

      db.run(
        `INSERT INTO orders (id, user_id, hold_id, event_id, status, total_toman, seat_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'pending_payment', ?, ?, ?, ?)`,
        newId(),
        hold.user_id,
        holdId,
        hold.event_id,
        totalToman,
        seatCount,
        nowIso,
        nowIso,
      );
      const created = loadOrderRow(db, holdId);
      if (created === undefined) throw new Error('checkoutHold: created order not found');
      return { created: true, body: { order: toOrderView(db, created), deadlineAt: hold.expires_at } };
    }

    if (status === 'converted') {
      const existing = loadOrderRow(db, holdId);
      if (existing !== undefined) {
        return { created: false, body: { order: toOrderView(db, existing), deadlineAt: hold.expires_at } };
      }
    }

    return null;
  });

  if (outcome === null) throw conflict('HOLD_EXPIRED');
  return outcome;
}
