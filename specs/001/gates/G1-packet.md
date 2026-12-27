# Gate packet — G1 Requirements approved

- Date: 2026-12-27 (UTC) · Lane: critical · Spec: `specs/001/spec.md`
- Prepared by: orchestrator (from requirements-analyst output)

## Decision needed (one question)
Approve `specs/001/spec.md` (52 Must + 6 Should + 3 Could requirements, 36 Gherkin scenarios) and the six proposed defaults in its Open Questions table, so Stage 2 (UX/UI) and Stage 3 (architecture) can start?

## What changed (files)
- `specs/001/intake.md` — human answers recorded (scope, stack, auth, payment/admin).
- `specs/001/spec.md` — 548 lines: roles/access matrix, seat/hold/order state machines + invariants I1–I5, 18 user stories (Guest/Student/Admin), 61 numbered EARS requirements (R1–R61) with MoSCoW, 36 Gherkin scenarios (every Must tagged, incl. failure paths), measurable NFR table, MVP cut line, open questions.
- `specs/001/research-notes.md` — 139 lines; 6 primary sources cited (MDN Intl, W3C WCAG 2.2 quickref, SQLite ON CONFLICT, jalaali-js GitHub, W3C i18n `dir`, Stripe idempotency); 1 source BLOCKED (npmjs 403); 6 items explicitly UNVERIFIED.

## Evidence (tests/screenshots/reports)
- No code or tests exist yet (requirements stage). Evidence = the spec file and the automated checks run on it:
  - Every R1–R61 carries a MoSCoW tag; all 52 Must ids appear in at least one `@R<n>` Gherkin tag (checked by grep in the analyst run).
  - State machines cover seat, hold and order with triggers and actors; invariants I1–I5 state DB-level uniqueness for "one active claim per seat" and "sold only in the same transaction as paid".
  - Key money/permission/error criteria for line-by-line review: **R16–R17** (atomic no-double-booking, no partial holds), **R19** (hold expiry), **R23** (server-side total = price × seats, snapshotted), **R25** (idempotency key), **R26–R31** (success / declined / cancel / timeout / expired / amount mismatch), **R32, R35, R42, R46** (401/403/IDOR matrix), **R37** (admin seeded only, no API promotion), **R40** (event cancel → simulated refund), **R47–R48** (secrets, headers), **R49–R55** (Persian/RTL/Jalali/accessibility).

## Risks / open questions
Proposed defaults for the six open questions (approve or change at G1):
1. **Q1** Max 6 seats per hold/order, max 3 active holds per student (env-configurable).
2. **Q2** Declined/cancelled/timed-out payment releases the hold immediately; student starts a new hold.
3. **Q3** Admin cancels event with paid tickets → orders `refunded` (simulated record, `refund_amount`, `refunded_at`), tickets show "refunded (simulated)"; no money moves; sold seats stay sold.
4. **Q4** Holds/payments allowed until `start_at`; no earlier cutoff.
5. **Q5** Gateway timeout window 120 s (`PAYMENT_TIMEOUT_SECONDS`), env-configurable.
6. **Q6** Seeded admin via `ADMIN_EMAIL`/`ADMIN_PASSWORD` in local `.env`; idempotent seed; refuses weak/missing; never prints password.

Risks to note:
- WebSearch was unavailable in this environment (0 results); research relied on direct fetches. Items marked UNVERIFIED (SQLite partial unique index syntax, WAL behaviour under concurrency, vendor seat-hold pattern) must be confirmed in Stage 3 design and Stage 6 concurrency test.
- Out of MVP (explicit cut line): real payment, real email/SMS, password reset by email, student refunds, seat-map designer, WebSocket real-time updates, event images, 3D/WebGL, deploy decision (G6).
- No deploy approval is implied by G1; deployment remains a separate G6 + explicit human decision.

## Recommendation
Approve G1 with the six defaults as proposed. They are the simplest options that keep money, seat ownership and error paths testable.

## Human decision: approve / request changes / reject — name, date
APPROVED — Sajjad (via AskUserQuestion), 2026-12-27. Six defaults approved as proposed (Q1–Q6).
