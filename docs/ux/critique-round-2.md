# Critique — round 2 (after round-1 fixes)

Reviewed: re-captured all 14 required screenshots + 6 state variants after the round-1 fix list (F1–F8), then viewed every PNG again.

## What round 1 fixed — verified in round-2 screenshots
| Round-1 defect | Result after fix |
|---|---|
| Empty alert / error / summary boxes from `[hidden]` being overridden (index, hold-checkout, gateway, auth, admin) | Gone everywhere. `[hidden]{display:none !important}` works; `gateway-desktop`, `auth-desktop`, `hold-checkout-desktop`, `admin-desktop` show no phantom boxes; field error icons only appear on invalid fields (`auth-errors`). |
| Both eye icons visible on the password toggle | Fixed — only one eye icon shows; `aria-pressed` toggles it. |
| Expired-session notice and generic login error showing on default auth load | Fixed — `auth-desktop` is clean; the notice only appears with `?expired=1`. |
| `hold-checkout` showing the expired alert strip in the normal state | Fixed; `hold-expired.png` (`?expired=1`) shows the intended expired state: countdown `۰۰:۰۰`, banner turns pomegranate, alert appears, «پرداخت» becomes disabled «زمان نگه‌داری تمام شد», «لغو رزرو» hides and «انتخاب دوباره صندلی» appears. |
| Auth aside/card radii mirrored wrong | Fixed with logical corner properties; the dark aside keeps the rounded outer corners on the right (inline-start), the white card on the left (inline-end). |
| Event page: seat map below the fold | Fixed — seat map now starts within the first 900 px (`event-desktop.png` shows playbill + seat map + selection panel); «درباره رویداد» follows with the schedule in a `<details>`. |
| Mobile index: filter panel ate the whole first screen | Fixed — the filter panel is a `<details>` collapsed on ≤ 860 px; the playbill is visible on first screen (`index-mobile.png`). Desktop keeps it open with the heading «جستجو و فیلتر». |
| Mobile header lost nav links | Fixed — nav is a second compact row under the brand row on ≤ 860 px, visible on every page. |
| Admin mobile table collapsed to one-word-per-line | Fixed — events table becomes stacked cards with `data-label` rows (`admin-mobile.png`); reservations table remains horizontally scrollable. |
| Mobile steps strip dangling connectors | Fixed — connectors hidden below 860 px, items wrap cleanly (`hold-checkout-mobile.png`). |
| Result heading focus ring on programmatic focus | Fixed — no visible ring on the non-interactive heading; focus still moves for screen readers. |
| Price `dd` wrapping | Fixed — `white-space: nowrap` on result detail values. |
| Admin action buttons wrapping | Fixed — `.row-actions .btn { white-space: nowrap }`; actions sit on one line (`admin-desktop.png`). |

## Round-2 review — new / remaining issues
1. **Regression caught:** removing the desktop `<h2>` from the filter panel (replaced by `<summary>`) left the desktop panel without a visible heading for one capture pass. Fixed in round 2: the `<summary>` itself is the heading on both breakpoints and shows a chevron that rotates when open (`index-desktop.png` now reads «جستجو و فیلتر» with the chevron). **No further change needed.**
2. **Countdown digits look airy at 36 px weight 800** (`۰۹:۵۲` in `hold-checkout-desktop.png`). Measured: total width 87 px, tabular-nums is not widening it — this is Vazirmatn's wide Persian digits at heavy weight. Acceptable; a slightly tighter `letter-spacing` is not possible without breaking joining (we set `letter-spacing: 0`). Leave as-is; note for production: consider weight 700 for the countdown.
3. **Admin mobile caption** «فهرست رویدادها» wrapped into two lines because the caption inherited the table's min-width. Fixed in round 2 (caption padding reset, `admin-mobile.png` now shows a single line).
4. **Auth aside decorative circle** sat behind the last bullet and reduced its contrast slightly. Fixed in round 2: moved further out of the panel and lowered alpha to .16 (`auth-desktop.png` — the bullet text is now over solid lapis). The circle is still visible at the bottom-left corner as intended.
5. **Gateway success result**: the code token `CE-7K2M-9QX4` is LTR-isolated and reads correctly inside the RTL detail list. The «دیدن بلیت‌های من» primary action is first in reading order (right). Good.
6. **Tickets desktop**: refunded ticket shows strikethrough title, grey stub, badge «بازپرداخت‌شده (شبیه‌سازی)» and the note «این بلیت دیگر معتبر نیست». The ticket notch circles on the stub edge are subtle but present; acceptable as a prototype detail.
7. **Gateway mobile**: the test-cards `<details>` is below the fold (intentional — it is a dev aid); the amount «۲۴۰٬۰۰۰ تومان» is legible at 1.75rem; form fields are LTR with RTL labels. Good.
8. **`index-mobile`**: the playbill's «دیدن جزئیات و انتخاب صندلی» button wraps below the price/seat line — fine. The playbill meta uses two columns at 375 px; «گروه‌های موسیقی دانشجویی» wraps to two lines — acceptable.
9. **`event-mobile`**: seat map starts at ~740 px (visible edge at bottom of first screen); legend shows two items per line — readable. Seat targets are 32 px at ≤ 560 px (≥ 24 px WCAG 2.5.8 minimum, with 4–6 px gaps).
10. **`auth-errors.png`**: error summary has the focus ring (it receives focus on failed submit, `tabindex="-1"`) — intentional and helpful; field errors show icon + text, aria-invalid border is 2 px pomegranate. Good.
11. **`hold-checkout` desktop**: «لغو رزرو و آزاد کردن صندلی‌ها» is a ghost button under the primary CTA — clear secondary. The countdown banner spans the full container width; the digits sit at the far inline-end (left) — readable, and the label/subcopy are at the inline-start (right). Good.
12. **`admin-desktop`**: the form section «ثبت رویداد جدید» begins below the table (partially visible at 900 px); the form is long by nature. Acceptable for a prototype; production can put create on a separate route.

## Verdict
All blocking issues from round 1 are resolved and the round-2 regressions are fixed. Remaining items are polish notes for stage 5 (countdown weight 700, admin create on its own route, ticket notch detail). No further prototype changes made after the final capture; the screenshots in `docs/ux/screens/` reflect the fixed state.

## Functional verification (beyond screenshots)
Scripted Playwright check on the final files, zero page errors:
- Seat map: focus on row 1 seat 1 → `ArrowDown` → focus moves to «ردیف ۲، صندلی ۱، در دسترس»; `Enter` → `aria-pressed="true"`, label «…، انتخاب‌شده»; selection panel shows «۱ صندلی / ۱۲۰٬۰۰۰ تومان» and «نگه‌داشتن ۱ صندلی» becomes enabled; sold seat has `aria-disabled="true"` and label «…، فروخته‌شده».
- 7th seat attempt shows the 6-seat limit message and selection stays at 6.
- «نگه‌داشتن» navigates to `hold-checkout.html?seats=…` with the selected seat keys.
- Gateway: `4242 4242 4242 4242` → «پرداخت موفق بود» with ticket code; `4000 0000 0000 0002` → «پرداخت ناموفق بود»; `4000 0000 0000 9995` → «پاسخ درگاه نرسید»; «لغو پرداخت» → «پرداخت لغو شد».
- Discovery: search `zzz` → empty state shown, count «۰ رویداد».
