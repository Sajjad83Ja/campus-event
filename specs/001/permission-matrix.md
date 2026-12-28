# Permission matrix — Spec 001 Campus Event

- Source of truth: `api/openapi.yaml` (`x-authz` per operation) and `specs/001/spec.md` access model (R21, R32, R35, R42, R46).
- Policy: **deny by default**. Public operations are an explicit allow-list. Every other operation requires a valid session (401 `UNAUTHENTICATED` / `SESSION_EXPIRED`) and then the required role/ownership (403 `FORBIDDEN`). State-changing authenticated operations also require Origin + `X-CSRF-Token` (403 `CSRF_FAILED`) — CSRF is checked before auth where possible, so a bad Origin on a protected route returns 403 even without a session (tested both ways).
- Columns: **Guest** = no session; **Student (owner)** = session whose user owns the resource; **Student (other)** = session of a different student; **Admin** = admin session (may access student-owned resources; ownership bypassed); **Notes** = extra status codes.
- Rows marked *public* are the only operations allowed without a session.
- "Owner" for holds = `holds.user_id`; for orders = `orders.user_id`; for tickets = `tickets.user_id`. Ownership is checked inside the service/transaction, never in the client.
- Unknown resource ids return 404 (`NOT_FOUND` / `HOLD_NOT_FOUND`) regardless of caller role, except unauthenticated callers who get 401 first. Existing resources owned by another student return 403 (R21, R35) — the spec requires 403, not 404.

## Matrix

| # | Operation (method path) | x-authz roles / ownership | Guest | Student (owner) | Student (other) | Admin | Notes |
|---|---|---|---|---|---|---|---|
| 1 | `GET /api/health` | guest, student, admin / none | 200 | 200 | 200 | 200 | public |
| 2 | `POST /api/auth/register` | guest / none | 201 | n/a (already signed in → 409/200 per impl; treated as guest if no session) | same | same | public; 400/409/422/429 |
| 3 | `POST /api/auth/login` | guest / none | 200 | 200 (returns current user, no new session) | 200 | 200 | public; 401/422/429 |
| 4 | `POST /api/auth/logout` | student, admin / self | 401 | 200 | 200 (own session) | 200 | 403 CSRF |
| 5 | `GET /api/auth/me` | student, admin / self | 401 | 200 | 200 (own profile) | 200 | 401 `SESSION_EXPIRED` |
| 6 | `GET /api/events` | guest, student, admin / none | 200 | 200 | 200 | 200 | public; 422 invalid filter |
| 7 | `GET /api/events/{id}` | guest, student, admin / none | 200 / 404 | 200 / 404 | 200 / 404 | 200 / 404 | public; drafts/cancelled → 404 for non-admin? (published only; admin uses `/api/admin/events`) |
| 8 | `POST /api/holds` | student, admin / self | 401 | 201 | 201 (own new hold) | 201 | 400/404/409/422/429 |
| 9 | `GET /api/holds/{id}` | student, admin / owner-or-admin | 401 | 200 | **403** | 200 | 404 unknown |
| 10 | `DELETE /api/holds/{id}` | student, admin / owner-or-admin | 401 | 200 | **403** | 200 | 403 CSRF; idempotent |
| 11 | `POST /api/holds/{id}/checkout` | student, admin / owner-or-admin | 401 | 201 / 200 | **403** | 201 / 200 | 409 `HOLD_EXPIRED` |
| 12 | `GET /api/orders` | student, admin / self | 401 | 200 (own only) | 200 (own only) | 200 (own only; admin reservations is separate) | — |
| 13 | `GET /api/orders/{id}` | student, admin / owner-or-admin | 401 | 200 | **403** | 200 | 404 unknown |
| 14 | `POST /api/orders/{id}/payment-attempts` | student, admin / owner-or-admin | 401 | 201 | **403** | 201 | 403 CSRF; 409/422 |
| 15 | `POST /api/orders/{id}/payment-confirm` | student, admin / owner-or-admin | 401 | 200 | **403** | 200 | 403 CSRF; 409/422; Idempotency-Key |
| 16 | `POST /api/orders/{id}/payment-cancel` | student, admin / owner-or-admin | 401 | 200 | **403** | 200 | 403 CSRF; 409 |
| 17 | `GET /api/tickets` | student, admin / self | 401 | 200 (own only) | 200 (own only) | 200 (own only) | — |
| 18 | `GET /api/tickets/{id}` | student, admin / owner-or-admin | 401 | 200 | **403** | 200 | 404 unknown |
| 19 | `GET /api/admin/events` | admin / any | 401 | **403** | **403** | 200 | — |
| 20 | `POST /api/admin/events` | admin / any | 401 | **403** | **403** | 201 | 403 CSRF; 422 |
| 21 | `PATCH /api/admin/events/{id}` | admin / any | 401 | **403** | **403** | 200 | 403 CSRF; 409 `SEAT_IN_USE` |
| 22 | `POST /api/admin/events/{id}/cancel` | admin / any | 401 | **403** | **403** | 200 | 403 CSRF |
| 23 | `GET /api/admin/reservations` | admin / any | 401 | **403** | **403** | 200 | 422 bad filter |

