# Spec 001 — Campus Event: Persian RTL campus events ticket booking

- Lane: **critical** (payments simulation, auth/sessions, roles, seat-inventory concurrency, PII). Status: draft for gate **G1**.
- Inputs: `specs/001/intake.md` (human answers, 2026-12-27), `specs/001/research-notes.md`.
- Conventions: "the system" = SPA (React + Vite) + REST API (Express) + SQLite. API routes below are indicative; final shapes live in `api/openapi.yaml` (stage 3). Timestamps are stored/transmitted as ISO-8601 UTC; all user-facing dates are Jalali in `Asia/Tehran`.
- MoSCoW: **M** = Must (in MVP, Gherkin required), **S** = Should (in MVP if time allows), **C** = Could (not in MVP unless G1 promotes it).

## Request

Students at a single campus (~10k accounts, ~50 concurrent users, events with up to a few hundred seats) need a Persian, right-to-left website to browse campus events, pick numbered seats without two people ever getting the same seat, pay through a **simulated** card gateway, and see their tickets. A small admin area lets one seeded administrator create/edit/cancel events and view reservations. The site must be trustworthy with money-shaped flows (whole Toman, server-side amounts, idempotent confirmation), with sessions, with role boundaries, and with student PII, even though no real money moves.

## Roles and access model

| Role | How obtained | Can do |
|---|---|---|
| Guest | not signed in | Browse/search events, view event detail + seat map (read-only), register, log in |
| Student | self-registration (email + password) | Everything a guest can, plus hold seats, check out, pay (simulated), view own orders and "My tickets" (بلیت‌های من) |
| Admin | seeded only via seed script + env (`ADMIN_EMAIL`, `ADMIN_PASSWORD`); never via API | Everything a student can, plus create/edit/cancel events and view all reservations |

Indicative route → access matrix (deny by default; final list in stage 3):

| Route group | Guest | Student | Admin |
|---|---|---|---|
| `POST /api/auth/register`, `POST /api/auth/login` | 200/201 | n/a (already signed in) | n/a |
| `GET /api/events`, `GET /api/events/:id` (incl. seat statuses) | 200 | 200 | 200 |
| `POST /api/auth/logout`, `GET /api/auth/me` | 401 | 200 | 200 |
| `POST /api/holds`, `GET/DELETE /api/holds/:id`, `POST /api/holds/:id/checkout` | 401 | 200/201 (owner only, else 403) | 200/201 |
| `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/payment/*` | 401 | 200/201 (owner only, else 403) | 200/201 |
| `GET /api/tickets`, `GET /api/tickets/:id` | 401 | 200 (owner only, else 403) | 200 |
| `GET/POST /api/admin/events`, `PATCH /api/admin/events/:id`, `POST /api/admin/events/:id/cancel`, `GET /api/admin/reservations` | 401 | 403 | 200/201 |

## State machines

Seat status:

| From | To | Trigger | Who triggers |
|---|---|---|---|
| available | held | hold created atomically (R15) | Student (system enforces) |
| held | sold | payment confirmation success while hold is active (R26) | System, on gateway result |
| held | available | hold released (R20), hold expired (R19), payment declined/cancelled/timeout (R27–R29), event cancelled (R40) | Student / System / Admin |
| sold | sold (terminal) | No transition in MVP. Event cancellation records a simulated refund on the order; the seat stays sold and the event is unbookable (R40) | — |

Hold status:

| From | To | Trigger | Who triggers |
|---|---|---|---|
| active | converted | payment success | System (R26) |
| active | released | owner releases the hold (R20); admin cancels the event (R40) | Student / Admin |
| active | expired | `expires_at` reached (R19) | System (lazy check on every read/claim + sweep ≥ every 30 s) |

Order status:

| From | To | Trigger | Who triggers |
|---|---|---|---|
| (none) | pending_payment | checkout confirmed on an active hold (R23) | Student |
| pending_payment | paid | success confirmation while hold is still active (R26) | System (gateway result) |
| pending_payment | failed | declined card or gateway timeout (R27, R29) | System (gateway result) |
| pending_payment | cancelled | student cancels on the gateway page (R28); admin cancels the event (R40) | Student / Admin |
| pending_payment | expired | hold TTL reached before confirmation (R19, R30) | System |
| paid | refunded | admin cancels the event; **simulated** refund record, no real money (R40) | Admin |

Terminal order statuses: `failed`, `cancelled`, `expired`, `refunded`. No transition out of a terminal status is allowed (R25, R29, R30).

Invariants (must hold after every request):
- I1. A seat has at most one active claim (`held` or `sold`) at any time — enforced by a database unique constraint, not only application code.
- I2. A seat becomes `sold` only in the same transaction that sets its order to `paid`.
- I3. For every event, the count of `sold` seats equals the count of seats across `paid` + `refunded` orders.
- I4. Every ticket belongs to exactly one `paid` or `refunded` order and one seat; one ticket per seat.
- I5. An active hold always has `expires_at > now` when observed; anything past `expires_at` is treated as expired.

## User stories

**Guest**
- US-G1. As a guest, I want to browse upcoming campus events with Jalali dates and Toman prices, so that I can decide what to attend without creating an account.
- US-G2. As a guest, I want to search and filter events by text and date, so that I can find the event I care about quickly.
- US-G3. As a guest, I want to open an event and see which seats are still available, so that I know what I could book.
- US-G4. As a guest, I want to register or log in when I choose a seat, so that my booking is tied to my account.
- US-G5. As a guest using a keyboard or screen reader, I want the whole site in Persian, right-to-left, and operable without a mouse, so that I can use it independently.

