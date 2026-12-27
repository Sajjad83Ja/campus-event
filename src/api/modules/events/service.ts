// Events read service (api/openapi.yaml EventSummary/EventDetail; design §11; R10–R14).
// All SQL for the events module lives here; statements are parameterized only.
// Callers run lazy hold expiry first (`withLazyExpiry`) so seat statuses/availability never
// report holds that are already past `expires_at` (R13, design §5.4).
import type { SeatStatus } from '@shared/constants';
import type { Db, SqlValue } from '../../db/connection';

export interface EventSummary {
  id: string;
  title: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  totalSeats: number;
  availableSeats: number;
}

export interface SeatView {
  id: string;
  rowLabel: string;
  seatNumber: number;
  label: string;
  status: SeatStatus;
}

export interface EventDetail {
  id: string;
  title: string;
  description: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  status: 'published';
  rows: number;
  seatsPerRow: number;
  seats: SeatView[];
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface EventListResult {
  items: EventSummary[];
  meta: PageMeta;
}

export interface ListEventsParams {
  /** ISO-8601 UTC instant for the `end_at > now` filter. */
  now: string;
  /** Case-insensitive substring matched against title or venue (empty/blank = no filter). */
  q?: string;
  /** Inclusive lower bound (ISO-8601 UTC) compared against `start_at`. */
  fromIso?: string;
  /** Inclusive upper bound (ISO-8601 UTC) compared against `start_at`. */
  toIso?: string;
  page: number;
  pageSize: number;
}

interface EventSummaryRow {
  id: string;
  title: string;
  venue: string;
  start_at: string;
  end_at: string;
  price_toman: number;
  total_seats: number;
  available_seats: number;
}

interface EventRow {
  id: string;
  title: string;
  description: string;
  venue: string;
  start_at: string;
  end_at: string;
  price_toman: number;
  rows: number;
  seats_per_row: number;
}

interface SeatRow {
  id: string;
  row_label: string;
  seat_number: number;
  label: string;
  status: string;
}

function toSeatStatus(value: string): SeatStatus {
  if (value === 'available' || value === 'held' || value === 'sold') return value;
  throw new Error(`Unexpected seat status in database: ${value}`);
}

/**
 * Lists published events that have not ended (`end_at > now`), ordered by `start_at` ascending
 * with `id` as a deterministic tie-break. `availableSeats` counts `seats.status = 'available'`
 * (lazy expiry has already released due holds before this runs).
 */
export function listEvents(db: Db, params: ListEventsParams): EventListResult {
  const where: string[] = ["e.status = 'published'", 'e.end_at > ?'];
  const args: SqlValue[] = [params.now];

  const q = params.q?.trim();
  if (q !== undefined && q !== '') {
    // instr() is a literal substring match (no LIKE wildcard escaping needed); lower() folds ASCII.
    where.push('(instr(lower(e.title), lower(?)) > 0 OR instr(lower(e.venue), lower(?)) > 0)');
    args.push(q, q);
  }
  if (params.fromIso !== undefined) {
    where.push('e.start_at >= ?');
    args.push(params.fromIso);
  }
  if (params.toIso !== undefined) {
    where.push('e.start_at <= ?');
    args.push(params.toIso);
  }
  const whereSql = where.join(' AND ');

  const totalRow = db.get<{ total: number }>(
    `SELECT COUNT(*) AS total FROM events e WHERE ${whereSql}`,
    ...args,
  );
  const total = totalRow?.total ?? 0;

  // Keep OFFSET an integer SQLite accepts even for absurdly large page numbers.
  const rawOffset = (params.page - 1) * params.pageSize;
  const offset = Number.isSafeInteger(rawOffset) ? rawOffset : Number.MAX_SAFE_INTEGER;

  const rows = db.all<EventSummaryRow>(
    `SELECT e.id, e.title, e.venue, e.start_at, e.end_at, e.price_toman,
            (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id) AS total_seats,
            (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'available') AS available_seats
       FROM events e
      WHERE ${whereSql}
      ORDER BY e.start_at ASC, e.id ASC
      LIMIT ? OFFSET ?`,
    ...args,
    params.pageSize,
    offset,
  );

  const items: EventSummary[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    venue: row.venue,
    startAt: row.start_at,
    endAt: row.end_at,
    priceToman: row.price_toman,
    totalSeats: row.total_seats,
    availableSeats: row.available_seats,
  }));

  return {
    items,
    meta: {
      page: params.page,
      pageSize: params.pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / params.pageSize),
    },
  };
}

/**
 * Returns the published event detail with its seats (label + status only — never holder,
 * hold or user information). Draft, cancelled and unknown events return null (-> 404).
 */
export function getEventDetail(db: Db, id: string): EventDetail | null {
  const event = db.get<EventRow>(
    `SELECT id, title, description, venue, start_at, end_at, price_toman, rows, seats_per_row
       FROM events
      WHERE id = ? AND status = 'published'`,
    id,
  );
  if (event === undefined) return null;

  const seatRows = db.all<SeatRow>(
    `SELECT id, row_label, seat_number, label, status
       FROM seats
      WHERE event_id = ?
      ORDER BY row_label ASC, seat_number ASC, id ASC`,
    id,
  );

  return {
    id: event.id,
    title: event.title,
    description: event.description,
    venue: event.venue,
    startAt: event.start_at,
    endAt: event.end_at,
    priceToman: event.price_toman,
    status: 'published',
    rows: event.rows,
    seatsPerRow: event.seats_per_row,
    seats: seatRows.map((seat) => ({
      id: seat.id,
      rowLabel: seat.row_label,
      seatNumber: seat.seat_number,
      label: seat.label,
      status: toSeatStatus(seat.status),
    })),
  };
}
