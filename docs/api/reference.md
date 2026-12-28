# API reference — Campus Event

This page is a human-readable summary **derived from [`api/openapi.yaml`](../../api/openapi.yaml)**
(OpenAPI 3.1.0, 23 operations). `api/openapi.yaml` is the contract and remains the source of truth
for request/response schemas, parameter constraints and the `x-authz` policy per operation; if
this page and the YAML disagree, the YAML wins. The contract is frozen after G2/G3 approval —
changes require an architect + coordinator gate and a version note.

All paths are under `/api`. In production the API and the SPA share one origin (Express serves
both); in development Vite proxies `/api` to `http://localhost:3001`.

## Conventions

- **Format:** JSON request/response bodies; all timestamps are ISO-8601 UTC strings
  (`YYYY-MM-DDTHH:mm:ss.sssZ`). Jalali dates and Persian digits are a frontend concern.
- **Error envelope:** every error is `{ "error": { "code", "message", "fields"?, "details"? } }`.
  `message` is a Persian user-facing string; `fields` lists field-level validation problems.
  `code` is one of 22 values: `VALIDATION_FAILED`, `INVALID_CREDENTIALS`, `EMAIL_TAKEN`,
  `UNAUTHENTICATED`, `SESSION_EXPIRED`, `FORBIDDEN`, `CSRF_FAILED`, `NOT_FOUND`, `RATE_LIMITED`,
  `HOLD_LIMIT`, `SEAT_UNAVAILABLE`, `SEAT_NOT_IN_EVENT`, `EVENT_CANCELLED`, `EVENT_STARTED`,
  `HOLD_EXPIRED`, `HOLD_NOT_FOUND`, `ORDER_NOT_PAYABLE`, `AMOUNT_MISMATCH`,
  `IDEMPOTENCY_KEY_REUSED`, `PAYMENT_ATTEMPT_USED`, `SEAT_IN_USE`, `INTERNAL_ERROR`.
- **Auth:** session cookie `sid` (opaque 256-bit token; `HttpOnly`, `SameSite=Lax`, `Secure` in
  production). The cookie is the `cookieAuth` security scheme; operations that need no session
  declare `security: []` (health, events list/detail, register, login).
- **CSRF:** every state-changing authenticated request (POST/PATCH/DELETE except register/login)
  must send the `X-CSRF-Token` header (min 16 chars) equal to the `csrf` cookie, with an `Origin`
  matching `APP_ORIGIN`. Missing/mismatched → 403 `CSRF_FAILED`.
- **Idempotency:** `POST /api/orders/{id}/payment-confirm` requires an `Idempotency-Key` header
  (UUID v4, max 255 chars). Same key + same payload replays the stored response; same key with a
  different payload → 422 `IDEMPOTENCY_KEY_REUSED`.
- **Pagination:** list endpoints return `{ items: [...], meta: { page, pageSize, total, totalPages } }`
  (`page` ≥ 1, `pageSize` 1–50, default 20).
- **Caching:** all `/api/*` responses carry `Cache-Control: no-store`.
- **Rate limits:** login/register are DB-backed (5 failed logins per email / 15 min; 20 auth
  attempts per IP / 15 min) → 429 `RATE_LIMITED` with a `Retry-After` header (seconds).
- **Authorization:** documented per operation as `x-authz: { roles, ownership }`; enforced
  deny-by-default server-side. `owner-or-admin` means the owner or an admin; admin may also act on
  student-owned resources. Full matrix: `specs/001/permission-matrix.md`.

## Operations (23)

### System (1)

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| GET | `/api/health` | public (`security: []`) | Liveness/readiness probe (`{ status: "ok" }`) | 200, 500 |

### Auth (4)

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| POST | `/api/auth/register` | public (`guest`) | Create a student account and start a session | 201, 400, 409, 422, 429, 500 |
| POST | `/api/auth/login` | public (`guest`) | Log in with email and password; 429 carries `Retry-After` | 200, 400, 401, 422, 429, 500 |
| POST | `/api/auth/logout` | student, admin (self); CSRF | Log out and delete the server-side session | 200, 401, 403, 500 |
| GET | `/api/auth/me` | student, admin (self) | Current authenticated user | 200, 401, 500 |

### Events (2)

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| GET | `/api/events` | public | List published, not-cancelled, not-ended events; query `q`, `from`, `to`, `page`, `pageSize` | 200, 422, 500 |
| GET | `/api/events/{id}` | public | Event detail with seat layout and seat statuses | 200, 404, 422, 500 |

