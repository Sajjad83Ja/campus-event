# Intake — Campus Event (Persian RTL ticket booking)

Recorded: 2026-12-27 (UTC) · Lane: **critical** · Spec: 001

## Request (human, verbatim intent)
Build a Persian RTL campus events ticket booking website. Students browse events, reserve
seats without double-booking, and pay with a simulated payment. Full 8-stage workflow,
gates G1-G6, dashboard at every stage, commit+push after each stage, approval before deploy,
finish with MORNING-REPORT.md.

## Target repository (separate from the control system)
- URL: https://github.com/Sajjad83Ja/campus-event (created empty by the human)
- Local path: C:/Users/sajjad/Documents/campus-event

## Lane and risk tags
- Lane: critical (payments + auth/sessions + role-based admin + seat inventory concurrency)
- Risk tags: simulated-payment, auth-sessions, pii (student email/name), authorization (admin role),
  concurrency (no double-booking), accessibility (RTL + WCAG 2.2 AA), data-integrity

## Intake questions and human answers
1. MVP scope -> **Full student flow + admin**: students browse events, open event details,
   pick seats with a temporary hold, pay through a simulated gateway, and see "My tickets".
   A small admin area creates/edits events and views reservations.
2. Stack -> **React (Vite) + Express API + SQLite** (separate SPA frontend and REST API backend).
3. Student identity -> **Email + password sessions**: register/login, secure session cookie,
   each student sees only their own reservations/tickets.
4. Payment and admin -> **Simulated gateway + admin panel**: realistic mock gateway page with
   card-like form and success / failure / cancel outcomes; admin panel (event CRUD +
   reservations list) behind an admin role.

## Defaults assumed where the human gave no constraint (to be confirmed at G1)
- Currency: Iranian Rial (IRT/Toman display) — prices are whole Toman numbers, shown in Persian digits.
- Locale: `fa-IR`, `dir="rtl"`, Persian (Jalali) dates in the UI; ISO-8601 UTC stored in the DB.
- Seat model: numbered seats per event (rows + seat numbers) with per-seat status
  (available / held / sold). A hold expires after a short TTL (default 10 minutes).
- Simulated payment: a mock gateway page; test card numbers drive success/failure/cancel;
  no real money, no real card data stored (never store PAN/CVC — only a masked last-4 for display).
- Admin: one seeded admin account via environment variables / seed script (no public admin signup).
- No real email delivery; confirmation is shown in-app (outbox table is out of MVP unless G1 asks).
- Hosting: local Node run for development; deploy is a separate G6 decision (boxd.sh) — NOT approved yet.

## Scale / users (assumed)
- Single campus, small-to-medium: ~10k registered students, ~50 concurrent users at peak,
  tens of events, seat counts up to a few hundred per event.
