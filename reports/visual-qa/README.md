# Visual QA — Campus Event (Stage 6 verify)

Captured 2026-12-28 (re-captured 15:42:14Z–15:42:49Z on the final fix-round tree: build `index-C_SSPj1Z.js` / `index-7zm5p0nQ.css` with the inlined `#event-preload`, Persian SeatMap kbd hints, `/favicon.svg` and the smaller Arabic font subsets) by the test-engineer against the **production build** (`src/web/dist` served by the Express API with `NODE_ENV=production`), a freshly seeded temp SQLite database, and a temp port. Screenshots are full-page or viewport-only as noted, at:

- **desktop**: viewport 1440×900, deviceScaleFactor 1, not mobile
- **mobile**: viewport 360×800, `isMobile: true`, `hasTouch: true`, deviceScaleFactor 1

Nothing in `src/` was changed by the capture; the only `tests/` change in this round is the `tests/e2e/offline-resilience.spec.ts` seat-map adaptation (not used by this capture). The capture uses the Playwright **library** directly (`reports/visual-qa/capture.mjs`), not the Playwright test runner, and does not touch `reports/e2e/`.

Provenance: admin and student accounts were generated at runtime (random credentials, never printed or written to any report); `IP_MAX_AUTH_PER_WINDOW=100000` and `HOLD_LIMIT=100` were set for the temp server so the scripted flow could not trip rate/hold limits; the temp DB and its WAL/SHM files were removed at the end of the run.

## Index (24 PNGs + diagnostics)

| # | Page | Desktop | Mobile | Shot | What was checked by eye |
| --- | --- | --- | --- | --- | --- |
| 01 | Events list (guest) | `desktop/01-events-list.png` | `mobile/01-events-list.png` | full page | Hero non-blank/framed, filter card, programme rows, footer; RTL order |
| 02 | Event detail + seat map (guest) | `desktop/02-event-detail-seat-map.png` | `mobile/02-event-detail-seat-map.png` | full page | Hero, seat grid (8 cols, seat 1 rightmost, sold seats marked), legend, "your seats" panel |
| 03 | Login | `desktop/03-login.png` | `mobile/03-login.png` | viewport | Split layout desktop / stacked mobile, tabs, inputs, show-password toggle, links |
| 04 | Register | `desktop/04-register.png` | `mobile/04-register.png` | viewport | Field labels, hints, required marks, submit button |
| 05 | Checkout (held seats) | `desktop/05-checkout.png` | `mobile/05-checkout.png` | full page | Stepper, countdown card, held-seats card, order details, pay button |
| 06 | Simulated gateway | `desktop/06-gateway.png` | `mobile/06-gateway.png` | full page | Amount header, LTR card inputs, hints, pay/cancel buttons, footer note |
| 07 | Payment result — success | `desktop/07-payment-result-success.png` | `mobile/07-payment-result-success.png` | viewport | Success icon/heading, summary rows, issued ticket codes, actions |
| 08 | My tickets | `desktop/08-my-tickets.png` | `mobile/08-my-tickets.png` | full page | Ticket cards, paid badge, code stub, seat/date/venue lines |
| 09 | Admin — events | `desktop/09-admin-events.png` | `mobile/09-admin-events.png` | full page | Desktop table (fits at 1440) / mobile stacked cards, tabs, filter, actions |
| 10 | Admin — reservations | `desktop/10-admin-reservations.png` | `mobile/10-admin-reservations.png` | full page | Desktop table (fits at 1440) / mobile stacked cards, filters, PII lines |
| 11 | 403 forbidden | `desktop/11-forbidden-403.png` | `mobile/11-forbidden-403.png` | viewport | Framed panel, Persian heading, back button |
| 12 | 404 not found | `desktop/12-not-found-404.png` | `mobile/12-not-found-404.png` | viewport | Framed panel, Persian heading, back button |

Automated per-page diagnostics are in `reports/visual-qa/diagnostics.json` (generated 2026-12-28T15:42:44.436Z): document `scrollWidth` vs viewport width, elements extending outside the viewport, Latin words and Latin digits in visible text, console errors, `<html lang/dir>`, `h1`.

## Result summary

