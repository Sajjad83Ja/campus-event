# Threat model — Spec 001 Campus Event (Persian RTL ticket booking)

- Date: 2026-12-27 · Lane: critical · Inputs: `specs/001/spec.md`, `specs/001/design.md`, `api/openapi.yaml`, `docs/adr/0001–0006`.
- Method: STRIDE per component + abuse cases from the spec's risk tags (simulated-payment, auth-sessions, pii, authorization, concurrency, accessibility, data-integrity).
- "R-numbers" refer to `specs/001/spec.md`. Verification column maps to the Stage 6 verification list (§6).

## 1. Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| Seat inventory truth (one claim per seat, sold only with paid order) | Money-shaped integrity; double-booking breaks trust | `seats`, `hold_seats` (`ux_active_claim`), `orders`, `tickets` |
| Student accounts and PII (name, email, password hash) | Privacy; ~10k students | `users`, `sessions`, `login_attempts` |
| Session tokens and CSRF tokens | Account takeover if stolen | `sid` cookie (raw), `sessions.id` (sha256), `csrf` cookie |
| Order totals and payment outcomes | Price tampering / free tickets | `orders.total_toman` (snapshot), `payment_attempts` (last4 + outcome only) |
| Ticket codes | Entry credential (unguessable, ≥64 bits) | `tickets.code` |
| Admin capability (create/edit/cancel events, reservations view) | Event tampering, PII exposure | `users.role='admin'`, `/api/admin/*` |
| Admin seed credentials | Bootstrap of admin role | `.env` (`ADMIN_EMAIL`, `ADMIN_PASSWORD`), never in repo |
| Simulated refund records | Correctness of cancellation | `orders.refund_amount/refunded_at`, `tickets.status` |

## 2. Actors and trust boundaries

| Actor | Trust | Notes |
|---|---|---|
| Guest | Untrusted | Can read events, register, login. No session. |
| Student | Untrusted, authenticated | Owns only their own holds/orders/tickets. |
| Admin | Trusted but still authenticated | Seeded only; same session mechanics; may access student-owned resources and `/api/admin/*`. |
| Attacker / other student | Untrusted | Tries IDOR, replay, race, CSRF, XSS, enumeration. |
| Browser | Partially trusted | Cookie is HttpOnly; `csrf` cookie readable; SPA bundle is public. |
| API process + SQLite file | Trusted | Single process; DB file on disk (gitignored, outside web root). |
| Build-time environment (`.env`) | Trusted secret store | Never bundled into SPA; `VITE_*` vars only for public config. |

Boundaries (B):
- **B1 Browser ↔ API** (HTTP): all input is untrusted; cookie `sid`, `csrf` cookie, `X-CSRF-Token`, `Origin`, JSON bodies, path/query params.
- **B2 API ↔ SQLite**: single process, parameterized SQL only; DB file not served.
- **B3 Build/ops ↔ repo**: `.env`, `ADMIN_PASSWORD`, DB path must never reach `src/web` bundle or logs.
- **B4 Gateway page (SPA) ↔ mock gateway (API)**: the "card form" is client code; the server decides outcome and amount; PAN/expiry/CVV never leave request memory.

## 3. STRIDE per component

### 3.1 Browser / SPA (React)
| Threat | Scenario | Mitigation | Req |
|---|---|---|---|
| Spoofing | Malicious site posts to API with victim's cookie | `SameSite=Lax`, Origin check, `X-CSRF-Token` double-submit (ADR 0003) | R8 |
| Tampering | User edits JS to send `amountToman` or `status` | Server ignores/rejects client-owned fields; amount compared to snapshot; `.strict()` bodies | R31, R44 |
| Repudiation | User denies holding seats | Server-side `holds`/`orders`/timestamps; no client-only state | R15, R23 |
| Information disclosure | XSS via event title/description rendered to others | React escapes by default; no `dangerouslySetInnerHTML`; CSP `default-src 'self'`; zod length limits; event text validated on write | R38, R48 |
| DoS | Bundle bloat / infinite retry | Size budget; query retry limited to 2 on 5xx | NFR |
| Elevation | Student opens `/admin/events` in UI | Route guard shows 403 page; server still returns 403 | R42, R46 |

