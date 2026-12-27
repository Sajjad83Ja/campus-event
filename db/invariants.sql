-- Campus Event — data invariants I1–I5 (source of truth: specs/001/design.md §4.2).
-- One compound SELECT returning ONLY violating rows, each labelled:
--   invariant   'I1'..'I5'
--   check_name  which sub-check fired
--   ref_id      offending seat / event / hold / ticket id
--   detail      human-readable context
-- A clean database returns zero rows. Executed by src/api/db/invariants.ts
-- (checkInvariants + `npm run invariants`) and by integration tests after
-- any flow that touches seats, holds, orders or tickets.
--
-- Time note: all timestamps are ISO-8601 UTC (YYYY-MM-DDTHH:mm:ss.sssZ), fixed width,
-- so TEXT comparison against strftime(..., 'now') is chronological.

-- I1: no seat has more than one active claim.
--   (A) at most one active hold_seat per seat (also blocked by ux_active_claim),
--   (B) an active hold_seat only exists on a 'held' seat (never on available/sold).
-- I1b: every 'held' seat has exactly one active hold_seat; no 'available' seat has one.
SELECT 'I1' AS invariant,
       'duplicate_active_claim' AS check_name,
       hs.seat_id AS ref_id,
       'active_claims=' || COUNT(*) AS detail
  FROM hold_seats hs
 WHERE hs.active = 1
 GROUP BY hs.seat_id
HAVING COUNT(*) > 1
UNION ALL
SELECT 'I1',
       'active_claim_on_non_held_seat',
       hs.seat_id,
       'seat_status=' || s.status
  FROM hold_seats hs
  JOIN seats s ON s.id = hs.seat_id
 WHERE hs.active = 1 AND s.status <> 'held'
UNION ALL
SELECT 'I1b',
       'held_seat_without_active_claim',
       s.id,
       'event_id=' || s.event_id || ' label=' || s.label
  FROM seats s
 WHERE s.status = 'held'
   AND NOT EXISTS (SELECT 1 FROM hold_seats hs WHERE hs.seat_id = s.id AND hs.active = 1)
UNION ALL
SELECT 'I1b',
       'available_seat_with_active_claim',
       s.id,
       'event_id=' || s.event_id || ' label=' || s.label
  FROM seats s
 WHERE s.status = 'available'
   AND EXISTS (SELECT 1 FROM hold_seats hs WHERE hs.seat_id = s.id AND hs.active = 1)
-- I2: sold seats were sold through a paid/refunded order (ticket exists, order paid/refunded);
--     and no ticket on a paid/refunded order points at a seat that is not 'sold'.
UNION ALL
SELECT 'I2',
       'sold_seat_without_paid_ticket',
       s.id,
       'event_id=' || s.event_id || ' label=' || s.label ||
       ' ticket=' || COALESCE(t.id, 'none') || ' order_status=' || COALESCE(o.status, 'none')
  FROM seats s
  LEFT JOIN tickets t ON t.seat_id = s.id
  LEFT JOIN orders o ON o.id = t.order_id
 WHERE s.status = 'sold'
   AND (t.id IS NULL OR o.status NOT IN ('paid', 'refunded'))
UNION ALL
SELECT 'I2',
       'paid_ticket_on_non_sold_seat',
       s.id,
       'event_id=' || s.event_id || ' label=' || s.label || ' seat_status=' || s.status
  FROM seats s
  JOIN tickets t ON t.seat_id = s.id
  JOIN orders o ON o.id = t.order_id
 WHERE s.status <> 'sold'
   AND o.status IN ('paid', 'refunded')
-- I3: per event, sold seats == seats across paid + refunded orders.
UNION ALL
SELECT 'I3',
       'sold_seats_vs_paid_order_seats',
       e.id,
       'sold=' || (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'sold') ||
       ' paid_seats=' || (SELECT COALESCE(SUM(o.seat_count), 0) FROM orders o WHERE o.event_id = e.id AND o.status IN ('paid', 'refunded'))
  FROM events e
 WHERE (SELECT COUNT(*) FROM seats s WHERE s.event_id = e.id AND s.status = 'sold')
    <> (SELECT COALESCE(SUM(o.seat_count), 0) FROM orders o WHERE o.event_id = e.id AND o.status IN ('paid', 'refunded'))
-- I4: one ticket per seat (also UNIQUE(seat_id)); every ticket's order is paid/refunded
--     and owns the ticket's user.
UNION ALL
SELECT 'I4',
       'ticket_order_not_paid_or_owner_mismatch',
       t.id,
       'seat_id=' || t.seat_id || ' order_status=' || o.status ||
       ' ticket_user_matches_order=' || CASE WHEN o.user_id = t.user_id THEN '1' ELSE '0' END
  FROM tickets t
  JOIN orders o ON o.id = t.order_id
 WHERE o.status NOT IN ('paid', 'refunded')
    OR o.user_id <> t.user_id
UNION ALL
SELECT 'I4',
       'duplicate_ticket_per_seat',
       t.seat_id,
       'tickets=' || COUNT(*)
  FROM tickets t
 GROUP BY t.seat_id
HAVING COUNT(*) > 1
-- I5: no active hold is past its expires_at (after lazy expiry / sweep ran).
UNION ALL
SELECT 'I5',
       'active_hold_past_expiry',
       h.id,
       'expires_at=' || h.expires_at || ' event_id=' || h.event_id
  FROM holds h
 WHERE h.status = 'active'
   AND h.expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
ORDER BY invariant, check_name, ref_id;
