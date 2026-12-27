// Orders read service: list own orders (paginated, newest first) and get one order with seats
// and tickets (api/openapi.yaml Order/Ticket; design §5.3, §5.4, §7; R25, R30, R33, R35).
// All SQL is parameterized; every read runs inside one `tx()` after the payment timeout helper
// and lazy hold expiry, so expired holds/timed-out attempts are reflected immediately.
import type { OrderFailureReason, OrderStatus, SeatStatus, TicketStatus } from '@shared/constants';
import { assertOwnerOrAdmin, type PublicUser } from '../../authz';
import { tx, type Db } from '../../db/connection';
import { notFound } from '../../middleware/errors';
import type { PageMeta, SeatView } from '../events/service';
import { expireDueHoldsInTx } from '../expiry/lazy';
import { expireTimedOutAttemptsInTx } from '../payments/timeout';

/** `Order` row joined with its event title (snake_case, DB shape). */
export interface OrderRow {
  id: string;
  user_id: string;
  hold_id: string;
  event_id: string;
  event_title: string;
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

/** `Ticket` response body (api/openapi.yaml components.schemas.Ticket). */
export interface TicketView {
  id: string;
  code: string;
  orderId: string;
  eventId: string;
  eventTitle: string;
  venue: string;
  startAt: string;
  rowLabel: string;
  seatNumber: number;
  seatLabel: string;
  priceToman: number;
  status: TicketStatus;
  refundAmount: number | null;
  createdAt: string;
}

/** `Order` response body including seats and tickets (openapi Order; tickets included on reads). */
export interface OrderViewWithTickets {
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
  tickets: TicketView[];
}

export interface OrderListResult {
  items: OrderViewWithTickets[];
  meta: PageMeta;
}

interface SeatRow {
  id: string;
  row_label: string;
  seat_number: number;
  label: string;
  status: string;
}

interface TicketRow {
  id: string;
  code: string;
  order_id: string;
  event_id: string;
  event_title: string;
  venue: string;
  start_at: string;
  row_label: string;
  seat_number: number;
  seat_label: string;
  status: string;
  created_at: string;
  total_toman: number;
  seat_count: number;
  refund_amount: number | null;
}

export function toOrderStatus(value: string): OrderStatus {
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

function toSeatStatus(value: string): SeatStatus {
  if (value === 'available' || value === 'held' || value === 'sold') return value;
  throw new Error(`Unexpected seat status in database: ${value}`);
}

function toTicketStatus(value: string): TicketStatus {
  if (value === 'valid' || value === 'refunded') return value;
  throw new Error(`Unexpected ticket status in database: ${value}`);
}

/** Loads an order row (joined with event title) by id, or undefined when unknown. */
export function loadOrderRowById(db: Db, orderId: string): OrderRow | undefined {
  return db.get<OrderRow>(
    `SELECT o.id, o.user_id, o.hold_id, o.event_id, e.title AS event_title, o.status, o.total_toman,
            o.seat_count, o.failure_reason, o.refund_amount, o.refunded_at, o.created_at, o.paid_at, o.updated_at
       FROM orders o
       JOIN events e ON e.id = o.event_id
      WHERE o.id = ?`,
    orderId,
  );
}

function loadOrderSeats(db: Db, holdId: string): SeatView[] {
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

/**
 * Tickets of an order shaped per OpenAPI `Ticket`. `priceToman` is the per-seat snapshot
 * (`order.total_toman / seat_count`); a refunded ticket's `refundAmount` is its per-seat share
 * of the order's stored refund (`order.refund_amount / seat_count`), null while valid.
 */
export function loadTicketsForOrder(db: Db, orderId: string): TicketView[] {
  const rows = db.all<TicketRow>(
    `SELECT t.id, t.code, t.order_id, t.event_id, e.title AS event_title, e.venue, e.start_at,
            s.row_label, s.seat_number, s.label AS seat_label, t.status, t.created_at,
            o.total_toman, o.seat_count, o.refund_amount
       FROM tickets t
       JOIN orders o ON o.id = t.order_id
       JOIN events e ON e.id = t.event_id
       JOIN seats s ON s.id = t.seat_id
      WHERE t.order_id = ?
      ORDER BY s.row_label ASC, s.seat_number ASC, t.id ASC`,
    orderId,
  );
  return rows.map((row) => {
    const status = toTicketStatus(row.status);
    const priceToman = Math.trunc(row.total_toman / row.seat_count);
    const refundAmount =
      status === 'refunded'
        ? row.refund_amount !== null
          ? Math.trunc(row.refund_amount / row.seat_count)
          : priceToman
        : null;
    return {
      id: row.id,
      code: row.code,
      orderId: row.order_id,
      eventId: row.event_id,
      eventTitle: row.event_title,
      venue: row.venue,
      startAt: row.start_at,
      rowLabel: row.row_label,
      seatNumber: row.seat_number,
      seatLabel: row.seat_label,
      priceToman,
      status,
      refundAmount,
      createdAt: row.created_at,
    };
  });
}

/** Shapes an order row into the OpenAPI `Order` body with seats and tickets. */
export function toOrderViewWithTickets(db: Db, row: OrderRow): OrderViewWithTickets {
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
    seats: loadOrderSeats(db, row.hold_id),
    tickets: loadTicketsForOrder(db, row.id),
  };
}

/**
 * Lists the caller's own orders newest first (`created_at DESC, id DESC` tie-break), paginated
 * (R33). Runs timeout-attempt expiry + lazy hold expiry first so statuses reflect truth (R19, R29).
 */
export function listOrders(
  db: Db,
  userId: string,
  page: number,
  pageSize: number,
  now: number,
): OrderListResult {
  return tx(db, () => {
    expireTimedOutAttemptsInTx(db, now);
    expireDueHoldsInTx(db, now);

    const totalRow = db.get<{ total: number }>(
      'SELECT COUNT(*) AS total FROM orders WHERE user_id = ?',
      userId,
    );
    const total = totalRow?.total ?? 0;

    const rawOffset = (page - 1) * pageSize;
    const offset = Number.isSafeInteger(rawOffset) ? rawOffset : Number.MAX_SAFE_INTEGER;

    const rows = db.all<OrderRow>(
      `SELECT o.id, o.user_id, o.hold_id, o.event_id, e.title AS event_title, o.status, o.total_toman,
              o.seat_count, o.failure_reason, o.refund_amount, o.refunded_at, o.created_at, o.paid_at, o.updated_at
         FROM orders o
         JOIN events e ON e.id = o.event_id
        WHERE o.user_id = ?
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ? OFFSET ?`,
      userId,
      pageSize,
      offset,
    );

    return {
      items: rows.map((row) => toOrderViewWithTickets(db, row)),
      meta: {
        page,
        pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
      },
    };
  });
}

/**
 * Returns one order with seats and tickets after timeout-attempt expiry + lazy hold expiry.
 * Unknown id -> 404 NOT_FOUND; another student -> 403 FORBIDDEN; admin bypasses ownership (R32, R35).
 */
export function getOrder(db: Db, now: number, orderId: string, user: PublicUser): OrderViewWithTickets {
  // Commit lazy expiry first so a 404/403 throw below does not roll back unrelated expiry work.
  tx(db, () => {
    expireTimedOutAttemptsInTx(db, now);
    expireDueHoldsInTx(db, now);
  });
  return tx(db, () => {
    const row = loadOrderRowById(db, orderId);
    if (row === undefined) throw notFound('NOT_FOUND');
    assertOwnerOrAdmin(user, row.user_id);
    return toOrderViewWithTickets(db, row);
  });
}
