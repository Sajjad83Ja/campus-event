# Architecture overview — Campus Event

Internal document (English). Source of truth: `specs/001/design.md` (approved at G2) and the ADRs
in [`docs/adr/`](../adr/). This page is a short orientation; it does not replace the design.

## 1. System context

One Node.js 24 process runs the Express 5 REST API. In production the same process also serves
the built React single-page app from `src/web/dist` on the same origin (no CORS). In development
Vite serves the SPA on `:5173` and proxies `/api` to the API on `:3001`.

There are no other services: no email, no queue, no cache, no WebSocket, no external payment
provider. The card gateway is **simulated and server-side** — the "gateway page" is an SPA route
that renders a card-like form and calls `/api/orders/{id}/payment-*`. Data lives in one SQLite
file (`DATABASE_PATH`, default `db/data/app.db`, gitignored) accessed through Node's built-in
`node:sqlite` `DatabaseSync` (WAL, foreign keys on, `busy_timeout` 5000 ms).

The component diagram and the middleware chain are in
[`specs/001/design.md` §1](../specs/001/design.md) (mermaid flowchart) — not duplicated here.

## 2. Components

| Component | Location | Responsibility |
|---|---|---|
| SPA | `src/web/src/` | Routes, pages, seat map, admin panel; TanStack Query for server state, react-router for routing; Persian RTL UI |
| Shared module | `src/shared/` | Enums, error codes, validation schemas, formatting helpers used by both API and web |
| API app | `src/api/app.ts` | Middleware chain and route mounting |
| Middleware | `src/api/middleware/` | Security headers → JSON parse → `Origin`/CSRF → session → rate limit → zod validation; error mapping; `Cache-Control: no-store` on `/api/*` |
| Modules | `src/api/modules/` | `auth`, `events`, `holds`, `orders`, `payments`, `tickets`, `admin`, `expiry` (routes + services) |
| Payment gateway | `src/api/integrations/payments/gateway.ts` | Simulated gateway: card outcome classification from last 4 digits, attempt deadline |
| DB layer | `src/api/db/` | Connection and pragmas, schema bootstrap, invariants I1–I5 |
| Expiry | `src/api/modules/expiry/` | Lazy expiry on reads/claims + a 30 s sweep timer started by `server.ts` |
| Static SPA serving | Express (production only) | Serves `src/web/dist`, feeds the `#event-preload` JSON into `/events/<uuid>`, SPA fallback for non-`/api` GETs |

## 3. Data model (11 tables, `db/schema.sql`, schema version 1)

| Table | Holds | Notable constraints |
|---|---|---|
| `users` | Students and admins (bcrypt hash, role `student`/`admin`) | `email` UNIQUE (case-insensitive), role CHECK |
| `sessions` | Opaque session tokens — the row id is the SHA-256 of the token | expiry columns for idle and absolute limits |
| `login_attempts` | Failed login/register attempts per email and IP | drives DB-backed rate limits |
| `events` | Title, description, venue, start/end, price, seat layout, status `draft`/`published`/`cancelled` | `rows * seats_per_row` between 1 and 500 |
| `seats` | One row per seat with a label, status `available`/`held`/`sold` | belongs to one event |
| `holds` | A user's claim on seats, status `active`/`converted`/`released`/`expired`, `expires_at` | TTL, per-user limit |
| `hold_seats` | Which seats a hold claims, with an `active` flag | partial unique index `ux_active_claim` on `(event_id, seat_id) WHERE active = 1` |
| `orders` | One order per hold, status `pending_payment`/`paid`/`failed`/`cancelled`/`expired`/`refunded`, amount snapshot | `hold_id` UNIQUE |
| `payment_attempts` | Single-use gateway attempts, outcome stored as last 4 digits only | last4 CHECK; status CHECK |
| `idempotency_keys` | Key, order, request hash, stored response status/body, created time | primary key = the `Idempotency-Key`; TTL purge |
| `tickets` | Issued ticket per seat, code UNIQUE, status `valid`/`refunded` | `UNIQUE (seat_id)` |

All timestamps are stored and transmitted as ISO-8601 UTC strings; Jalali dates and Persian
digits are presentation only (ADR 0005).