### Holds (4)

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| POST | `/api/holds` | student, admin (self); CSRF | Atomically hold 1..`MAX_SEATS_PER_HOLD` seats | 201, 400, 401, 403, 404, 409, 422, 429, 500 |
| GET | `/api/holds/{id}` | student, admin (owner-or-admin) | Get a hold | 200, 401, 403, 404, 500 |
| DELETE | `/api/holds/{id}` | student, admin (owner-or-admin); CSRF | Release an active hold (idempotent) | 200, 401, 403, 404, 500 |
| POST | `/api/holds/{id}/checkout` | student, admin (owner-or-admin); CSRF | Turn an active hold into a `pending_payment` order (201 new, 200 existing) | 201, 200, 401, 403, 404, 409, 500 |

### Orders and payments (5)

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| GET | `/api/orders` | student, admin (self) | List the caller's orders, newest first; `page`, `pageSize` | 200, 401, 422, 500 |
| GET | `/api/orders/{id}` | student, admin (owner-or-admin) | Get an order with seats and tickets | 200, 401, 403, 404, 422, 500 |
| POST | `/api/orders/{id}/payment-attempts` | student, admin (owner-or-admin); CSRF | Open the simulated gateway: create a single-use attempt | 201, 400, 401, 403, 404, 409, 422, 500 |
| POST | `/api/orders/{id}/payment-confirm` | student, admin (owner-or-admin); CSRF + **`Idempotency-Key`** | Confirm the gateway result for an order (idempotent) | 200, 400, 401, 403, 404, 409, 422, 500 |
| POST | `/api/orders/{id}/payment-cancel` | student, admin (owner-or-admin); CSRF | Cancel on the gateway page: cancel order, release hold, free seats (idempotent, 200) | 200, 401, 403, 404, 409, 500 |

### Tickets (2)

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| GET | `/api/tickets` | student, admin (self) | List the caller's tickets; `page`, `pageSize` | 200, 401, 422, 500 |
| GET | `/api/tickets/{id}` | student, admin (owner-or-admin) | Get one ticket | 200, 401, 403, 404, 422, 500 |

### Admin (5) — `roles: [admin]` only; students get 403

| Method | Path | Auth / role | Purpose | Status codes |
|---|---|---|---|---|
| GET | `/api/admin/events` | admin; `status`, `page`, `pageSize` | List all events (any status) | 200, 401, 403, 422, 500 |
| POST | `/api/admin/events` | admin; CSRF | Create an event (draft or published) | 201, 400, 401, 403, 422, 500 |
| PATCH | `/api/admin/events/{id}` | admin; CSRF | Update an event (changed fields only) | 200, 400, 401, 403, 404, 409, 422, 500 |
| POST | `/api/admin/events/{id}/cancel` | admin; CSRF | Cancel an event; releases holds, cancels pending orders, refunds paid orders (simulated), invalidates tickets | 200, 401, 403, 404, 500 |
| GET | `/api/admin/reservations` | admin; `eventId`, `status`, `page`, `pageSize` | Read-only view of all orders/reservations | 200, 401, 403, 422, 500 |

Count check: 1 system + 4 auth + 2 events + 4 holds + 5 orders/payments + 2 tickets + 5 admin = **23**.

## Status code meanings

| Code | Meaning |
|---|---|
| 400 | Malformed request body/JSON |
| 401 | No session, or session expired (`UNAUTHENTICATED` / `SESSION_EXPIRED`) |
| 403 | Not allowed: wrong role, not owner, or CSRF/Origin failure (`FORBIDDEN` / `CSRF_FAILED`) |
| 404 | Resource not found (or not visible to the caller) |
| 409 | State conflict: seat unavailable, hold expired, order not payable, event cancelled/started |
| 422 | Validation error (`fields`) or semantic error such as `AMOUNT_MISMATCH`, `IDEMPOTENCY_KEY_REUSED` |
| 429 | Rate limited; `Retry-After` header gives the wait in seconds |
| 500 | Unexpected server error (`INTERNAL_ERROR`; no internals leaked) |

## Related documents

- [`api/openapi.yaml`](../../api/openapi.yaml) — the contract (schemas, constraints, `x-authz`).
- [`docs/architecture/overview.md`](../architecture/overview.md) — components, data model, flows.
- `specs/001/permission-matrix.md`, `specs/001/threat-model.md`, `specs/001/design.md` §11.
- `docs/adr/0004-simulated-payment-gateway-idempotency.md` — payment/idempotency rules.