**Student**
- US-S1. As a student, I want to register and log in with email and password, stay signed in safely, and log out, so that only I can act on my account.
- US-S2. As a student, I want to select one or more numbered seats and hold them for a short time while I pay, so that nobody else can take them during checkout.
- US-S3. As a student, I want to release a hold if I change my mind, and see a countdown until it expires, so that I do not block seats I will not buy and understand why a seat becomes free again.
- US-S4. As a student, I want to pay on a card-like simulated gateway page with clear success, declined, cancelled and timeout outcomes, so that I know exactly whether my seats are confirmed.
- US-S5. As a student, I want a "My tickets" page listing my paid tickets with event, seat, Jalali date and ticket code, so that I can show up at the event.
- US-S6. As a student, I want to be sure no other student can see or change my orders and tickets, so that my personal data and bookings stay private.
- US-S7. As a student, I want clear Persian error messages and recovery paths, so that I can fix problems (wrong password, taken seat, expired hold) without guessing.

**Admin**
- US-A1. As an admin, I want to sign in with the seeded admin account, so that only I can manage events.
- US-A2. As an admin, I want to create an event with title, description, venue, date/time, price and a seat layout, so that students can book it.
- US-A3. As an admin, I want to edit event details without corrupting existing sales, so that I can fix mistakes safely.
- US-A4. As an admin, I want to cancel an event, with holds released and paid orders recorded as simulated refunds, so that students are not left with invalid tickets.
- US-A5. As an admin, I want to view reservations per event and by status with student name/email and seat labels, so that I can answer questions at the door.
- US-A6. As an admin, I want student accounts to be unable to reach admin actions, so that event data cannot be tampered with.

## Requirements (EARS, numbered)

### A. Accounts and sessions