## Route-policy implementation (mirrors `x-authz`)

| Policy | Middleware | Behaviour |
|---|---|---|
| `public` | none | No session required; session is still parsed if present (for UI role) |
| `self` | `requireAuth` | Any authenticated role; resource scoped to `session.user.id` |
| `owner-or-admin` | `requireAuth` → load resource → `requireOwnerOrAdmin` | 401 no session; 404 unknown id; 403 if `resource.user_id !== user.id && user.role !== 'admin'` |
| `admin` | `requireAuth` → `requireRole('admin')` | 401 no session; 403 for `student` |
| state-changing | `csrfGuard` before `requireAuth` | Origin mismatch or missing/bad `X-CSRF-Token` → 403 `CSRF_FAILED` |

## Notes and edge cases

- **Admin on student-owned endpoints:** allowed (spec matrix: Admin 200/201). Admin's `GET /api/orders` and `GET /api/tickets` still return only the admin's own records; all-reservations data comes from `/api/admin/reservations`.
- **Drafts and cancelled events:** `GET /api/events/{id}` returns 404 for non-published events to guests/students (R10, R12). Admin views them via `/api/admin/events`.
- **Deleted/nonexistent ids:** 404 after 401/403 ordering — unauthenticated → 401 first; authenticated non-owner with an unknown id → 404 (id not found before ownership can be evaluated).
- **Register while authenticated:** if a session cookie is present, the route still behaves as public (creates a new student account only if the email is free) — no implicit logout; the SPA hides register when signed in.
- **CSRF on unauthenticated register/login:** these two POSTs are exempt from `X-CSRF-Token` (no session yet) but still subject to IP rate limiting and strict validation; `SameSite=Lax` + Origin check still apply to login (Origin mismatch → 403) to prevent login CSRF.
- **Tests:** rows 17–23 (tickets and admin routes) are table-driven for all four caller columns in `tests/integration/api/permission-matrix.test.ts`. Rows 1–16 are exercised in the module integration suites: `tests/integration/api/health.test.ts` (row 1), `tests/integration/auth/register.test.ts` and `login.test.ts` (rows 2–5, including admin callers), `tests/integration/api/events.test.ts` (rows 6–7), `tests/integration/api/holds.test.ts` (rows 8–11, including the admin caller for `POST /api/holds`), `tests/integration/api/orders.test.ts` (rows 12–13, including the admin caller) and `tests/integration/api/payments.test.ts` (rows 14–16, including the admin caller for payment-attempts, payment-confirm and payment-cancel). Together they satisfy R46 and the "401/403 tests cover every protected route" NFR.
