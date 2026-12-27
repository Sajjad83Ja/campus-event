// Admin service: event list (counts + simulated revenue), create, update, cancel (§5.6) and
// reservations read (api/openapi.yaml AdminEventRow / ReservationRow; design §5.6, §8; R38–R43).
// All SQL is parameterized; every operation runs in one synchronous `tx()` (BEGIN IMMEDIATE /
// COMMIT / ROLLBACK on throw). `now` is epoch milliseconds from the injected clock; timestamps
// are normalised to fixed-width ISO-8601 UTC (`toIso`) so TEXT comparisons stay chronological.
//
// `simulatedRevenueToman` is the SUM of `orders.total_toman` for the event's orders whose status
// is `paid` (the simulated-money definition chosen for this module; refunded orders are excluded,
// so a cancelled event reports 0). Existing orders are never rewritten by edits: they keep their
// snapshotted `total_toman`.
import {
  MAX_SEATS_PER_EVENT,
  type EventStatus,
  type EventWritableStatus,
  type OrderStatus,
} from '@shared/constants';
import { VALIDATION_MESSAGES, type EventCreateInput, type EventUpdateInput } from '@shared/schemas';
import type { Db, SqlValue } from '../../db/connection';
import { tx } from '../../db/connection';
import { newId } from '../../lib/ids';
import { parseIso, toIso } from '../../lib/time';
import { conflict, notFound, unprocessable } from '../../middleware/errors';
import type { PageMeta } from '../events/service';
import { expireDueHoldsInTx } from '../expiry/lazy';
import { toOrderStatus } from '../orders/service';
import { expireTimedOutAttemptsInTx } from '../payments/timeout';

/** `AdminEventRow` response body (api/openapi.yaml components.schemas.AdminEventRow). */
export interface AdminEventRow {
  id: string;
  title: string;
  description: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  status: EventStatus;
  rows: number;
  seatsPerRow: number;
  totalSeats: number;
  heldSeats: number;
  soldSeats: number;
  availableSeats: number;
  simulatedRevenueToman: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminEventListResult {
  items: AdminEventRow[];
  meta: PageMeta;
}

/** `ReservationRow` response body (api/openapi.yaml components.schemas.ReservationRow). */
export interface ReservationRow {
  orderId: string;
  eventId: string;
  eventTitle: string;
  studentName: string;
  studentEmail: string;
  seatLabels: string[];
  totalToman: number;
  status: OrderStatus;
  refundAmount: number | null;
  createdAt: string;
  paidAt: string | null;
}

export interface ReservationListResult {
  items: ReservationRow[];
  meta: PageMeta;
}

export interface AdminEventListParams {
  status?: EventStatus;
  page: number;
  pageSize: number;
}

export interface AdminReservationListParams {
  eventId?: string;
  status?: OrderStatus;
  page: number;
  pageSize: number;
}

interface EventDbRow {
  id: string;
  title: string;
  description: string;
  venue: string;
  start_at: string;
  end_at: string;
  price_toman: number;
  status: string;
  rows: number;
  seats_per_row: number;
  created_at: string;
  updated_at: string;
  total_seats: number;
  held_seats: number;
  sold_seats: number;
  available_seats: number;
  simulated_revenue_toman: number;
}

interface ReservationDbRow {
  order_id: string;
  event_id: string;
  event_title: string;
  student_name: string;
  student_email: string;
  total_toman: number;
  status: string;
  refund_amount: number | null;
  created_at: string;
  paid_at: string | null;
  hold_id: string;
}

const ADMIN_EVENT_SELECT = `
  SELECT e.id, e.title, e.description, e.venue, e.start_at, e.end_at, e.price_toman, e.status,
         e.rows, e.seats_per_row, e.created_at, e.updated_at,
         (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id) AS total_seats,
         (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'held') AS held_seats,
         (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'sold') AS sold_seats,
         (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'available') AS available_seats,
         (SELECT COALESCE(SUM(o.total_toman), 0) FROM orders o
           WHERE o.event_id = e.id AND o.status = 'paid') AS simulated_revenue_toman
    FROM events e`;

function toEventStatus(value: string): EventStatus {
  if (value === 'draft' || value === 'published' || value === 'cancelled') return value;
  throw new Error(`Unexpected event status in database: ${value}`);
}

/** Spreadsheet-style row label: 0 -> A, 25 -> Z, 26 -> AA, 27 -> AB, ... (bijective base 26). */
export function spreadsheetRowLabel(index: number): string {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    n -= 1;
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26);
  }
  return label;
}

