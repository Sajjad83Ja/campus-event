# Art direction — «رویداد کالج» (Campus Event)

Stage 2 · UX/UI design · Spec 001 · Single design authority: `frontend-design` skill.
Working Persian name: **رویداد کالج** (short: «رویداد کالج»; wordmark set in Lalezar). Used consistently in the header, footer and page titles. No 3D, no WebGL, no Blender, no cover photography — the identity is typographic and tile-inspired.

## 1. Identity concept — «کاشی و پوستر» (Tile glaze & playbill)

An Iranian campus event is announced on a printed playbill pinned to a noticeboard and on a glazed-tile corridor wall. The design borrows both, abstractly:

- **Paper**: a cool chalky grey-green (`#EEF1EC`) — the noticeboard sheet, not warm cream.
- **Lapis**: the deep cobalt of Persian tile glaze (`#1B3A6B` / `#12294C`) used as a flat *field* for the playbill block, the header rule and primary buttons — never as a gradient or glow.
- **Saffron**: a single warm accent (`#F2B01E`) used sparingly — the date chip on the playbill, the active filter underline, the selected-seat fill. One accent, earned.
- **Ink**: near-black blue (`#161B26`) for text; **turquoise** (`#0E6F63`) for "available / confirmed"; **pomegranate** (`#B3261E`) for errors, sold-out and declined.

**The memorable thing (spend boldness here):** the **playbill block** on the event page — a lapis field with the event title set large in Lalezar, the Jalali date in saffron, and a perforated ticket edge (a row of small notches) separating the title from the meta line. The same perforation motif reappears once more, on "بلیت‌های من" ticket stubs. Nothing else on the site is loud; everything around it is quiet ruled type.

**Structural devices encode information, not decoration:**
- A thin ink rule above the programme list (like a playbill rule), not a card shadow.
- The date column on the discovery list is a *real* date index (day number in Lalezar, month/weekday in Vazirmatn) because dates are the way students browse a programme.
- Seat states carry both a shape/pattern and a text legend, never colour alone.
- No numbered markers (01/02/03) — the content is not a sequence.

## 2. Colour psychology and tokens

Light theme is primary (dark is R61 Could — not in MVP). Every token below is exact and measured.

| Token | Hex | Role | Contrast (measured) |
|---|---|---|---|
| `--paper` | `#EEF1EC` | Page background | — |
| `--surface` | `#FCFDFB` | Cards, forms, header, gateway surface | — |
| `--ink` | `#161B26` | Body text, headings, icons | 15.12:1 on paper · 16.89:1 on surface |
| `--ink-soft` | `#4C5463` | Secondary text, meta lines | 6.69:1 on paper · 7.47:1 on surface |
| `--ink-mute` | `#5F6878` | Placeholders, captions, disabled labels | 4.93:1 on paper · 5.51:1 on surface |
| `--lapis` | `#1B3A6B` | Primary action, links, playbill field | 9.89:1 on paper · paper on lapis 9.89:1 |
| `--lapis-deep` | `#12294C` | Playbill field, footer, pressed primary | paper on it 12.73:1 · saffron on it 7.60:1 |
| `--lapis-soft` | `#DFE6F0` | Selected info blocks, active nav pill, focus-adjacent fill | lapis on it 8.97:1 · ink on it 13.71:1 |
| `--saffron` | `#F2B01E` | Accent: date chip, active underline, selected seat fill | ink on saffron 9.03:1 · saffron on lapis 5.90:1 |
| `--saffron-soft` | `#FBEBC2` | Held-countdown banner, "pending" badges | `--saffron-ink` `#5C4000` on it 8.12:1 |
| `--turquoise` | `#0E6F63` | Success, "available" seat border/fill text, paid badge | white on it 6.05:1 · on paper 5.31:1 |
| `--turquoise-soft` | `#D9EEE9` | Success alert fill, available-seat fill | ink on it 14.24:1 · turquoise on it 5.00:1 |
| `--pomegranate` | `#B3261E` | Error, sold seat, declined, cancel-destructive | white on it 6.54:1 · on paper 5.74:1 |
| `--pomegranate-soft` | `#FBE5E2` | Error alert fill | pomegranate on it 5.42:1 |
| `--held` | `#DDE2DC` | Held-by-other seat fill (unavailable) | ink on it 13.12:1 |
| `--border` | `#C9CFC8` | Hairlines, dividers, input borders (decorative) | not for meaningful UI state |
| `--border-strong` | `#7C877E` | Input borders, seat outlines (needs 3:1) | 3.28:1 on paper · 3.66:1 on surface |

