# Runbook — payment and hold anomalies

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when users
report one of these error codes (all returned as `{"error":{"code":...,"message":...}}`, and
**none of them is logged** — 4xx never reaches the log):

| Code | HTTP | Raised when |
| --- | --- | --- |
| `HOLD_EXPIRED` | 409 | Checkout of an expired/released hold; payment attempt on an expired order (attempt creation turns the order `expired`, releases the hold); confirm when the hold is no longer active; a 200 outcome is also stored under the idempotency key |
| `ORDER_NOT_PAYABLE` | 409 | Payment attempt on an order that is not `pending_payment`; confirm on a `failed`/`cancelled`/timed-out order or a timed-out attempt; cancel on a non-pending order |
| `PAYMENT_ATTEMPT_USED` | 409 | Confirm with an attempt that is missing, belongs to another order, or is no longer `created` |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Same `Idempotency-Key` with a different request body |
| `AMOUNT_MISMATCH` | 422 | Confirm amount differs from the stored order amount |
| `SEAT_UNAVAILABLE` | 409 | A seat was claimed or sold first (`details.conflicts` lists labels) |
| `HOLD_LIMIT` | 429 | User already has `HOLD_LIMIT` (default 3) active unexpired holds across events |
| `HOLD_NOT_FOUND` | 404 | Hold does not exist or belongs to another user |

Also watch for: holds that stay `active` past `holds.expires_at`; orders stuck in
`pending_payment`; tickets that look wrong to a student; refund questions after an admin
cancelled an event.

Facts that shape the diagnosis:

- **The gateway is simulated.** Test-card behaviour is decided by the last four digits (success
  `4242`, declined `0002`, timeout/pending `9995`; other cards decline). No real money moves;
  a "refund" is a status on the order (`refunded`, `refund_amount`, `refunded_at`). Payment
  attempts store only `last4`, `amount_toman`, `deadline_at` and status — never a full card
  number.
- **Timeouts:** a timeout-card attempt is marked `timed_out` (order `failed`,
  `failure_reason = 'gateway_timeout'`, hold released) either by `payment-confirm` at/after its
  deadline or by the sweep. Deadline is `min(now + PAYMENT_TIMEOUT_SECONDS, hold.expires_at)`
  (`src/api/modules/payments/service.ts:190`).
- **Expiry:** the sweep runs at startup and every 30 s (`src/api/server.ts:14,36-37`); read
  paths also expire due holds lazily. So a hold can stay `active` for up to 30 s after
  `expires_at` — that alone is not a defect.
- **Idempotency:** 200 outcomes and stored 409 `HOLD_EXPIRED` replay verbatim for the same key
  and body for `IDEMPOTENCY_TTL_HOURS` (default 24); deterministic 409/422 errors are not
  stored.
- **No retries:** a `database is locked` during confirm returns 500 `INTERNAL_ERROR`; the
  client must retry with the same `Idempotency-Key`.

## First checks (commands)

Run from `<repo>` on the server. `<DATABASE_PATH>` is the deployed value. Probes are read-only;
replace the placeholders with ids from the user's report or the admin reservations view.

```bash
# 1. Sweep heartbeat: is the 30 s sweep running, and what does it expire?
grep '"msg":"expiry sweep"' <log-file> | tail -n 5
grep '"msg":"expiry sweep failed"' <log-file> | tail -n 3

# 2. Holds: active but past expiry, and the overall mix
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log('past_expiry_active',db.prepare(\"SELECT COUNT(*) n FROM holds WHERE status='active' AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')\").get());console.log('holds',db.prepare('SELECT status, COUNT(*) n FROM holds GROUP BY status').all());console.log('orders',db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all());console.log('attempts',db.prepare('SELECT status, COUNT(*) n FROM payment_attempts GROUP BY status').all());console.log('tickets',db.prepare('SELECT status, COUNT(*) n FROM tickets GROUP BY status').all());db.close();" <DATABASE_PATH>

# 3. One hold / order / its seats / attempts / tickets (replace <order_id>, <hold_id>)
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log('hold',db.prepare('SELECT id,user_id,event_id,status,expires_at,created_at,updated_at FROM holds WHERE id=?').get(process.argv[2]));console.log('hold_seats',db.prepare('SELECT hs.seat_id,hs.active,s.label,s.status seat_status FROM hold_seats hs JOIN seats s ON s.id=hs.seat_id WHERE hs.hold_id=?').all(process.argv[2]));console.log('order',db.prepare('SELECT id,status,total_toman,seat_count,failure_reason,refund_amount,refunded_at,paid_at,created_at,updated_at FROM orders WHERE hold_id=?').all(process.argv[2]));console.log('attempts',db.prepare('SELECT a.id,a.status,a.last4,a.amount_toman,a.deadline_at,a.created_at FROM payment_attempts a JOIN orders o ON o.id=a.order_id WHERE o.hold_id=?').all(process.argv[2]));console.log('tickets',db.prepare('SELECT t.id,t.code,t.status,t.seat_id,t.user_id FROM tickets t JOIN orders o ON o.id=t.order_id WHERE o.hold_id=?').all(process.argv[2]));db.close();" <DATABASE_PATH> <hold_id>

# 4. Invariants before believing any manual change (see invariants-violation.md)
DATABASE_PATH=<DATABASE_PATH> npm run invariants; echo "exit=$?"
```

