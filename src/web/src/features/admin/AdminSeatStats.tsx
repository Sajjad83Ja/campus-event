// Seat counters (total / held / sold / available) in Persian digits (R50) — shared by the
// events table rows and the edit page's read-only layout card.
import { formatNumber } from '../../lib/format';
import type { AdminEventRow } from '../../api/types.gen';
import { SEAT_STAT_LABELS } from './labels';

export function SeatStats({ event }: { event: AdminEventRow }) {
  return (
    <dl className="admin-seat-stats">
      <div>
        <dt>{SEAT_STAT_LABELS.total}</dt>
        <dd>{formatNumber(event.totalSeats)}</dd>
      </div>
      <div>
        <dt>{SEAT_STAT_LABELS.held}</dt>
        <dd>{formatNumber(event.heldSeats)}</dd>
      </div>
      <div>
        <dt>{SEAT_STAT_LABELS.sold}</dt>
        <dd>{formatNumber(event.soldSeats)}</dd>
      </div>
      <div>
        <dt>{SEAT_STAT_LABELS.available}</dt>
        <dd>{formatNumber(event.availableSeats)}</dd>
      </div>
    </dl>
  );
}