function toAdminEventRow(row: EventDbRow): AdminEventRow {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    venue: row.venue,
    startAt: row.start_at,
    endAt: row.end_at,
    priceToman: row.price_toman,
    status: toEventStatus(row.status),
    rows: row.rows,
    seatsPerRow: row.seats_per_row,
    totalSeats: row.total_seats,
    heldSeats: row.held_seats,
    soldSeats: row.sold_seats,
    availableSeats: row.available_seats,
    simulatedRevenueToman: row.simulated_revenue_toman,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function loadAdminEventRow(db: Db, id: string): AdminEventRow | undefined {
  const row = db.get<EventDbRow>(`${ADMIN_EVENT_SELECT} WHERE e.id = ?`, id);
  return row === undefined ? undefined : toAdminEventRow(row);
}

function safeOffset(page: number, pageSize: number): number {
  const rawOffset = (page - 1) * pageSize;
  return Number.isSafeInteger(rawOffset) ? rawOffset : Number.MAX_SAFE_INTEGER;
}

function pageMeta(page: number, pageSize: number, total: number): PageMeta {
  return { page, pageSize, total, totalPages: total === 0 ? 0 : Math.ceil(total / pageSize) };
}

/** Runs timeout-attempt + lazy hold expiry inside the caller's transaction (design §5.4). */
function expireDueInTx(db: Db, now: number): void {
  expireTimedOutAttemptsInTx(db, now);
  expireDueHoldsInTx(db, now);
}

/** Commits lazy expiry in its own transaction so a later 404/403/409/422 never rolls it back. */
function commitLazyExpiry(db: Db, now: number): void {
  tx(db, () => expireDueInTx(db, now));
}

/**
 * Lists all events (draft, published, cancelled), optional `status` filter, newest created first
 * (`created_at DESC, id DESC`). Counts come from `seats.status` after lazy expiry so stale holds
 * are reported as available. `simulatedRevenueToman` = SUM(total_toman) of `paid` orders.
 */
export function listAdminEvents(db: Db, now: number, params: AdminEventListParams): AdminEventListResult {
  return tx(db, () => {
    expireDueInTx(db, now);

    const where: string[] = [];
    const args: SqlValue[] = [];
    if (params.status !== undefined) {
      where.push('e.status = ?');
      args.push(params.status);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const totalRow = db.get<{ total: number }>(`SELECT COUNT(*) AS total FROM events e ${whereSql}`, ...args);
    const total = totalRow?.total ?? 0;

    const rows = db.all<EventDbRow>(
      `${ADMIN_EVENT_SELECT} ${whereSql}
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT ? OFFSET ?`,
      ...args,
      params.pageSize,
      safeOffset(params.page, params.pageSize),
    );

    return {
      items: rows.map(toAdminEventRow),
      meta: pageMeta(params.page, params.pageSize, total),
    };
  });
}

/**
 * Creates a draft or published event with its full rows × seatsPerRow seat map in one transaction.
 * Publishing requires `startAt` in the future (422 field error on `startAt`). Seat rows are
 * labelled A..Z, AA, AB, ...; each seat is `available` with label `${rowLabel}-${n}`.
 */
export function createAdminEvent(db: Db, now: number, input: EventCreateInput): AdminEventRow {
  const nowIso = toIso(now);
  const startAt = toIso(Date.parse(input.startAt));
  const endAt = toIso(Date.parse(input.endAt));

  if (input.status === 'published' && parseIso(startAt) <= now) {
    throw unprocessable('VALIDATION_FAILED', { fields: { startAt: VALIDATION_MESSAGES.startAt } });
  }

  return tx(db, () => {
    const id = newId();
    db.run(
      `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status,
                           rows, seats_per_row, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      input.title,
      input.description,
      input.venue,
      startAt,
      endAt,
      input.priceToman,
      input.status,
      input.rows,
      input.seatsPerRow,
      nowIso,
      nowIso,
    );

    const insertSeat = db.prepare(
      "INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, 'available')",
    );
    for (let r = 0; r < input.rows; r += 1) {
      const rowLabel = spreadsheetRowLabel(r);
      for (let n = 1; n <= input.seatsPerRow; n += 1) {
        insertSeat.run(newId(), id, rowLabel, n, `${rowLabel}-${n}`);
      }
    }

    const created = loadAdminEventRow(db, id);
    if (created === undefined) throw new Error('createAdminEvent: created event not found');
    return created;
  });
}

/**
 * Partial update of a non-cancelled event (R39). Unknown id -> 404; cancelled -> 409
 * EVENT_CANCELLED; merged endAt must be after merged startAt (422 endAt); a published event
 * (or one becoming published) must have startAt in the future (422 startAt). `addRows` appends
 * rows continuing the label sequence and must keep total seats <= 500 (422 addRows). Existing
 * seats are never removed or relabelled, and existing orders keep their snapshotted totals.
 */
export function updateAdminEvent(db: Db, now: number, id: string, patch: EventUpdateInput): AdminEventRow {
  const nowIso = toIso(now);
  commitLazyExpiry(db, now);

  return tx(db, () => {
    const event = db.get<{
      id: string;
      title: string;
      description: string;
      venue: string;
      start_at: string;
      end_at: string;
      price_toman: number;
      status: string;
      rows: number;
      seats_per_row: number;
    }>(
      `SELECT id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row
         FROM events WHERE id = ?`,
      id,
    );
    if (event === undefined) throw notFound('NOT_FOUND');
    const currentStatus = toEventStatus(event.status);
    if (currentStatus === 'cancelled') throw conflict('EVENT_CANCELLED');

    const startAt = patch.startAt !== undefined ? toIso(Date.parse(patch.startAt)) : event.start_at;
    const endAt = patch.endAt !== undefined ? toIso(Date.parse(patch.endAt)) : event.end_at;
    if (parseIso(endAt) <= parseIso(startAt)) {
      throw unprocessable('VALIDATION_FAILED', { fields: { endAt: VALIDATION_MESSAGES.endAtOrder } });
    }

    const status: EventWritableStatus =
      patch.status !== undefined ? patch.status : currentStatus === 'published' ? 'published' : 'draft';
    if (status === 'published' && parseIso(startAt) <= now) {
      throw unprocessable('VALIDATION_FAILED', { fields: { startAt: VALIDATION_MESSAGES.startAt } });
    }

    let rows = event.rows;
    const addRows = patch.addRows ?? 0;
    if (addRows > 0) {
      const nextRows = event.rows + addRows;
      if (nextRows * event.seats_per_row > MAX_SEATS_PER_EVENT) {
        throw unprocessable('VALIDATION_FAILED', { fields: { addRows: VALIDATION_MESSAGES.seatCount } });
      }
      const insertSeat = db.prepare(
        "INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, 'available')",
      );
      for (let r = event.rows; r < nextRows; r += 1) {
        const rowLabel = spreadsheetRowLabel(r);
        for (let n = 1; n <= event.seats_per_row; n += 1) {
          insertSeat.run(newId(), id, rowLabel, n, `${rowLabel}-${n}`);
        }
      }
      rows = nextRows;
    }

    db.run(
      `UPDATE events
          SET title = ?, description = ?, venue = ?, start_at = ?, end_at = ?, price_toman = ?,
              status = ?, rows = ?, updated_at = ?
        WHERE id = ?`,
      patch.title ?? event.title,
      patch.description ?? event.description,
      patch.venue ?? event.venue,
      startAt,
      endAt,
      patch.priceToman ?? event.price_toman,
      status,
      rows,
      nowIso,
      id,
    );

    const updated = loadAdminEventRow(db, id);
    if (updated === undefined) throw new Error('updateAdminEvent: updated event not found');
    return updated;
  });
}

/**
 * Cancels an event in one BEGIN IMMEDIATE transaction (design §5.6; R40):
 * lazy-expire -> event cancelled (re-cancel idempotent 200, no double effects) -> release all
 * active holds (seats available, hold_seats.active = 0, holds released) -> pending_payment orders
 * cancelled -> paid orders refunded (refund_amount = total_toman, refunded_at = now) -> tickets
 * refunded. Sold seats stay sold. Unknown id -> 404 NOT_FOUND.
 */
export function cancelAdminEvent(db: Db, now: number, id: string): AdminEventRow {
  const nowIso = toIso(now);
  return tx(db, () => {
    expireDueHoldsInTx(db, now);

    const event = db.get<{ id: string; status: string }>('SELECT id, status FROM events WHERE id = ?', id);
    if (event === undefined) throw notFound('NOT_FOUND');
    if (toEventStatus(event.status) === 'cancelled') {
      const unchanged = loadAdminEventRow(db, id);
      if (unchanged === undefined) throw notFound('NOT_FOUND');
      return unchanged;
    }

    db.run(
      "UPDATE events SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('draft', 'published')",
      nowIso,
      id,
    );

    // Release every active hold of the event: held seats -> available, hold_seats inactive, holds released.
    db.run(
      `UPDATE seats SET status = 'available'
        WHERE status = 'held' AND id IN (
          SELECT hs.seat_id FROM hold_seats hs JOIN holds h ON h.id = hs.hold_id
           WHERE h.event_id = ? AND h.status = 'active' AND hs.active = 1)`,
      id,
    );
    db.run(
      `UPDATE hold_seats SET active = 0
        WHERE hold_id IN (SELECT id FROM holds WHERE event_id = ? AND status = 'active')`,
      id,
    );
    db.run(
      "UPDATE holds SET status = 'released', updated_at = ? WHERE event_id = ? AND status = 'active'",
      nowIso,
      id,
    );

    // Pending orders are cancelled; paid orders get a simulated full refund. Sold seats stay sold.
    db.run(
      "UPDATE orders SET status = 'cancelled', updated_at = ? WHERE event_id = ? AND status = 'pending_payment'",
      nowIso,
      id,
    );
    db.run(
      `UPDATE orders SET status = 'refunded', refund_amount = total_toman, refunded_at = ?, updated_at = ?
        WHERE event_id = ? AND status = 'paid'`,
      nowIso,
      nowIso,
      id,
    );
    db.run("UPDATE tickets SET status = 'refunded' WHERE event_id = ?", id);

    const cancelled = loadAdminEventRow(db, id);
    if (cancelled === undefined) throw notFound('NOT_FOUND');
    return cancelled;
  });
}

function loadSeatLabels(db: Db, holdId: string): string[] {
  const rows = db.all<{ label: string }>(
    `SELECT s.label
       FROM hold_seats hs
       JOIN seats s ON s.id = hs.seat_id
      WHERE hs.hold_id = ?
      ORDER BY s.row_label ASC, s.seat_number ASC, s.id ASC`,
    holdId,
  );
  return rows.map((row) => row.label);
}

/**
 * Paginated read-only list of ALL orders (reservations) for admins, newest first
 * (`created_at DESC, id DESC`), filterable by `eventId` and `status` (R41). Includes student
 * name/email (PII: admin-only, never logged) and the order's seat labels in row/seat order.
 * Runs timeout + lazy hold expiry first so pending statuses reflect truth.
 */
export function listAdminReservations(
  db: Db,
  now: number,
  params: AdminReservationListParams,
): ReservationListResult {
  return tx(db, () => {
    expireDueInTx(db, now);

    const where: string[] = [];
    const args: SqlValue[] = [];
    if (params.eventId !== undefined) {
      where.push('o.event_id = ?');
      args.push(params.eventId);
    }
    if (params.status !== undefined) {
      where.push('o.status = ?');
      args.push(params.status);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const totalRow = db.get<{ total: number }>(
      `SELECT COUNT(*) AS total FROM orders o ${whereSql}`,
      ...args,
    );
    const total = totalRow?.total ?? 0;

    const rows = db.all<ReservationDbRow>(
      `SELECT o.id AS order_id, o.event_id, e.title AS event_title,
              u.name AS student_name, u.email AS student_email,
              o.total_toman, o.status, o.refund_amount, o.created_at, o.paid_at, o.hold_id
         FROM orders o
         JOIN events e ON e.id = o.event_id
         JOIN users u ON u.id = o.user_id
         ${whereSql}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT ? OFFSET ?`,
      ...args,
      params.pageSize,
      safeOffset(params.page, params.pageSize),
    );

    const items: ReservationRow[] = rows.map((row) => ({
      orderId: row.order_id,
      eventId: row.event_id,
      eventTitle: row.event_title,
      studentName: row.student_name,
      studentEmail: row.student_email,
      seatLabels: loadSeatLabels(db, row.hold_id),
      totalToman: row.total_toman,
      status: toOrderStatus(row.status),
      refundAmount: row.refund_amount,
      createdAt: row.created_at,
      paidAt: row.paid_at,
    }));

    return { items, meta: pageMeta(params.page, params.pageSize, total) };
  });
}