Rules: text is always ≥ 4.5:1; interactive control outlines use `--border-strong` (≥ 3:1); **focus ring** is `--ink` 2 px + 2 px `--saffron` offset ring (visible on paper, surface and lapis); never convey state by colour alone (seat states also differ in shape/pattern and legend text).

## 3. Typography

Pairing: **Lalezar** (display only) + **Vazirmatn** (variable 400–800, body/UI). Both SIL OFL 1.1, self-hosted woff2 (see reference-board.md for licence and loading).

| Step | Font | Weight | Size / line-height | Use |
|---|---|---|---|---|
| `--fs-display` | Lalezar | 400 | clamp(2.25rem, 4vw+1rem, 3.5rem) / 1.25 | Playbill event title only |
| `--fs-h1` | Lalezar | 400 | 2rem / 1.35 | Page title (discovery, tickets, auth) |
| `--fs-h2` | Vazirmatn | 700 | 1.375rem / 1.5 | Section headings, event list row titles |
| `--fs-h3` | Vazirmatn | 700 | 1.0625rem / 1.6 | Card titles, form section labels |
| `--fs-body` | Vazirmatn | 400 | 1rem / 1.8 | Body, descriptions |
| `--fs-sm` | Vazirmatn | 400 | 0.875rem / 1.7 | Meta, helper text |
| `--fs-xs` | Vazirmatn | 500 | 0.75rem / 1.6 | Badges, legends |
| `--fs-price` | Vazirmatn | 800 | 1.125rem / 1.4, `font-variant-numeric: tabular-nums` | Prices in Toman |
| `--fs-date-day` | Lalezar | 400 | 2rem / 1 | Day number in date index |
| `--fs-countdown` | Vazirmatn | 800 | 1.75rem / 1.2, tabular | Hold countdown |

Rules: Lalezar never below 24 px and never for numerals in tables or seat labels; Vazirmatn for every Persian numeral in UI; Latin subset renders the LTR card fields (Vazirmatn Latin, tabular) and the LTR digits; body line length ≤ 68 characters (`max-inline-size: 38rem`); no letter-spacing on Persian; no italic; no all-caps. Numbers: `font-feature-settings: "ss01"` not required; use Persian digits everywhere.

## 4. Composition, grid, whitespace

- **Grid**: 12 columns, container `max-inline-size: 1200px`, `padding-inline: 24px` (16 px mobile), gap 24 px; breakpoints 640 / 960 / 1200.
- **Discovery page (desktop)**: 2-column asymmetric split — inline-start (right in RTL) 4 columns = date index / filters rail; inline-end 8 columns = featured playbill block (lapis, full bleed of the column) followed by the ruled programme list. Rows are one event each: date column (56 px) | title + venue + meta | price + seats-left + chevron. No uniform 3-up card grid.
- **Event page (desktop)**: 7 columns main (playbill block, description, seat map) + 5 columns sticky selection panel (summary, countdown, «نگه‌داشتن صندلی‌ها» / «پرداخت»). The seat map sits inside a surface panel with a stage bar at the inline-start (top) labelled «صحنه».
- **Checkout / gateway**: single centred column `max-inline-size: 520px` on paper; the gateway is a *different surface* (surface card, lapis header strip with the amount in large tabular type) so it reads as a separate step.
- **Mobile (375 px)**: single column; header collapses to wordmark + menu button; programme rows stack date chip above title; seat map scrolls horizontally if needed with the stage bar sticky; sticky bottom action bar for the selection panel.
- **Whitespace**: generous but purposeful — section spacing 48 px desktop / 32 px mobile; between programme rows 0 with 20 px vertical padding and hairline rules (dense, editorial, like a printed programme); card padding 24 px. No hero dead space: the header is 64 px, the page title block 96–120 px, then content.
- **Page frame**: header (wordmark right, nav centre/left: «رویدادها»، «بلیت‌های من»، «ورود» or user chip), a 2 px lapis rule under the header (the tile border), footer on `--lapis-deep` with three short columns and the campus line «رویداد کالج — ویژه دانشجویان دانشگاه». Skip link first in DOM.

