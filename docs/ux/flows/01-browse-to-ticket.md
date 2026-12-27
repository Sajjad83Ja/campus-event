# Flow — Guest/Student: browse → detail → seat pick → hold → (auth) → checkout → gateway → my tickets

Covers US-G1–G4, US-S2–S5; R10–R36, R52, R55, R56. Screens: `index.html`, `event.html`, `hold-checkout.html`, `gateway.html`, `auth.html`, `tickets.html`.

```mermaid
flowchart TD
  A[رویدادها — event list<br/>GET /api/events] -->|search / date filter| A2{results?}
  A2 -->|0| A3[Empty state: «رویدادی پیدا نشد» + clear filters]
  A2 -->|n| B[Event detail<br/>GET /api/events/:id incl. seat statuses]
  B -->|event cancelled / started| Bx[Notice: «این رویداد لغو شده» — seat map read-only]
  B -->|guest selects seat| C[Seat map — read-only for guest<br/>selection allowed, hold requires login]
  C -->|click «نگه‌داشتن صندلی‌ها» as guest| L0[Auth page with return path<br/>/auth?next=/events/:id&seats=...]
  L0 -->|login / register success| H0[Return to event, selection restored]
  C -->|student clicks hold| H[POST /api/holds<br/>1–6 seats]
  H -->|201| H1[Hold active — countdown 10:00<br/>hold-checkout.html]
  H -->|409 SEAT_UNAVAILABLE| Hx[Alert: seat X taken; refresh map; selection cleared]
  H -->|409 EVENT_CANCELLED / EVENT_STARTED| Hx2[Alert + disable booking]
  H -->|429 HOLD_LIMIT| Hx3[Alert: 3 active holds — release one]
  H -->|401 SESSION_EXPIRED| L0
  H1 -->|release «لغو رزرو»| R[DELETE /api/holds/:id → seats available; back to map]
  H1 -->|expires_at reached| E[Countdown 0 → alert «زمان نگه‌داری تمام شد» → refresh map]
  H1 -->|«پرداخت»| K[POST /api/holds/:id/checkout → order pending_payment]
  K -->|409 HOLD_EXPIRED| E
  K -->|201| G[Gateway — gateway.html<br/>amount ۲۴۰٬۰۰۰ تومان · card form dir=ltr]
  G -->|card 4242… success| P[POST payment confirm w/ Idempotency-Key<br/>200 paid → tickets issued]
  G -->|card 4000…0002 declined| F[Result: «پرداخت ناموفق» — hold released, seats free]
  G -->|cancel button| X[Result: «پرداخت لغو شد» — hold released]
  G -->|card 4000…9995 / 120s timeout| T[Result: «پاسخ درگاه نرسید» — order failed gateway_timeout]
  G -->|hold expires while on gateway| E2[Result: «زمان رزرو تمام شد» — no ticket]
  P --> S[Success: «بلیت شما صادر شد» + ticket codes]
  S --> M[بلیت‌های من — tickets.html<br/>GET /api/tickets]
  F -->|try again| B
  X -->|try again| B
  T -->|try again| B
  M -->|refunded ticket| M2[Badge «بازپرداخت‌شده (شبیه‌سازی)» + amount; not valid]
```

## Decision notes
- Guest can open the seat map and select seats; the hold action is what triggers auth. After login/registration the return path restores the event page **and** the selected seats (R9, R56, WCAG 3.3.7: do not re-ask).
- Seat selection is capped at 6 (R15); selecting a 7th shows an inline Persian message, not a silent ignore.
- Checkout does not sell seats; the hold remains the lock. Gateway success is the only path to `sold` (R23, R26).
- Declined/cancelled/timeout release the hold immediately (Q2 default) — the user returns to the event page to start a new hold.
- Countdown announcements at 2:00 and 0:30 (R55); at 0 the map refreshes and shows the alert.
- Seat map refresh: manual «به‌روزرسانی نقشه» button + refresh on tab focus; no WebSocket (out of scope).

## Screen states
See `../screen-states.md` rows: `event list`, `event detail`, `seat map`, `hold / checkout`, `gateway`, `gateway result`, `my tickets`.