### 3.2 API — auth and sessions
| Threat | Scenario | Mitigation | Req |
|---|---|---|---|
| Spoofing | Credential stuffing / brute force on login | 5 failed logins per email / 15 min → 429 even with correct password; 20/15 min per IP → 429 + `Retry-After`; identical 401 for unknown email and wrong password; dummy hash compare | R4, R7 |
| Spoofing | Session fixation: attacker plants a known session id | New 256-bit token row on every login; pre-login token never reused; cookie set on login | R5 |
| Spoofing | Stolen cookie replayed after logout | Logout deletes the row server-side; old cookie → 401 | R6 |
| Spoofing | Guessing session token | 256-bit random, only sha256 stored in DB | R5, R47 |
| Information disclosure | Password or token in logs/errors | bcryptjs hash only; logger redaction (`password`, `token`, `cardNumber`, `expiry`, `cvv2`); 500 returns generic message | R47 |
| Tampering | Mass assignment `role: "admin"` on register | zod `.strict()` rejects unknown fields; role hard-coded `student`; no endpoint changes role | R3, R44 |
| Elevation | Admin created via API | Seed script only; no admin creation/promotion route | R37, R42 |
| Elevation | Missing auth on a route | Deny-by-default policy: every route declares `x-authz`; table-driven 401/403 test | R46 |
| DoS | Registration flood | IP limit 20/15 min on login+register; `login_attempts` rows swept | R7 |
| Repudiation | User claims they were logged out | `sessions` rows created/deleted with timestamps | R6, R9 |

### 3.3 API — events and holds
| Threat | Scenario | Mitigation | Req |
|---|---|---|---|
| Tampering | Two students claim the same seat simultaneously | `BEGIN IMMEDIATE`; conditional `UPDATE ... WHERE status='available'`; `changes === requested.length`; `ux_active_claim` partial unique index; ROLLBACK on mismatch | R16, I1 |
| Tampering | Partial hold (one seat held, one fails) | Single transaction; any failure rolls back all seats; no partial holds | R17 |
| Tampering | Hold on seat from another event / unknown event | Seats selected `WHERE event_id=?`; `rows.length !== seatIds.length` → 422 `SEAT_NOT_IN_EVENT`; unknown event → 404 | R18 |
| Tampering | Hold on cancelled or started event | Event status/time checked inside the transaction → 409 `EVENT_CANCELLED` / `EVENT_STARTED` | R18 |
| DoS / abuse | Seat squatting: hold many seats without paying | `HOLD_LIMIT` 3 active holds, `MAX_SEATS_PER_HOLD` 6, TTL 600 s; lazy expiry + 30 s sweep frees seats; failed/cancelled/timeout payment releases hold (Q2) | R15, R19, R22 |
| Information disclosure | Seat map reveals who holds a seat | `held` exposes no holder identity; only status | R12 |
| Tampering | Expired hold still blocks a seat | Lazy expiry on every read/claim + sweep; reads treat `expires_at <= now` as expired | R13, R19 |
| Tampering | Hold expiry not processed after restart | Expiry derived from `expires_at` in DB; startup sweep + interval | R19 |
| Elevation | Other student reads/releases/checks out a hold (IDOR) | Ownership check (`hold.user_id === session.user.id`, admin bypass) → 403; no session → 401 | R21 |
| Tampering | Releasing a converted hold to resell seat | Release only applies to `active` holds; terminal holds return 200 current status, no seat change | R20 |