What the numbers mean: a few `past_expiry_active` rows on a live service is the 30 s window;
a number that only grows while `expiry sweep` lines keep printing counts of 0 → real leak,
escalate. `pending_payment` orders whose hold is `expired` should be cleared by the next sweep
or lazy expiry.

## Mitigation

Do not hand-edit `holds`, `hold_seats`, `orders`, `payment_attempts`, `seats` or `tickets`.
Every transition has side effects (seat status, active claim, ticket, idempotency record) and a
manual update breaks I1–I4. Any data edit needs the human owner's approval and a snapshot first.

1. **User hit `HOLD_EXPIRED` / `SEAT_UNAVAILABLE` / `HOLD_LIMIT`:** expected behaviour, not an
   incident. Explain: the hold window is `HOLD_TTL_SECONDS` (default 600); they can pick
   another seat or release an old hold. No action.
2. **Order stuck in `pending_payment` after the hold expired:** wait for the next sweep tick
   (≤ 30 s) and re-run step 2. Still stuck → `expiry sweep failed` in the log → see
   `database-locked-or-corrupt.md`; otherwise escalate to the app owner with the ids.
3. **User says they paid but has no ticket:** check step 3. Order `failed` with
   `failure_reason gateway_timeout` and attempt `timed_out` means the timeout card was used;
   no money moved (simulated gateway). Declined → ask them to try another test card. Order
   `cancelled` → cancelled by the user or by an admin event cancel. Order `paid` with tickets
   → the ticket code is under `/api/tickets`; the user may be looking at another account.
4. **`PAYMENT_ATTEMPT_USED` / `IDEMPOTENCY_KEY_REUSED`:** the client reused an old attempt or
   key; it should create a new payment attempt (a fresh attempt supersedes the old `created`
   one). Not a server fault and not stored; a client retry with a new key is safe.
5. **Event cancelled by admin, students ask about money:** the admin cancel marks paid orders
   `refunded` with `refund_amount = total_toman` and `refunded_at`, sets tickets to `refunded`
   and cancels pending orders (`src/api/modules/admin/service.ts:372-432`). This is a status
   change only — no real money moved. Point them to the event status; do not edit rows.
6. **Single admin action needed (cancel an event, release a hold):** use the admin UI, not
   SQL. Cancelling an event cannot be undone from the UI (pressing cancel again returns 200
   unchanged); it needs the human owner's decision.
7. **After a 500 during payment** (`request failed` line, `database is locked`): the
   transaction rolled back; the user retries confirm with the same `Idempotency-Key`. Follow
   `database-locked-or-corrupt.md` if the lock errors continue.
8. Max 2 attempts, then escalate.

## Escalation

- App owner: stuck orders/holds that survive a sweep tick, any `expiry sweep failed`, any
  wrong ticket/seat/order state for a user.
- Human owner: any refund or status decision, any data edit or restore.
- Security owner: a user reports someone else's order/ticket or another user's data
  → `security-incident.md`.

## Post-incident follow-ups

- Timeline in UTC with the order/hold ids and the resolution; include counts from step 2.
- Confirm invariants after: `invariants: OK — 0 violations (I1–I5)`.
- Follow-ups: alert on `expiry sweep failed` and on growing `active_hold_past_expiry` count
  (`alerts-to-add.md`); log 409/422 payment outcomes (currently invisible) or at least count
  them; document for users that the gateway is simulated and what each test card does.