| Check | Desktop (12 pages) | Mobile (12 pages) |
| --- | --- | --- |
| Horizontal overflow (`scrollWidth > viewport`) | 0 | 0 |
| Latin words in visible text | 0 | 0 |
| Latin digits in visible text | 1 page: gateway (`12/34`) | 1 page: gateway (`12/34`) |
| `<html lang="fa" dir="rtl">` + Persian `h1` | 12/12 | 12/12 |
| Console errors | 1 per page: `401 (Unauthorized)` | 1 per page: `401 (Unauthorized)` |
| Off-viewport elements flagged | 0 | 3 on admin events + 3 on admin reservations — visually-hidden `thead` cells, see below |

All 24 screenshots were inspected by eye in the first capture; in this re-capture the changed page (`02` desktop + mobile) and two spot-check pages (`01` desktop, `09` mobile) were inspected by eye and the other 22 have clean automated diagnostics and unchanged layout structure. Findings:

1. **No visual defect found in the captured pages.** No clipping, no overlap, no horizontal scrollbar, no broken RTL, no untranslated Persian text, no missing images/blank hero. Event detail (`02`) now shows the SeatMap keyboard hint as Persian key names «اینتر» and «فاصله» in `<kbd>` boxes with no Latin text (mobile wraps to two lines, no overlap); the smaller Arabic font subsets render correctly.
2. **Console 401 on every page is expected.** It is the SPA's guest session probe `GET /api/auth/me` returning 401 for guests (by design — `src/web/src/api/queries.ts:200`, `src/web/src/components/RequireAuth.tsx`). Not a defect.
3. **Mobile admin "off-viewport elements" are a diagnostics false positive.** On `mobile/09-admin-events.png` and `mobile/10-admin-reservations.png` the flagged `<tr>`/`<th>` elements are the `thead` cells, which the ≤760 px CSS keeps in the accessibility tree but visually hides (`.admin-table--stack thead { position:absolute; inline-size:1px; block-size:1px; overflow:hidden; clip-path: inset(50%) }`, `src/web/src/features/admin/admin.css:680-687`). The screenshots confirm the tables render as clean stacked cards with no clipped content.
4. **Gateway expiry hint uses Latin digits «12/34»** (both viewports, `06-gateway.png`). Documented pre-existing triage in `tests/e2e/persian-rtl.spec.ts` / `tests/e2e/support/persian.ts`: the example mirrors the value the LTR expiry input expects (`MM/YY`); it does not fail the suite. Recorded as a pre-existing note in `reports/test-matrix.md`, not a new defect.
5. **RTL select chevrons** in the filter dropdowns (`01`, `09`, `10` — desktop and mobile) render as a left-pointing chevron on the left side of the control. Known B6 cosmetic carry-forward (chevron built from `border-inline-end`/`border-block-end` rotated 45°); legible and consistent, not a functional or contrast issue. Pre-existing note.
6. **Long ticket codes** wrap onto two lines inside the dark ticket stub on the desktop My-tickets card (`08-my-tickets.png`, e.g. `R6K64QK302DDGEHZBL35` / `07KW`). Not clipped; readable. Cosmetic observation only.
7. **Admin desktop tables** fit the 1440 px viewport without horizontal scrolling (events `min-inline-size: 1000px`, reservations `1080px`); the reservations student-email column wraps over 2–3 lines — readable, no clipping.
8. **Seat map** (`02`, both viewports): rows labelled on the right, seats numbered right-to-left with seat ۱ rightmost; sold seats dark with ×; legend wraps to two lines on mobile without overlap.
9. **Not covered by this visual pass** (pre-existing carry-forwards, not visible in static screenshots): `.tabs` (`overflow-x: auto`) can clip the focus halo of a keyboard-focused tab (focus outline still visible on three sides; B6 non-blocking note); screen-reader output; Firefox/WebKit rendering (smoke projects not run); hover/active/focus states except where the scripted flow left them.

## Re-running

```
node reports/visual-qa/capture.mjs
```

Requires a prior web build (`src/web/dist`) and installed Playwright Chromium. The script starts its own temp server on a free port, seeds a temp DB, regenerates `desktop/` and `mobile/` from scratch, and rewrites `diagnostics.json`. It does not run the Playwright test runner and does not modify `reports/e2e/`.