- **R1 (M)** When a guest submits a name (2–60 chars), a valid email and a password (8–128 chars, at least one letter and one digit), the system shall create an account with role `student`, store only a salted password hash (Argon2id, or bcrypt with cost ≥ 12), start an authenticated session and return 201.
- **R2 (M)** If registration input is invalid, the system shall return 422 with field-level Persian errors and create no account; if the email already exists (compared trimmed and case-insensitive), the system shall return 409 with a generic Persian message and create no second account.
- **R3 (M)** When a registration request contains role, isAdmin or any unknown field, the system shall ignore/reject it and always assign role `student`; no public endpoint shall create an admin or change a user's role.
- **R4 (M)** When a guest submits a registered email and the correct password, the system shall create a new server-side session, set the session cookie and return 200 with the user profile; if the email is unknown or the password is wrong, the system shall return 401 with the same generic code and message for both cases.
- **R5 (M)** When a session cookie is issued, it shall be `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when `NODE_ENV=production`, hold only an opaque session ID (≥ 128 bits entropy) with no personal data, and the session ID shall be regenerated at login (no session fixation).
- **R6 (M)** When an authenticated user logs out, the system shall delete the session server-side and clear the cookie; any later request presenting the old cookie shall return 401.
- **R7 (M)** When 5 failed logins occur for the same email within 15 minutes, the system shall reject further logins for that email with 429 (even with the correct password) until the window passes; login and registration shall also be IP rate-limited (20 requests per 15 minutes per IP → 429 with `Retry-After`).
- **R8 (M)** When a state-changing request (POST/PUT/PATCH/DELETE) carries an `Origin` header that does not match the site origin, or lacks a valid CSRF token where one is required, the system shall reject it with 403 and change no state.
- **R9 (M)** While a session is older than 12 hours (absolute) or has been idle for more than 2 hours (both env-configurable for tests), the system shall treat it as expired, return 401 with code `SESSION_EXPIRED`, and the SPA shall redirect to login and return to the original page after login.

### B. Events (public browsing)

- **R10 (M)** When a guest or student requests the event list, the system shall return only published, non-cancelled events that have not ended, ordered by start time ascending, each with title, venue, start (ISO UTC), price (integer Toman), total seats and available seats computed excluding expired holds.
- **R11 (M)** When the user supplies a search term and/or a date range (Jalali dates converted to `Asia/Tehran` day boundaries), the system shall return only matching events; search matches title or venue case-insensitively; invalid filter input shall return 422; zero matches shall return 200 with an empty list.
- **R12 (M)** When a user opens a published event, the system shall return title, description, venue, start and end (ISO UTC), price, and the seat layout with each seat's label and status (`available` | `held` | `sold`); held seats shall appear unavailable without exposing who holds them.
- **R13 (M)** When a seat's hold has already expired at read time, the system shall report that seat as available even if the background sweep has not yet run; a seat shall never be reported as both available and sold.
- **R14 (S)** When the event list is requested with `page` and `pageSize` (default 20, max 50), the system shall return that page plus the total count.

### C. Seat holds

- **R15 (M)** When an authenticated student requests a hold on 1 to 6 available seats of a published, not-yet-started event, the system shall, in one database transaction, create a hold (status `active`, `expires_at = now + HOLD_TTL_SECONDS`, default 600) and mark those seats `held`, returning 201 with hold id and `expires_at`.
- **R16 (M)** The system shall enforce at the database level that a seat has at most one active claim (`held` or `sold`) via a unique constraint, and shall claim seats only through a single conditional write inside a transaction that succeeds only if every requested seat is still available; when two or more requests race for the same seat, exactly one shall succeed and every other shall receive 409 `SEAT_UNAVAILABLE` naming the conflicting seat(s) with zero seats held by the losers.
- **R17 (M)** If any requested seat is not available at claim time, the system shall hold none of the requested seats and return 409; partial holds shall never exist.
- **R18 (M)** If a hold is requested for a cancelled event, an event that has already started, a seat that does not belong to the event, or an unknown event/seat, the system shall reject it with 409 `EVENT_CANCELLED` / 409 `EVENT_STARTED`, 422 `SEAT_NOT_IN_EVENT` or 404 respectively and hold nothing.
- **R19 (M)** When an active hold reaches `expires_at`, the system shall make its seats available again (lazily on every read/claim and by a sweep at least every 30 s), set the hold to `expired`, and move any order in `pending_payment` for that hold to `expired`.
- **R20 (M)** When the owning student releases an active hold, the system shall set the hold to `released` and make its seats available immediately; releasing an already terminal hold shall return 200 with the current status (idempotent).
- **R21 (M)** When a user other than the hold owner tries to read, release or check out a hold, the system shall return 403 and change nothing; an unauthenticated request shall return 401.
- **R22 (S)** While a student already has 3 active holds, the system shall reject a new hold request with 429 `HOLD_LIMIT`.

### D. Checkout and simulated payment

- **R23 (M)** When the owning student confirms checkout on an active, unexpired hold, the system shall create an order with status `pending_payment` and `total_toman = event.price_toman × seat count` (snapshotted), link the hold to the order, and return 201 with the order id and the hold's `expires_at` as the payment deadline; no seat becomes `sold` at this step; a repeat checkout on the same hold shall return the same order (200); checkout on an expired or released hold shall return 409 `HOLD_EXPIRED`.
- **R24 (M)** When a `pending_payment` order opens the simulated gateway, the page shall show a card-like form (card number, expiry MM/YY, CVV2, cardholder name) with `dir="ltr"` on the inputs, the amount in Persian digits, and a cancel button; the server-side mock gateway shall decide the outcome from a documented test-card table (success `4242 4242 4242 4242`; declined `4000 0000 0000 0002`; timeout `4000 0000 0000 9995` after `PAYMENT_TIMEOUT_SECONDS`, default 120; cancel button → cancelled; any other number → declined), return a single-use payment attempt id bound to the order and amount, and shall never persist or log PAN, expiry or CVV — only last-4 and outcome may be stored.
- **R25 (M)** When the gateway confirmation for an order arrives with an `Idempotency-Key` (UUID v4), the system shall process it in one atomic transaction; a repeat with the same key, or any confirmation against an order already in a terminal status, shall return the original outcome (200) without creating a second ticket, second charge or seat change; the same key with a different payload shall return 422 `IDEMPOTENCY_KEY_REUSED`; keys and responses shall be retained at least 24 hours.
- **R26 (M)** When a confirmation reports success for a `pending_payment` order whose hold is still active and whose payment attempt is unused, the system shall atomically set the order to `paid`, the hold to `converted`, its seats to `sold`, issue one ticket per seat with a unique unguessable code (≥ 64 bits entropy), record the payment outcome and last-4, and return 200 with the ticket codes.
- **R27 (M)** When a confirmation reports declined, the system shall set the order to `failed` (reason `declined`), release the hold and make the seats available immediately; no ticket is issued.
- **R28 (M)** When the student cancels on the gateway page, the system shall set the order to `cancelled`, release the hold and make the seats available immediately; no ticket is issued.
- **R29 (M)** When the gateway reports timeout, the system shall set the order to `failed` (reason `gateway_timeout`), release the hold and free the seats; a later success confirmation for that order shall return 409 `ORDER_NOT_PAYABLE` and sell no seat.
- **R30 (M)** When a success confirmation arrives for an order whose hold has already expired (`expires_at ≤ now`), the system shall set the order to `expired`, sell no seat, issue no ticket and return 409 `HOLD_EXPIRED`, even if another student has meanwhile taken the seat.
- **R31 (M)** The system shall compute the payable amount only from the stored event price × seat count; if a confirmation payload supplies an amount that differs, the system shall return 422 `AMOUNT_MISMATCH` and change no state; payload fields shall never set price or order status.
- **R32 (M)** Payment and order endpoints shall require authentication (401) and ownership (403 for another student's order); an unknown order id shall return 404; the mock gateway page data and confirmation shall only act on the owning student's order.
- **R33 (S)** When an authenticated student requests their orders, the system shall return only their own orders, newest first, with status, amount and timestamps.

### E. My tickets

- **R34 (M)** When an authenticated student opens "بلیت‌های من", the system shall return only tickets from orders owned by that student with status `paid` or `refunded`, each showing event title, Jalali start date/time, venue, row and seat number, price, ticket code and status.
- **R35 (M)** When a student requests a ticket or order by id that belongs to another student, the system shall return 403 and no data; unauthenticated requests shall return 401.
- **R36 (M)** When an admin cancels an event, its tickets shall show status `refunded` (simulated) in "My tickets" with the refunded amount and shall no longer be valid.

### F. Admin

- **R37 (M)** The system shall create the admin account only through a seed script that reads `ADMIN_EMAIL` and `ADMIN_PASSWORD` from the environment (stored hashed), is idempotent, and refuses to run with missing or weak credentials; no API endpoint shall create an admin or promote a student.
- **R38 (M)** When an admin submits a new event with title (3–120 chars), description (≤ 5000 chars), venue (2–120 chars), `start_at`, `end_at` (ISO-8601 UTC), `price_toman` (integer ≥ 0) and a seat layout of rows × seats per row totalling 1–500 seats, the system shall validate (`end_at > start_at`; publishing requires `start_at` in the future) and create it as `draft` or `published`, returning 201; invalid input shall return 422 with field errors.
- **R39 (M)** When an admin edits a non-cancelled event, the system shall allow changing title, description, venue, `start_at`, `end_at`, price and adding seats, and shall reject removing or relabelling a seat that is held or sold (409 `SEAT_IN_USE`) and any seat count below held + sold (409); existing orders keep their snapshotted total.
- **R40 (M)** When an admin cancels an event, the system shall set the event to `cancelled`, release all its active holds, set its `pending_payment` orders to `cancelled`, set its `paid` orders to `refunded` with `refund_amount = total` and `refunded_at` (simulated, no real money), mark the tickets `refunded`, and reject new holds with 409 `EVENT_CANCELLED`.
- **R41 (M)** When an admin requests reservations, the system shall return a paginated list of all orders (filterable by event and status) with student name and email, seat labels, amount, order status and Jalali-formatted timestamps; the view is read-only (no status edits).
- **R42 (M)** When any `/api/admin/*` endpoint is called, the system shall return 401 without a valid session and 403 for a student session, enforced server-side on every route regardless of what the UI shows.
- **R43 (S)** When an admin lists events, the system shall include draft events with held/sold/available counts and simulated revenue totals per event.

### G. Validation, errors, security

- **R44 (M)** The API shall validate every request body, query and path parameter against a schema and reject invalid or unknown values with 400/422 and a field-level error list; client-supplied role, status, price snapshot, sold flags or totals shall never be accepted (mass assignment blocked).
- **R45 (M)** Every error response shall be JSON `{ "error": { "code", "message", "fields"? } }` where `message` is Persian user-facing text and `code` is a stable machine code; statuses used: 400, 401, 403, 404, 409, 422, 429, 500; 500 responses shall contain no stack trace or internal detail; 429 shall include `Retry-After`.
- **R46 (M)** Every endpoint not explicitly public shall require a valid session (401) and the required role/ownership (403); authorization shall be deny-by-default.
- **R47 (M)** The system shall keep all secrets server-side (none in the SPA bundle), store passwords only hashed, and ensure logs never contain passwords, session tokens, PAN, expiry or CVV.
- **R48 (M)** Every API response shall include `Content-Security-Policy` (`default-src 'self'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` / `frame-ancestors 'none'`, and `Referrer-Policy: strict-origin-when-cross-origin`; HSTS shall be sent in production.

### H. Persian, RTL, accessibility, error states

- **R49 (M)** Every page shall render with `<html lang="fa" dir="rtl">`, and all user-facing text, labels, error messages and page titles shall be Persian.
- **R50 (M)** Every number displayed in the UI (prices, seat labels, dates, times, counts, countdowns, totals) shall use Persian digits ۰–۹, with prices shown as e.g. "۱۲۰٬۰۰۰ تومان"; numeric inputs shall accept both Persian and Latin digits and normalize them.
- **R51 (M)** Every date/time displayed shall be in the Jalali calendar in `Asia/Tehran` with Persian month names (e.g. "شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰"), while storage and API stay ISO-8601 UTC; formatting shall be verified via `Intl` `fa-IR-u-ca-persian` `resolvedOptions()` with `jalaali-js` as fallback.
- **R52 (M)** The seat map shall be a grid of buttons/ARIA grid with accessible names giving row, seat number and status (e.g. "ردیف ۲، صندلی ۵، در دسترس"), operable by keyboard (Tab, arrow keys, Enter/Space), with a visible focus indicator, target size ≥ 24×24 CSS px, and status conveyed by text/icon as well as colour; selected/held/sold states shall be exposed via `aria-pressed`/`aria-disabled`.
- **R53 (M)** Every form control shall have a programmatic label; validation errors shall be given in Persian text, linked to the field via `aria-describedby` with `aria-invalid`, summarised at the top of the form and announced via `role="alert"`; contrast shall be ≥ 4.5:1 for text and ≥ 3:1 for UI components.
- **R54 (M)** Login and registration shall allow paste and password managers (`autocomplete` attributes), offer an accessible show/hide password toggle, and shall not use CAPTCHA or cognitive tests (WCAG 3.3.8); already-entered data shall not be asked again within a flow (WCAG 3.3.7).
- **R55 (M)** While a hold is active, the UI shall show a live countdown in Persian digits, announce remaining time at 2 minutes and 30 seconds via `aria-live="polite"`, and on expiry show a Persian alert and refresh seat availability.
- **R56 (M)** Every data view shall handle loading, empty and error states in Persian with a retry action; 401 shall redirect to login preserving the return path; 403 shall show a Persian "دسترسی مجاز نیست" page; unknown routes shall show a Persian 404 page; network failure shall show a Persian message with retry.
- **R57 (S)** Pages shall use landmarks (header/nav/main/footer), a skip link, logical heading order and CSS logical properties (inline-start/end) instead of physical left/right.
- **R58 (S)** Animations shall respect `prefers-reduced-motion`; no autoplaying media.
- **R59 (C)** Events may carry a category used as an extra list filter.
- **R60 (C)** Admin reservations may be exported as CSV (admin-only).
- **R61 (C)** A dark/high-contrast theme may be offered.

## Acceptance criteria (Gherkin)

Each scenario carries `@R<n>` tags for the requirements it proves; every **M** requirement appears in at least one scenario with a failure or edge branch.

```gherkin
# --- Accounts and sessions ---
@R1 @R3
Scenario: Guest registers as a student even when the payload asks for admin
  Given a guest with name "سارا محمدی", email "sara@campus.ac.ir" and password "Campus1234"
  When the guest posts the registration with an extra field role="admin"
  Then the response is 201 with role "student"
  And an HttpOnly, SameSite=Lax session cookie is set
  And the stored password is a salted hash, not the plain text
  And no admin account exists with that email
@R2
Scenario: Invalid registration and duplicate email create no account
  Given a guest submits password "123" (too weak)
  When the guest registers
  Then the response is 422 with a Persian field error for password and no account is created
  When the guest registers with email "SARA@campus.ac.ir " for an existing account
  Then the response is 409 with a generic Persian message and still one account exists
@R4 @R5
Scenario: Login issues a fresh hardened session and failures are indistinguishable
  Given a registered student "sara@campus.ac.ir"
  When the student logs in with the correct password
  Then the response is 200 and the session id differs from any pre-login id
  And the cookie is HttpOnly, SameSite=Lax, Path=/ and not readable from document.cookie
  When a guest logs in with "sara@campus.ac.ir" and a wrong password
  Then the response is 401 with code INVALID_CREDENTIALS
  When a guest logs in with "nobody@campus.ac.ir" and any password
  Then the response is also 401 with the same code and message and no cookie
  And a request with a cookie value not in the session store returns 401
@R7
Scenario: Five failed logins lock the email for 15 minutes
  Given 5 failed logins for "sara@campus.ac.ir" within 15 minutes
  When the student submits the correct password
  Then the response is 429 with Retry-After and no session is created
  When the 15-minute window has passed
  Then the correct password logs in with 200
  And a 21st login attempt from one IP within 15 minutes returns 429
@R6 @R9
Scenario: Logout kills the session and idle sessions expire with a return path
  Given a logged-in student holding session cookie C
  When the student logs out
  Then the response is 200, the cookie is cleared, and reusing cookie C returns 401
  Given a student session whose idle time exceeds 2 hours (test config)
  When the student calls GET /api/auth/me
  Then the response is 401 with code SESSION_EXPIRED
  And the SPA redirects to login and returns to the same page after login
@R8
Scenario: Cross-origin state-changing request is rejected
  Given a logged-in student
  When the student posts to /api/holds with Origin "https://evil.example"
  Then the response is 403 and no hold is created
  And the same request from the site origin with a valid CSRF token succeeds
# --- Events ---
@R10 @R11
Scenario: Guests see only published future events and can search and filter
  Given a draft event, a cancelled event, an ended event, published future events "همایش هوش مصنوعی" and "کارگاه عکاسی"
  When a guest requests the event list
  Then only the two published future events are returned, sorted by start time, with Toman price and available seat count excluding expired holds
  When a guest searches "هوش" with a date range covering the first event's Tehran day
  Then only "همایش هوش مصنوعی" is returned
  When a guest searches "zzz"
  Then the response is 200 with an empty list and the UI shows a Persian empty state
  When a guest sends an invalid date filter
  Then the response is 422
@R12 @R13
Scenario: Seat statuses are truthful and anonymous
  Given event E has seat A-1 sold, A-2 held by another student, A-3 held with expires_at in the past (sweep not yet run) and A-4 available
  When a guest opens the detail of event E
  Then A-1 is "sold", A-2 is "held" with no holder information, A-3 is "available" and A-4 is "available"
  And no seat is reported as both available and sold
# --- Seat holds ---
@R15
Scenario: Student holds two seats for the default 10 minutes
  Given a logged-in student and a published future event with seats A-1 and A-2 available
  When the student requests a hold on A-1 and A-2
  Then the response is 201 with hold status "active" and expires_at = now + 600 seconds
  And both seats are "held"
  When a guest requests a hold on A-3
  Then the response is 401
  When the student requests a hold on 7 seats
  Then the response is 422 and nothing is held
@R16
Scenario: Two students race for the same last seat and the database enforces it
  Given seat "A-12" of a published future event is available
  When student 1 and student 2 submit hold requests for "A-12" at the same instant
  Then exactly one request receives 201 and the other receives 409 with code SEAT_UNAVAILABLE
  And the database holds exactly one active claim for "A-12" and the loser holds no seat
  When a direct SQL insert attempts a second active claim row for "A-12"
  Then SQLite raises a UNIQUE constraint error and the seat still has one active claim
@R17 @R18
Scenario: Holds are all-or-nothing and refuse ineligible targets
  Given seat A-1 is available, seat A-2 is sold, event C is cancelled, event S has started and event F has seat X
  When a student requests a hold on A-1 and A-2
  Then the response is 409 naming A-2, no hold is created and A-1 is still available
  When a student requests a hold on a seat of C, then of S, then on seat X via another event's id, then on a non-existent event
  Then the responses are 409 EVENT_CANCELLED, 409 EVENT_STARTED, 422 SEAT_NOT_IN_EVENT and 404 respectively, with no state change
@R19
Scenario: Expired hold releases seats even before the sweep runs
  Given a student holds seat A-1 with expires_at in the past and has a pending_payment order for it
  When any user reads event seats
  Then A-1 is reported "available"
  When the sweep runs
  Then the hold is "expired" and the order is "expired"
@R20 @R21
Scenario: Only the owner can release a hold, and release is idempotent
  Given student 1 holds seat A-1
  When student 2 sends DELETE for student 1's hold
  Then the response is 403 and A-1 is still held
  When student 1 releases the hold
  Then the response is 200, the hold is "released" and A-1 is available
  When student 1 releases the same hold again
  Then the response is 200 with status "released" and nothing changes
# --- Checkout and simulated payment ---
@R23
Scenario: Checkout turns an active hold into a pending order without selling seats
  Given a student holds seats A-1 and A-2 of an event priced 120000 Toman
  When the student confirms checkout
  Then the response is 201 with order status "pending_payment" and total_toman 240000
  And the order is linked to the hold, the deadline equals the hold expires_at, and both seats are still "held"
  When the student confirms checkout again on the same hold
  Then the same order is returned with 200 and no second order exists
  When a student checks out a hold whose expires_at has passed
  Then the response is 409 HOLD_EXPIRED
@R24
Scenario: Gateway page drives outcomes from test cards and never stores card data
  Given a pending_payment order for 240000 Toman
  When the student opens the simulated gateway
  Then the card inputs have dir="ltr", the amount is shown as "۲۴۰٬۰۰۰ تومان" in Persian digits and a cancel button is present
  When the student submits card 4242 4242 4242 4242 with a valid future expiry and CVV 123
  Then the mock gateway returns outcome "success", a single-use attempt id and last4 "4242"
  And no PAN, expiry or CVV appears in any database table or log line
  When the student submits an expired expiry date or a 2-digit CVV
  Then the gateway returns 422 and issues no attempt
@R25 @R26
Scenario: Successful payment converts hold to sold exactly once
  Given student 1 has a pending_payment order for seats A-1 and A-2 with an active hold and a fresh success attempt
  When the gateway confirmation is posted with Idempotency-Key "K1"
  Then the response is 200 with status "paid" and two ticket codes
  And the order is "paid", the hold is "converted" and both seats are "sold" in the same transaction
  When the same confirmation is posted again with key "K1"
  Then the response is 200 with the same body, the order still has 2 tickets and the seats changed once
  When the confirmation is posted again with key "K1" but a different attempt id
  Then the response is 422 IDEMPOTENCY_KEY_REUSED
@R27 @R28 @R29
Scenario: Declined, cancelled and timed-out payments fail the order and free the seats
  Given pending_payment orders with active holds and test cards 4000 0000 0000 0002 and 4000 0000 0000 9995
  When the gateway confirms outcome "declined"
  Then the order is "failed" with reason "declined", the hold is "released", the seats are "available" and no ticket exists
  And a later success confirmation for that order returns 409 ORDER_NOT_PAYABLE
  When the student presses cancel on the gateway page
  Then the order is "cancelled", the hold is "released" and no ticket is issued
  When PAYMENT_TIMEOUT_SECONDS elapse without a gateway answer
  Then the gateway reports outcome "timeout"
  And the order is "failed" with reason "gateway_timeout", the hold is "released" and a late success returns 409 ORDER_NOT_PAYABLE
@R30 @R31
Scenario: Expired holds cannot be paid and tampered amounts are rejected
  Given a pending_payment order with total_toman 240000
  When a confirmation arrives claiming amount 1000
  Then the response is 422 AMOUNT_MISMATCH and the order stays "pending_payment"
  Given a pending_payment order whose hold expires_at is in the past
  When a success confirmation arrives
  Then the response is 409 HOLD_EXPIRED, the order is "expired" and no ticket is issued
  And if another student now holds or buys that seat, the first student still gets no ticket
@R32
Scenario: Only the owner can pay or view an order
  Given student 1 owns pending_payment order O
  When a guest posts a confirmation for O
  Then the response is 401 and O is unchanged
  When student 2 posts a confirmation for O or gets O
  Then the response is 403 and O is unchanged
  When any user requests order id "does-not-exist"
  Then the response is 404
# --- My tickets ---
@R34
Scenario: My tickets shows only the student's own paid tickets
  Given student 1 has one paid order for seat A-1, one failed order, and student 2 has a paid order for seat B-1
  When student 1 opens "بلیت‌های من"
  Then only the ticket for A-1 is listed with event title, Jalali date/time, venue, row and seat, price and ticket code
  And the failed order and student 2's ticket are not listed
@R35
Scenario: Student cannot read another student's ticket or order
  Given student 2 owns ticket T and order O
  When student 1 requests T or O by id
  Then the response is 403 with no data
  When a guest requests T
  Then the response is 401
@R36
Scenario: Cancelled event tickets show a simulated refund
  Given student 1 holds a paid ticket for event E
  When an admin cancels event E
  Then student 1's ticket shows status "refunded" (simulated) with the refunded amount
  And the ticket is marked not valid
# --- Admin ---
@R37
Scenario: Admin exists only from the seed script
  Given the seed script runs with ADMIN_EMAIL and a strong ADMIN_PASSWORD
  Then exactly one admin account exists with a hashed password
  When the seed script is run again
  Then it is idempotent and still exactly one admin exists
  When the seed script runs without ADMIN_PASSWORD
  Then it refuses to create an admin
  When a guest registers with role "admin" or a student calls any endpoint with role "admin"
  Then they remain a student or the request is rejected, and no admin is created
@R38 @R39
Scenario: Admin creates and edits events without corrupting sales
  Given a logged-in admin
  When the admin creates a published future event with price_toman 120000 and 3 rows of 5 seats
  Then the response is 201 with 15 seats all "available"
  When the admin submits end_at before start_at, price_toman -1, 0 seats, 501 seats, or a 2-character title
  Then each response is 422 with field errors and no event is created
  Given event E has seat A-1 sold and seat A-2 held
  When the admin changes the title and raises the price
  Then the edit succeeds and the existing paid order keeps its original total
  When the admin tries to remove seat A-1 or relabel seat A-2
  Then the response is 409 SEAT_IN_USE
  When the admin tries to shrink the layout to 1 seat
  Then the response is 409 and the layout is unchanged
@R40
Scenario: Cancelling an event releases holds and records simulated refunds
  Given event E has one active hold, one pending_payment order and one paid order of 240000 Toman
  When an admin cancels event E
  Then the event is "cancelled", the hold is "released" and the pending order is "cancelled"
  And the paid order is "refunded" with refund_amount 240000 and a refunded_at timestamp (simulated)
  And its ticket is "refunded"
  When a student requests a new hold on event E
  Then the response is 409 EVENT_CANCELLED
@R41 @R42
Scenario: Admin reservations are visible to admins only
  Given orders exist for two events and two students
  When an admin requests reservations filtered by event E and status "paid"
  Then only matching orders are returned with student name and email, seat labels, amount, status and Jalali timestamps
  When a student calls the same endpoint
  Then the response is 403
  When a guest calls it
  Then the response is 401
# --- Validation, errors, security ---
@R44
Scenario: Client cannot set server-owned fields
  Given a logged-in student
  When the student posts a hold with fields "status":"sold" and "price_toman":0
  Then the request is rejected with 400 or the fields are ignored and no seat becomes sold
  When the student posts a hold with seat id "abc"
  Then the response is 422 with a field error
@R45
Scenario: Errors share one envelope and leak nothing
  When any client requests an unknown route /api/nope
  Then the response is 404 with JSON error code, Persian message and no HTML
  When a forced internal error occurs in a test build
  Then the response is 500 with a generic Persian message and no stack trace or file path
@R46
Scenario: Every protected route refuses the wrong caller
  Given the route list from the access matrix
  When each protected route is called without a session
  Then every response is 401
  When each student-only route is called by a student who does not own the resource
  Then every response is 403
  When each admin route is called by a logged-in student
  Then every response is 403
@R47
Scenario: Credentials and card data never appear in logs or the SPA bundle
  Given a full run of register, login, hold, payment and logout
  Then the API log contains no password, session token, PAN or CVV
  And the built SPA assets contain no ADMIN_PASSWORD, database path or server secret
@R48
Scenario: API responses carry the required security headers
  When any API response is returned
  Then it includes Content-Security-Policy with default-src 'self', X-Content-Type-Options nosniff
  And X-Frame-Options DENY and Referrer-Policy strict-origin-when-cross-origin
# --- Persian, RTL, accessibility, error states ---
@R49 @R50 @R51
Scenario: Every page is Persian, RTL, Persian digits and Jalali dates
  Given the pages: event list, event detail, login, register, seat map, gateway, my tickets, admin events, admin reservations, 404
  When each page is rendered
  Then its html element has lang="fa" and dir="rtl" and no untranslated English placeholder text is visible
  And an event priced 120000 Toman renders "۱۲۰٬۰۰۰ تومان" with counts in ۰–۹ digits
  When the student types Latin digits "12" into a numeric filter field
  Then the field normalizes them to Persian digits and the query still works
  Given an event stored with start_at "2027-01-02T15:30:00Z"
  When the event is displayed
  Then the date reads "شنبه ۱۲ دی ۱۴۰۵" and the time "۱۹:۰۰", while the API still returns "2027-01-02T15:30:00Z"
  And dates across the Nowruz boundary (1405-12-29 to 1406-01-01) and in a leap year convert correctly
@R52
Scenario: Seat picker works without a mouse and announces state
  Given the seat map of an event with seat "ردیف ۲، صندلی ۵" available and "ردیف ۲، صندلی ۶" sold
  When the student tabs to the seat map and moves with arrow keys
  Then focus is always visible on the current seat and each seat button is at least 24 by 24 CSS pixels
  And the available seat is announced as "ردیف ۲، صندلی ۵، در دسترس" and toggles aria-pressed on Enter or Space
  And the sold seat has aria-disabled="true" and its status is shown by icon/text, not colour alone
@R53 @R54
Scenario: Forms are accessible and authentication allows paste and password managers
  Given the registration and login forms
  When the student submits the registration form empty
  Then an error summary with role="alert" appears at the top in Persian
  And each invalid field has aria-invalid="true" and aria-describedby pointing to its Persian error text
  And text contrast is at least 4.5 to 1 and control contrast at least 3 to 1
  When the student pastes a password and uses password-manager autofill
  Then both work, a show/hide toggle with an accessible name is present, and no CAPTCHA or puzzle is shown
@R55
Scenario: Countdown announces thresholds and expiry refreshes the map
  Given a student has an active hold with 10 minutes remaining
  When the countdown reaches 2 minutes and then 30 seconds
  Then a polite live-region announcement in Persian digits states the remaining time
  When the countdown reaches zero
  Then a Persian alert appears and the seat map refreshes to show the seat available
@R56
Scenario: Every data view has Persian loading, empty and error states with recovery
  Given the API is stopped
  When the student opens the event list, then the seat map, then "بلیت‌های من"
  Then each view shows a Persian error message with a retry button and no blank screen
  When the API is back with no events
  Then the list shows a Persian empty state
  When the session expires mid-checkout
  Then the SPA redirects to login and returns to checkout after login
  When a student opens /admin/events
  Then a Persian "دسترسی مجاز نیست" page is shown
```

## Non-functional targets

| Area | Measurable target |
|---|---|
| API latency | p95 ≤ 300 ms read endpoints; ≤ 500 ms hold create, checkout, payment confirm; measured at 50 concurrent users locally (k6 or autocannon) |
| Concurrency correctness | ≥ 100 parallel double-claim attempts per seat across ≥ 10 seats: 0 double-sold, 0 double-held, 0 lost holds; invariant queries I1–I5 return zero violations after each run |
| Database | SQLite WAL mode, `foreign_keys=ON`, `busy_timeout` set; every claim/payment transition in one transaction; unique active-claim constraint present in migrations |
| Frontend performance | Lighthouse mobile (production build): Performance ≥ 90, Accessibility ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1; initial route JS ≤ 250 KB gzipped |
| Accessibility | WCAG 2.2 AA; axe-core 0 critical/serious issues on all pages; browse → register → hold → pay → my tickets and admin create/edit/cancel flows completed by keyboard only; one screen-reader smoke pass (NVDA or VoiceOver) |
| Security | 401/403 tests cover every protected route; IDOR matrix 100% covered; `npm audit` 0 high/critical at release; no secrets in SPA bundle (scan); parameterized SQL only; security headers on every API response; cookie flags verified by test |
| Privacy / PII | Stored student PII limited to name, email, password hash; card data limited to last-4 and outcome; logs verified free of passwords, tokens and card data |
| Reliability | Server restart preserves holds, orders and tickets; expiry sweep resumes after restart; no unhandled promise rejection in normal flows |
| Compatibility | Latest 2 versions of Chrome, Firefox, Edge and Safari; usable at 360 px width (reflow, WCAG 1.4.10) |
| Time handling | Stored/transmitted timestamps ISO-8601 UTC only; display Jalali, `Asia/Tehran`; conversions unit-tested across Nowruz and leap year |
| Error envelope | 100% of error responses match `{ error: { code, message, fields? } }`; no stack traces in any response |

## Out of scope (MVP cut line)

- Real payment gateway, real money, real refunds engine (refunds are simulated records only), stored payment methods, instalments.
- Real email or SMS delivery: no email verification, no password reset by email, no outbox table unless G1 asks for it. Confirmation is shown in-app.
- Two-factor auth, OAuth/social login, magic links, admin self-signup, multiple admins, roles beyond student/admin, per-event staff, permission management UI.
- Multi-campus or multi-tenant, waitlists, group bookings beyond one hold, seat-map designer (only rows × seats layout), pricing tiers, discount or promo codes, invoices/PDF.
- Student-initiated refunds, ticket cancellation, transfers, resale, QR codes, check-in or door-scanning app.
- Real-time push of seat changes (WebSocket/SSE); a manual or periodic refresh on the seat map is enough.
- Event cover image upload/media library (text-only events in MVP); 3D/WebGL/Blender and any heavy motion.
- Hosting/deployment decision (boxd.sh is a G6 decision, not approved), CI/CD, production monitoring; native mobile apps, PWA offline mode, languages other than Persian; scale beyond ~10k accounts and ~50 concurrent users or multi-node sessions.

## Open questions (for G1 — each has a proposed default to approve)

| # | Question | Proposed default |
|---|---|---|
| Q1 | How many seats may one order contain, and how many active holds may one student keep? | Max 6 seats per hold/order and max 3 active holds per student (R15, R22), both env-configurable. |
| Q2 | After a declined, cancelled or timed-out payment, should the student keep the hold to retry, or is the hold released? | Release immediately; the student starts a new hold to try again (simplest, prevents seat-squatting on failed cards). |
| Q3 | When an admin cancels an event with paid tickets, what happens in the simulation? | Paid orders become `refunded` with `refund_amount` and `refunded_at`, tickets show "refunded (simulated)"; sold seats stay sold, no money moves. |
| Q4 | Is there a booking cutoff before the event starts? | Holds and payments are allowed until `start_at`; no earlier cutoff. |
| Q5 | How long may a student sit on the gateway page before a timeout? | 120 seconds (`PAYMENT_TIMEOUT_SECONDS`), env-configurable; timeout test card triggers the timeout outcome. |
| Q6 | How is the seeded admin credential supplied and protected? | Seed script reads `ADMIN_EMAIL`/`ADMIN_PASSWORD` from local `.env`, refuses to run if missing or weak, is idempotent, and never prints the password. |

## Quality checklist (self-check before G1)

- [x] Guest, Student and Admin each have user stories; every requirement (R1–R61) has a MoSCoW priority.
- [x] Every Must requirement appears in at least one Gherkin scenario with a failure/edge branch.
- [x] Seat, hold and order state machines are explicit with triggers and actors; invariants I1–I5 listed.
- [x] NFRs are numeric; money, permissions and error criteria are flagged for line-by-line human review at G1.
- [x] No features beyond the intake; extras are marked Should/Could or out of scope.