### 3.4 API — checkout, orders, payment
| Threat | Scenario | Mitigation | Req |
|---|---|---|---|
| Tampering | Price tampering: client sends a lower amount or price | `total_toman` computed server-side at checkout (price × seats) and snapshotted; confirm compares `amountToman` to stored total → 422 `AMOUNT_MISMATCH`; payload never sets price/status | R23, R31 |
| Tampering | Payment-confirm replay creates second ticket | `Idempotency-Key` + request hash + stored response; order update guarded `WHERE status='pending_payment'`; `tickets UNIQUE(seat_id)`; replay returns stored body | R25, R26 |
| Tampering | Same key with a different attempt/amount | Hash mismatch → 422 `IDEMPOTENCY_KEY_REUSED` | R25 |
| Tampering | Confirm against terminal order re-opens it | Terminal statuses immutable; `paid/refunded` → 200 current state; `failed/cancelled/expired` → 409 `ORDER_NOT_PAYABLE`; no seat changes | R25, R29 |
| Tampering | Reuse of a payment attempt id | Attempt must be `created` and belong to the order; otherwise 409 `PAYMENT_ATTEMPT_USED`; new attempt cancels prior `created` attempt | R24, R26 |
| Tampering | Success confirmation after hold expired / seat resold | Hold `status='active' AND expires_at > now` checked in the same transaction; else order → `expired`, 409 `HOLD_EXPIRED`, no ticket | R30 |
| Spoofing | Calling confirm with an attempt from another order | Attempt `order_id` must equal path order id → 409 `PAYMENT_ATTEMPT_USED`/404 | R24, R32 |
| Information disclosure | PAN/expiry/CVV stored or logged | Never persisted; only `last4` + outcome; logger redaction; 422 messages mention field names only | R24, R47 |
| Information disclosure | Order id enumeration | UUID v4 ids; ownership check → 403; unknown → 404 | R32, R35 |
| Elevation | Student pays/views another student's order (IDOR) | `requireOwner` on all order/payment routes → 403 | R32, R35 |
| DoS | Repeated attempt creation for one order | New attempt supersedes old; attempts bounded per order; order must be `pending_payment` | R24 |
| Repudiation | Dispute over payment outcome | `payment_attempts.status`, `orders.status/failure_reason/paid_at`, `idempotency_keys` retained ≥24 h | R25, R29 |

### 3.5 API — tickets and admin
| Threat | Scenario | Mitigation | Req |
|---|---|---|---|
| Information disclosure | Student reads another's tickets/orders (IDOR) | Owner check on `GET /api/tickets/{id}`, `GET /api/orders/{id}` → 403 | R35 |
| Spoofing | Guessing ticket codes | ≥64-bit entropy code (24-char base32 ≈ 120 bits), `UNIQUE` | R26 |
| Elevation | Student calls `/api/admin/*` | `requireRole('admin')` server-side on every admin route → 403; guest → 401 | R42, R46 |
| Tampering | Admin edit removes/relabels sold or held seats | Reject with 409 `SEAT_IN_USE`; shrink below held+sold rejected; existing order totals unchanged | R39 |
| Tampering | Admin cancels event to avoid refunds / leaves tickets valid | Cancel sets orders `refunded` (simulated), tickets `refunded`, holds released, pending orders `cancelled` in one transaction | R40 |
| Information disclosure | Admin reservations leak to students | Admin-only; read-only | R41, R42 |
| DoS | Admin event creation with 500+ seats | Validation 1–500 seats, rows/seats bounds | R38 |

### 3.6 Data layer (SQLite) and operations
| Threat | Scenario | Mitigation | Req |
|---|---|---|---|
| Tampering | SQL injection via query/body | Parameterized statements only; no string interpolation of user input | R44 |
| Tampering | Direct DB write creates second active claim | `ux_active_claim` partial unique index + `tickets UNIQUE(seat_id)`; `INSERT OR REPLACE` banned | R16, I1 |
| Tampering | Invariant drift (sold seats ≠ paid orders) | Transactional transitions; invariant SQL I1–I5 in tests and startup self-check | I2–I4 |
| Information disclosure | DB file or `.env` committed | `.gitignore` covers `db/data/`, `.env*`; `.env.example` only | R47 |
| Information disclosure | Secrets in SPA bundle | Only `VITE_*` public vars; `ADMIN_PASSWORD`, DB path, server secrets never imported in `src/web`; bundle scan test | R47 |
| Spoofing | CSRF via missing Origin on same-origin POST | Double-submit `X-CSRF-Token` + `SameSite=Lax` | R8 |
| Clickjacking | Site framed by attacker | `X-Frame-Options: DENY` + CSP `frame-ancestors 'none'` | R48 |
| MIME sniffing / injection | Script from other origin | `X-Content-Type-Options: nosniff`, CSP `default-src 'self'` (no inline) | R48 |
| Downgrade | Plain HTTP in production | HSTS in production | R48 |
| DoS | Large JSON bodies | `express.json` limit 100 KB | — |
| Availability | Long-running write locks | `busy_timeout=5000`; short transactions; synchronous single process | NFR |