## 4. Key flows

**Browse → seat map → hold → checkout → pay → ticket**

1. `GET /api/events` lists published events (search, date filters, pagination); `GET /api/events/{id}`
   returns the event with its seat map. On `/events/<uuid>` the server also inlines a
   `#event-preload` JSON block so the SPA can seed its query cache at boot without a fetch.
2. The student selects up to `MAX_SEATS_PER_HOLD` (6) seats; `POST /api/holds` claims them
   atomically in one transaction and starts the hold TTL (default 600 s).
3. `/checkout/:holdId` shows the hold and countdown; `POST /api/holds/{id}/checkout` converts the
   active hold into one `pending_payment` order (idempotent: an existing order for the hold is
   returned).
4. `/payment/:orderId` creates a single-use attempt (`POST /api/orders/{id}/payment-attempts`),
   then confirms with `POST /api/orders/{id}/payment-confirm` and an `Idempotency-Key` header.
   The gateway classifies the card by its last 4 digits: success, declined, timeout.
5. On success the order becomes `paid` and a ticket per seat is issued in the same transaction;
   `/tickets` and `GET /api/tickets` list the student's tickets.

**Admin cancel and refunds** — `POST /api/admin/events/{id}/cancel` marks the event `cancelled`,
releases its active holds, cancels pending orders, marks tickets `refunded` and records simulated
refunds for paid orders, in one transaction. Cancellation is irreversible.

**Expiry** — holds past `expires_at` are released lazily when read or claimed, and by a sweep
every 30 s; an order whose hold/payment window has passed becomes `expired`.

## 5. Concurrency and no-double-booking

Three independent guards make a second active claim on the same seat impossible (ADR 0002):

- **Single write transaction** — `BEGIN IMMEDIATE` serialises writers; the claim is one
  conditional `UPDATE ... WHERE status = 'available'` and succeeds only if `changes` equals the
  number of requested seats.
- **Partial unique index** — `ux_active_claim` on `hold_seats(event_id, seat_id) WHERE active = 1`
  rejects a second active claim even if application code were wrong.
- **Final unique keys** — `tickets UNIQUE (seat_id)` and `orders UNIQUE (hold_id)` make
  double-issuing a ticket or creating a second order for one hold impossible at the schema level.

Payment replay and amount tampering are prevented by the server-side amount snapshot, the
single-use `payment_attempts`, and the `idempotency_keys` store (request hash mismatch → 422).
`npm run invariants` checks the resulting invariants I1–I5 with SQL (`db/invariants.sql`).

## 6. Security and frontend architecture

- Auth is an opaque session cookie `sid` (`HttpOnly`, `SameSite=Lax`, `Secure` in production)
  plus a `csrf` cookie and `X-CSRF-Token` header on every state-changing request; aborting on
  `Origin`/`Referer` mismatch (ADR 0003, [`docs/security/security-review.md`](../security/security-review.md)).
- The SPA is CSR with route-level code splitting and a lazy-loaded admin area; state is server
  state via TanStack Query plus local component state (ADR 0006). It is not SSR; the only
  server-inlined data is the `#event-preload` block.

## 7. Decisions (ADRs)

| ADR | Topic |
|---|---|
| [0001](../adr/0001-stack-and-layout.md) | Stack and repository layout |
| [0002](../adr/0002-sqlite-driver-concurrency-no-double-booking.md) | SQLite driver, concurrency model, no double-booking |
| [0003](../adr/0003-session-auth-csrf-rate-limiting.md) | Session auth, password hashing, CSRF, rate limiting |
| [0004](../adr/0004-simulated-payment-gateway-idempotency.md) | Simulated gateway, test cards, idempotent confirmation |
| [0005](../adr/0005-jalali-calendar-rtl-formatting.md) | Jalali calendar, Persian digits, RTL formatting |
| [0006](../adr/0006-frontend-state-styling.md) | Frontend state management, data fetching, styling |

Related: [`docs/api/reference.md`](../api/reference.md) (API), `specs/001/design.md` §§3–7 (DDL,
state machines, concurrency, payment), `specs/001/threat-model.md`, `specs/001/permission-matrix.md`.
