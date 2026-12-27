# Prototype notes — «رویداد کالج» (stage 2)

Throwaway reference prototypes (static HTML/CSS/JS, no build step, no external CDNs, self-hosted fonts). Not production code; `src/` is untouched. Final screenshots: `docs/ux/screens/`.

## How to open
- Double-click any file in `prototypes/` (works from `file://`), or serve the folder: `npx serve prototypes` from the repo root.
- Fonts load from `prototypes/assets/fonts/*.woff2` via `@font-face` in `prototypes/assets/styles.css`. If glyphs look like Tahoma, the `assets/fonts` folder was not copied with the HTML.
- Everything is Persian RTL (`<html lang="fa" dir="rtl">`); card inputs on the gateway are `dir="ltr"`.
- Demo state parameters (for reviewing alternate states):
  - `event.html?preselect=3:4,3:5` — pre-select two seats.
  - `hold-checkout.html?expired=1` — expired-hold state (countdown zero, alert, pay disabled).
  - `gateway.html?state=success|declined|cancelled|timeout|expired` — jump straight to a result state.
  - `auth.html?tab=register&state=errors` — register tab with the empty-form error summary; `auth.html?expired=1` — session-expired notice; `auth.html?fail=1` — generic login error.
  - `index.html?offline=1` — offline banner (all pages honour `?offline=1`).
  - `index.html?q=هوش` — pre-filled search.

## What each prototype demonstrates
| File | Demonstrates | Spec refs |
|---|---|---|
| `index.html` | Discovery: header/nav, page title, featured playbill block (the identity's bold element), filter panel (search text, date-range select, category chips, clear), ruled programme list with date index, Persian prices, free badge, available-seat counts, empty state with clear-filters CTA, footer. | R10, R11, R49–R51, R56, US-G1, US-G2 |
| `event.html` | Event detail: playbill (title, Jalali date, venue, duration, speakers, price, seats left), interactive seat map (6 rows × 10 seats: available / held / sold / selected), legend with text labels, stage bar, roving-tabindex keyboard navigation (arrows RTL-aware, Home/End, Enter/Space), `aria-label` per seat «ردیف ۲، صندلی ۵، در دسترس», `aria-pressed`/`aria-disabled`, 6-seat cap message, live region, sticky selection panel with picked list + remove buttons, running total, «نگه‌داشتن» CTA, about + collapsible schedule. | R12, R13, R15, R52, R55, US-G3, US-S2 |
| `hold-checkout.html` | Active hold: 4-step strip, countdown banner with Persian digits (`۰۹:۵۲`) and `aria-live` thresholds at 2:00 / 0:30, expired state, held seats list, order details (prefilled buyer — no redundant entry), rules, sticky payment summary with total «۲۴۰٬۰۰۰ تومان», «پرداخت» primary CTA, «لغو رزرو» ghost. | R19, R20, R23, R55, US-S3 |
| `gateway.html` | Simulated gateway as a separate surface: topbar, lapis header with amount in Persian digits, LTR card form (number formatting 4-4-4-4, expiry MM/YY, CVV2, cardholder name), validation errors + summary, test-card table (`4242…`, `4000…0002`, `4000…9995`), cancel button; result states success / declined / cancelled / timeout / expired with next-step actions and ticket code. | R24, R26–R31, R50, US-S4 |
| `tickets.html` | «بلیت‌های من»: ticket stubs (title in Lalezar, Jalali date, venue, row/seat, order note, code LTR-isolated, price), paid badge, free event, refunded state (strikethrough, grey stub, «بازپرداخت‌شده (شبیه‌سازی)», not-valid note). | R34, R36, US-S5 |
| `auth.html` | Login/register tabs (roving tabs), email + password with show/hide toggle (`aria-pressed`, Persian aria-label), helper text, error summary `role="alert"` with anchor links, per-field errors with `aria-invalid` + `aria-describedby`, generic login error, session-expired notice, brand aside. | R1–R4, R53, R54, US-S1, US-G4 |
| `admin.html` | Admin panel: tabs events/reservations, events table (status badges, held/sold/available counts, simulated revenue, edit/cancel actions), cancel confirmation `<dialog>` listing consequences, create form (title, description, venue, price, start/end, rows × seats with live «۶۰ صندلی» preview, draft/published radio), reservations table with filters (event, status), read-only. Mobile stacks events as cards. | R38–R43, R46, US-A2–A5 |

## States not rendered as separate prototype files
`docs/ux/screen-states.md` covers all states (loading skeletons, empty, partial, error, success, 401/403/offline/404) with Persian copy. Only the key alternates are wired as demo states above (`?expired=1`, `?state=…`, `?offline=1`, `?tab=register&state=errors`). Loading skeletons, 403 «دسترسی مجاز نیست» and 404 pages exist as CSS/classes (`.skeleton`, `.status-page`) but have no standalone HTML file in this throwaway set — they are specified in `screen-states.md` for stage 5 implementation.

## Not covered / known limits
- No real data, API calls, routing, or state persistence — page-to-page links are static (e.g. every event row goes to `event.html`, which always shows «همایش سالانه هوش مصنوعی»).
- Hold-checkout always shows two seats at ۱۲۰٬۰۰۰ each regardless of the `?seats=` query (the query is passed but not parsed).
- Seat map layout is a fixed 6×10 demo with a deterministic sold/held set; production reads the event's rows × seats from the API.
- No dark theme (R61 Could), no CSV export (R60 Could), no category field beyond the filter chips (R59 Could).
- Gateway timeout is simulated by the test card, not by a real 120 s timer.
- Screen-reader pass was not run in this stage (keyboard + aria attributes verified programmatically only); NVDA/VoiceOver smoke is a stage 6 task per NFR.
- Screenshot tooling: `docs/ux/screens/_capture.mjs` is a throwaway Playwright script; it needs `PW_PATH` (cached playwright module) and `CHROME_PATH` (installed Chromium executable) or edit the two constants at the top.

## File inventory
- `prototypes/index.html`, `event.html`, `hold-checkout.html`, `gateway.html`, `tickets.html`, `auth.html`, `admin.html`
- `prototypes/assets/styles.css`, `prototypes/assets/app.js`
- `prototypes/assets/fonts/Vazirmatn-arabic.woff2`, `Vazirmatn-latin.woff2`, `Lalezar-arabic.woff2`, `Lalezar-latin.woff2`
- `docs/ux/screens/<name>-desktop.png` (1280×900) and `<name>-mobile.png` (375×812) for the 7 prototypes; plus state captures `gateway-success.png`, `gateway-declined.png`, `gateway-timeout.png`, `gateway-cancelled.png`, `auth-errors.png`, `hold-expired.png`.