## 4. Abuse cases (explicit)

1. **Seat squatting via holds.** A student holds the best seats repeatedly to block others. Controls: max 6 seats/hold, max 3 active holds per student (env-configurable), 10-min TTL, immediate release on failed/cancelled/timeout payment, admin can cancel event; a user can start a new hold after expiry. Residual: a determined student with multiple accounts can still hold 3×6 seats at a time; acceptable for a single campus with self-registration and no email verification (out of scope).
2. **IDOR on holds/orders/tickets.** Student changes the UUID in `/api/holds/{id}`, `/api/orders/{id}`, `/api/tickets/{id}`, `/api/orders/{id}/payment-*`. Controls: ownership check in the service inside the transaction, 403 (never 404-leaking), table-driven permission matrix test covering every route. Admin may read (documented in `permission-matrix.md`), and cannot be impersonated.
3. **Admin escalation.** Registering with `role: "admin"`, PATCHing own user, calling `/api/admin/*` as student. Controls: strict schema rejects unknown fields; role column only written by seed; every admin route has `requireRole('admin')`; no user-update endpoint exists in the MVP.
4. **Price tampering.** Sending `price_toman: 0`, `total_toman: 1000`, `amountToman: 1000` on confirm, or a `status: "paid"` field on hold/checkout. Controls: server snapshot at checkout; amount mismatch 422; strict schemas reject extra fields; no client field maps to a column.
5. **Payment-confirm replay.** Double-click / network retry / malicious replay of a success confirm. Controls: idempotency key + hash + stored response; terminal-order guard; single-use attempt; ticket `UNIQUE(seat_id)`; the whole confirm in one transaction.
6. **Amount mismatch / wrong attempt.** Confirm with an attempt from another order or after a new attempt was created. Controls: attempt belongs to order and is `created`; superseded attempts are `cancelled`.
7. **XSS via event text.** Admin (or a compromised admin) stores `<script>` in title/description; student renders it. Controls: React escaping, no `dangerouslySetInnerHTML`, CSP `default-src 'self'` (no inline scripts), length limits; admin-only write. Residual: stored text is still attacker-controlled if admin account compromised — CSP blocks script execution.
8. **CSRF.** Evil page POSTs `/api/holds` or `/api/orders/{id}/payment-confirm` with victim cookie. Controls: `SameSite=Lax` blocks cross-site POST cookies; Origin check; `X-CSRF-Token` double-submit. A missing Origin from a non-browser client without the token is rejected.
9. **Session fixation / hijack.** Pre-set cookie value, or stolen cookie. Controls: new token per login, HttpOnly, Secure in prod, sha256 at rest, idle/absolute expiry, logout deletes row, no token in URLs or logs.
10. **Enumeration.** Login reveals whether an email exists; ticket/order ids reveal existence. Controls: identical `INVALID_CREDENTIALS`; UUID ids; ownership 403 (known id of another user) vs 404 (unknown id) is documented and accepted because ids are unguessable (residual: a leaked id reveals existence to an authenticated user only).
11. **Hold-limit bypass by racing holds.** Two simultaneous hold requests from one user both pass the active-hold count. Because the claim transaction is `BEGIN IMMEDIATE` and the count + insert are in the same transaction, the second sees the first's committed hold; limit holds.
12. **Accessibility as an attack surface?** Not a security threat, but a compliance risk: keyboard traps, missing labels, colour-only status, tiny targets. Covered by R52–R55 and axe tests; see test-strategy.

## 5. Residual risks

