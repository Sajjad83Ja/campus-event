// Tickets read service: list own tickets (paid + refunded, newest first, paginated) and get one
// ticket (owner or admin) (api/openapi.yaml Ticket; design §5.3, §11; R34–R36, R42).
// All SQL is parameterized. Ticket shaping mirrors orders/service.ts `loadTicketsForOrder`
// (per-seat price = order total / seat count; refunded ticket refund = order refund / seat count).
// Ticket codes are only ever returned to the owner or an admin (never to another student).
import type { TicketStatus } from '@shared/constants';
import { assertOwnerOrAdmin, type PublicUser } from '../../authz';
import { tx, type Db } from '../../db/connection';
import { notFound } from '../../middleware/errors';
import type { PageMeta } from '../events/service';
import type { TicketView } from '../orders/service';

export interface TicketListResult {
  items: TicketView[];
  meta: PageMeta;
}

interface TicketDbRow {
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
  user_id: string;
}

const TICKET_SELECT = `
  SELECT t.id, t.code, t.order_id, t.event_id, e.title AS event_title, e.venue, e.start_at,
         s.row_label, s.seat_number, s.label AS seat_label, t.status, t.created_at,
         o.total_toman, o.seat_count, o.refund_amount, t.user_id
    FROM tickets t
    JOIN orders o ON o.id = t.order_id
    JOIN events e ON e.id = t.event_id
    JOIN seats s ON s.id = t.seat_id`;

function toTicketStatus(value: string): TicketStatus {
  if (value === 'valid' || value === 'refunded') return value;
  throw new Error(`Unexpected ticket status in database: ${value}`);
}

/** Shapes a joined ticket row exactly like `loadTicketsForOrder` in orders/service.ts. */
function toTicketView(row: TicketDbRow): TicketView {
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
}

/**
 * Lists the caller's own tickets from paid or refunded orders, newest first
 * (`created_at DESC, id DESC` tie-break), paginated (R34). Admin sees only their own tickets here.
 */
export function listTickets(
  db: Db,
  userId: string,
  page: number,
  pageSize: number,
): TicketListResult {
  return tx(db, () => {
    const totalRow = db.get<{ total: number }>(
      `SELECT COUNT(*) AS total
         FROM tickets t
         JOIN orders o ON o.id = t.order_id
        WHERE t.user_id = ? AND o.status IN ('paid', 'refunded')`,
      userId,
    );
    const total = totalRow?.total ?? 0;

    const rawOffset = (page - 1) * pageSize;
    const offset = Number.isSafeInteger(rawOffset) ? rawOffset : Number.MAX_SAFE_INTEGER;

    const rows = db.all<TicketDbRow>(
      `${TICKET_SELECT}
        WHERE t.user_id = ? AND o.status IN ('paid', 'refunded')
        ORDER BY t.created_at DESC, t.id DESC
        LIMIT ? OFFSET ?`,
      userId,
      pageSize,
      offset,
    );

    return {
      items: rows.map(toTicketView),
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
 * Returns one ticket. Unknown id -> 404 NOT_FOUND; another student's ticket -> 403 FORBIDDEN;
 * owner or admin -> Ticket (R35, R42). Ownership is checked on `tickets.user_id` inside the service.
 */
export function getTicket(db: Db, ticketId: string, user: PublicUser): TicketView {
  return tx(db, () => {
    const row = db.get<TicketDbRow>(`${TICKET_SELECT} WHERE t.id = ?`, ticketId);
    if (row === undefined) throw notFound('NOT_FOUND');
    assertOwnerOrAdmin(user, row.user_id);
    return toTicketView(row);
  });
}