## 5. Motion principles

- Purposeful only: **confirming** an action. Seat select: 120 ms scale(1→0.94→1) + fill change; hold created: selection panel slides/fades in 180 ms; countdown tick: no motion, just digits; dialog: 160 ms fade+8 px; error alert: no shake (accessibility), just appear.
- One orchestrated moment: on event detail load the playbill block's date chip settles in (200 ms) — nothing else animates on load.
- Easing `cubic-bezier(.2,.7,.2,1)`; durations 120–220 ms; no looping animations, no parallax, no autoplay, no fade-up on every section.
- `@media (prefers-reduced-motion: reduce)` → all transitions/animations set to 0.01 ms; state changes still occur instantly.
- Live countdown uses `aria-live="polite"` announcements only at 2 minutes and 30 seconds (R55), not every second.

## 6. Iconography

- Inline SVG only, 24×24 viewBox, stroke `currentColor`, 1.75 px, round caps/joins, no fills except state dots. No emoji anywhere.
- Set: search (magnifier), calendar, pin (venue), seat (chair glyph), clock, chevron (direction-aware: in RTL points to inline-start for "forward"; mirrored with `transform: scaleX(-1)`), check, alert-triangle, info, lock, eye/eye-off (password), user, ticket, menu, close, credit-card, refresh.
- Seat states: available = outlined rounded square (border-strong, turquoise hover); held = filled `--held` with a diagonal hatch pattern + small dot; sold = filled ink with an × mark; selected = filled saffron with ink check mark. Each has a legend label («در دسترس»، «رزرو موقت»، «فروخته‌شده»، «انتخاب شما»).
- Decorative SVGs get `aria-hidden="true"`; icon-only buttons get `aria-label` in Persian.

## 7. Tone of voice (Persian microcopy)

- Register: friendly-formal, second person plural implied (no «تو»), short sentences, plain verbs, active voice. Campus vocabulary students actually use: «صندلی»، «رزرو»، «بلیت»، «پرداخت»، «تالار اجتماعات»، «آمفی‌تئاتر»، «کارگاه»، «همایش».
- Buttons name the outcome: «نگه‌داشتن صندلی‌ها»، «پرداخت ۲۴۰٬۰۰۰ تومان»، «ثبت‌نام»، «ورود به حساب»، «لغو رزرو»، «ثبت رویداد». The same verb appears in the confirmation («صندلی‌ها برای شما نگه داشته شد»).
- Errors say what happened and what to do, no apology, no vagueness: «رمز عبور یا ایمیل درست نیست. دوباره تلاش کنید.» · «این صندلی همین حالا توسط دانشجوی دیگری رزرو شد. صندلی دیگری انتخاب کنید.» · «زمان نگه‌داری تمام شد. صندلی‌ها آزاد شدند؛ می‌توانید دوباره انتخاب کنید.»
- Empty states are an invitation: «فعلاً رویدادی ثبت نشده است. به‌زودی همایش‌ها و کارگاه‌های ترم جدید اینجا می‌آید.»
- Numbers: Persian digits everywhere (۰–۹), Toman as «۱۲۰٬۰۰۰ تومان» with the Arabic thousands separator U+066C, dates as «شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰» (em dash between date and time), durations as «۱۰:۰۰ دقیقه» or «۲ دقیقه و ۳۰ ثانیه».
- No exclamation marks in errors; no marketing superlatives; no transliterated English in UI.