| Risk | Why accepted | Follow-up |
|---|---|---|
| Multi-account seat squatting (no email verification, out of scope) | Spec out-of-scope: no email/SMS; single campus | Could add campus-domain email check post-MVP |
| 403 vs 404 existence oracle for authenticated users on UUID ids | UUID v4 not enumerable; spec requires 403 for other owners (R21, R35) | Keep |
| No real refund/money | Simulated gateway by spec | Out of scope |
| `node:sqlite` experimental status | ADR 0002 fallback to better-sqlite3 | Stage 5/6 verification |
| Admin single account, no MFA | Out of scope (no 2FA); strong seeded password + rate limits | Post-MVP |
| CSRF token readable by JS (by design, double-submit) | XSS would already defeat it; CSP + React escaping reduce XSS | Keep |
| Logs redaction is deny-list based | New fields could be logged accidentally | Code review + log grep test in stage 6 |
| SQLite single writer under heavy load | Target ~50 concurrent users; synchronous design | Measure in concurrency test |
| Inline event preload JSON in `/events/<uuid>` HTML (`#event-preload`) | Public published-event data only (same fields as `GET /api/events/:id`, no user/session data); `<`, `>`, `&`, U+2028/9 escaped in the JSON, `data-event-id` attribute-escaped and UUID-validated; non-executable `application/json` block under the unchanged strict CSP; client parses with `JSON.parse` and validates id/title/seats structurally | Keep escaping and CSP unchanged; see docs/security/security-review.md §9 |

## 6. Stage 6 verification list

| # | Check | Method | Req |
|---|---|---|---|
| V1 | Every protected route returns 401 without session, 403 for wrong role/owner | Table-driven Supertest from `permission-matrix.md` | R21, R32, R35, R42, R46 |
| V2 | IDOR matrix 100% covered (holds, orders, payments, tickets) | Same table-driven tests | R21, R32, R35 |
| V3 | Concurrent claim: ≥100 parallel double-claims per seat across ≥10 seats → exactly one 201, rest 409 `SEAT_UNAVAILABLE`, 0 anomalies | Concurrency test + invariant SQL I1–I5 | R16, I1–I5 |
| V4 | Direct SQL second active claim raises UNIQUE error | Integration test on `ux_active_claim` | R16, I1 |
| V5 | Register with `role: admin` / extra fields rejected; role always student | Integration test | R3, R44 |
| V6 | 5 failed logins → 429 even with correct password; 21st IP request → 429 + `Retry-After`; window reset works | Integration with env TTL overrides | R7 |
| V7 | CSRF: cross-origin Origin → 403 `CSRF_FAILED`, missing token → 403, valid token + origin → success | Integration + Playwright | R8 |
| V8 | Session: cookie flags (HttpOnly, SameSite=Lax, Path=/, Secure in prod), token differs after login, logout invalidates, idle/absolute expiry → 401 `SESSION_EXPIRED` | Supertest + cookie jar inspection | R5, R6, R9 |
| V9 | Payment: replay same key returns same body; same key different payload → 422; terminal order → original outcome; amount mismatch → 422; expired hold → 409 `HOLD_EXPIRED` + order expired | Integration | R25–R31 |
| V10 | Card data never stored/logged: query all tables and log lines for PAN/CVV/expiry; bundle scan for secrets | Test + grep | R24, R47 |
| V11 | Headers on every API response (CSP default-src 'self', nosniff, DENY, Referrer-Policy, HSTS in prod) | Supertest | R48 |
| V12 | Error envelope 100%: unknown route JSON 404, forced 500 has no stack | Supertest | R45 |
| V13 | Admin seed: idempotent, refuses missing/weak, no admin via API | Seed script test | R37 |
| V14 | Event edit/cancel invariants: `SEAT_IN_USE`, refunds, tickets refunded, holds released | Integration | R39, R40 |
| V15 | Rate limits and TTLs work with env overrides (`PAYMENT_TIMEOUT_SECONDS=1`, `HOLD_TTL_SECONDS`, session hours) | Integration | R7, R19, R24, R29 |
| V16 | axe-core 0 critical/serious on all pages; keyboard-only full flow; seat map ARIA contract | Playwright + axe | R52–R55 |
| V17 | Initial JS ≤ 250 KB gz; Lighthouse targets; `npm audit` 0 high/critical | Build script + Lighthouse | NFR |
| V18 | Invariant SQL I1–I5 return zero violations after the full E2E and concurrency runs | Invariant script | I1–I5 |
