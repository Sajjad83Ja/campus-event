# Design tokens — «رویداد کالج»

Stage 2 · Spec 001. Machine-readable twin: `docs/ux/tokens.json`. CSS implementation: `prototypes/assets/styles.css` (`:root` block). All values verified against the prototypes in `docs/ux/screens/`.

## 1. Colour (light theme, primary)

```css
:root {
  /* surfaces */
  --paper: #EEF1EC;
  --surface: #FCFDFB;
  --surface-sunk: #E4E8E3;

  /* ink */
  --ink: #161B26;
  --ink-soft: #4C5463;
  --ink-mute: #5F6878;
  --ink-on-dark: #F5F7F4;

  /* brand */
  --lapis: #1B3A6B;
  --lapis-deep: #12294C;
  --lapis-soft: #DFE6F0;
  --saffron: #F2B01E;
  --saffron-soft: #FBEBC2;
  --saffron-ink: #5C4000;

  /* semantic */
  --turquoise: #0E6F63;
  --turquoise-soft: #D9EEE9;
  --pomegranate: #B3261E;
  --pomegranate-soft: #FBE5E2;
  --held: #DDE2DC;

  /* lines */
  --border: #C9CFC8;
  --border-strong: #7C877E;
  --focus: #161B26;
  --focus-halo: #F2B01E;
}
```

Measured contrast (WCAG 2.x relative luminance):
| Pair | Ratio | Use |
|---|---|---|
| ink / paper | 15.12 | body |
| ink-soft / paper | 6.69 | meta |
| ink-mute / paper | 4.93 | captions, placeholders |
| ink-mute / surface | 5.51 | captions on cards |
| lapis / paper | 9.89 | links, primary button text on lapis |
| paper / lapis-deep | 12.73 | footer text |
| saffron / lapis-deep | 7.60 | date chip on playbill |
| ink / saffron | 9.03 | selected seat glyph |
| saffron-ink / saffron-soft | 8.12 | countdown banner |
| white / pomegranate | 6.54 | error alert |
| white / turquoise | 6.05 | success button |
| turquoise / paper | 5.31 | "available" text |
| ink / turquoise-soft | 14.24 | success alert text |
| ink / held | 13.12 | held seat glyph |
| border-strong / paper | 3.28 | control outlines (≥ 3:1) |

Do not use `--border` for meaningful control outlines (1.56:1) — decorative dividers only.

## 2. Typography

```css
:root {
  --font-display: "Lalezar", "Vazirmatn", "Tahoma", sans-serif;
  --font-body: "Vazirmatn", "Tahoma", "Segoe UI", sans-serif;

  --fs-display: clamp(2.25rem, 1.2rem + 3.2vw, 3.5rem);
  --fs-h1: 2rem;
  --fs-h2: 1.375rem;
  --fs-h3: 1.0625rem;
  --fs-body: 1rem;
  --fs-sm: 0.875rem;
  --fs-xs: 0.75rem;
  --fs-price: 1.125rem;
  --fs-date-day: 2rem;
  --fs-countdown: 1.75rem;

  --lh-tight: 1.25;
  --lh-heading: 1.45;
  --lh-body: 1.8;
  --fw-regular: 400;
  --fw-medium: 500;
  --fw-bold: 700;
  --fw-heavy: 800;
}
```

Scale: 12 / 14 / 16 / 17 / 22 / 32 / clamp(36→56). Persian digits use `font-variant-numeric: tabular-nums` for prices, countdown, seat labels.

## 3. Spacing, radii, shadows, z-index

```css
:root {
  --space-1: 4px;  --space-2: 8px;  --space-3: 12px; --space-4: 16px;
  --space-5: 20px; --space-6: 24px; --space-8: 32px; --space-10: 40px;
  --space-12: 48px; --space-16: 64px;

  --radius-xs: 2px;   /* badges, date chips */
  --radius-sm: 6px;   /* inputs, buttons, seats */
  --radius-md: 10px;  /* panels */
  --radius-lg: 16px;  /* dialogs, ticket stub */
  --radius-pill: 999px;

  --shadow-1: 0 1px 0 rgba(22, 27, 38, .06);
  --shadow-2: 0 6px 20px -8px rgba(18, 41, 76, .22);
  --shadow-3: 0 18px 44px -16px rgba(18, 41, 76, .32);

  --z-base: 0; --z-sticky: 100; --z-header: 200; --z-dropdown: 300;
  --z-overlay: 400; --z-dialog: 500; --z-toast: 600; --z-skip: 700;

  --focus-ring: 0 0 0 2px var(--surface), 0 0 0 4px var(--focus), 0 0 0 6px var(--focus-halo);
  --focus-ring-on-dark: 0 0 0 2px var(--lapis-deep), 0 0 0 4px var(--saffron), 0 0 0 6px var(--ink-on-dark);

  --tap-min: 44px;      /* primary targets */
  --tap-seat: 40px;     /* seat buttons; 32px at ≤ 480px, never below 24px */
  --container: 1200px;
  --header-h: 64px;
  --dur-fast: 120ms; --dur-base: 180ms; --dur-slow: 240ms;
  --ease: cubic-bezier(.2, .7, .2, 1);
}
```

Focus ring: 2 px ink ring with 2 px saffron halo (and a 2 px surface gap so it reads on lapis). Applied via `:focus-visible`; never removed. On `--lapis-deep` surfaces use `--focus-ring-on-dark`.

## 4. RTL logical-property conventions

- `<html lang="fa" dir="rtl">` on every page. No physical `left`/`right` in layout CSS.
- Use `margin-inline-start/end`, `padding-inline-*`, `padding-block-*`, `inset-inline-start/end`, `border-inline-start`, `text-align: start`, `float: inline-start`, grid with logical flow (columns run right→left automatically in RTL).
- Directional icons: chevrons/arrows that mean "next/forward" point to inline-start in RTL; implement one SVG and mirror with `.icon--flip { transform: scaleX(-1); }` only where the glyph is direction-specific (chevron, arrow). Do not mirror clocks, pins, search.
- `dir="ltr"` **only** on: card number, expiry, CVV, and any Latin-digit code display (ticket code shown LTR with `unicode-bidi: isolate`). Everything else inherits RTL.
- Mixed Persian + Latin/number strings: wrap the Latin/code token in `<bdi>` or `<span dir="ltr" class="ltr-token">`.
- Tables: `text-align: start`; numeric columns `font-variant-numeric: tabular-nums` and `text-align: end` (left edge in RTL).
- Scrollbars / overflow: horizontal seat-map scroll uses `overscroll-behavior-inline: contain`; sticky panels use `inset-inline-end: 0`.
- Skip link is first focusable element, visually hidden until `:focus`, positioned `inset-block-start` / `inset-inline-start`.
- No `letter-spacing` on Persian text (breaks joining); use `word-spacing` only if needed.
- Line height ≥ 1.7 for Persian body (ascenders/descenders and diacritics).

## 5. Persian digits, Toman, Jalali formatting rules

- **Digits**: all UI numerals use Persian digits U+06F0–U+06F9 (`۰۱۲۳۴۵۶۷۸۹`). Helper `toFaDigits(str)` maps 0-9→۰-۹. Inputs that accept numbers accept both Latin and Persian digits and normalize to Persian on blur (`normalizeDigits`).
- **Prices**: integer Toman, grouped by U+066C (Arabic thousands separator «٬»), e.g. `۱۲۰٬۰۰۰ تومان`; free events show «رایگان». Never show Rial. Use `Intl.NumberFormat('fa-IR', { style:'decimal', maximumFractionDigits:0 })` in production (verified to emit `٬`), and the literal helper in prototypes.
- **Dates**: Jalali calendar, `Asia/Tehran`, via `Intl.DateTimeFormat('fa-IR-u-ca-persian', { weekday:'long', day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23', timeZone:'Asia/Tehran' })`; verify `resolvedOptions().calendar === 'persian'`, fallback `jalaali-js`. Display pattern: `شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰` (em dash U+2014 between date and time; weekday first, then day, month, year). Short date in lists: `۱۲ دی` / `شنبه ۱۲ دی`. Storage/API always ISO-8601 UTC.
- **Countdown**: `mm:ss` in Persian digits with tabular nums, e.g. `۰۹:۴۲`; accessible label «زمان باقی‌مانده: ۹ دقیقه و ۴۲ ثانیه». Announce via `aria-live="polite"` only at 2:00 and 0:30 (R55).
- **Seat labels**: «ردیف ۲، صندلی ۵» (Persian digits); visible label on the seat is just the seat number `۵`.
- **Percent / counts**: Persian digits with the noun first: «۲۴ صندلی آزاد»، «۶ صندلی از ۱۸۰».
- **Test-card hints on the gateway** (Latin digits, LTR): `4242 4242 4242 4242` etc. — the only Latin-digit strings in the UI besides the ticket code.
- **Phone/none** not in scope.

## 6. Component-level token notes

- Buttons: primary `--lapis` bg + `--ink-on-dark` text, radius `--radius-sm`, min-height 44 px; secondary `--surface` bg + `--border-strong` 1px + `--ink`; ghost transparent + `--lapis` text; destructive `--pomegranate`. Pressed: `--lapis-deep`. Disabled: `--surface-sunk` + `--ink-mute` (no opacity tricks).
- Inputs: `--surface` bg, 1px `--border-strong`, radius `--radius-sm`, height 44 px, label above, error text `--pomegranate` with icon, `aria-invalid` border 2 px pomegranate.
- Seat buttons: 40 px (32 px mobile, min 24), radius `--radius-sm`, `aria-pressed`, state classes `.seat--available/.seat--held/.seat--sold/.seat--selected`.
- Badges: `--radius-xs`, 12 px, padding 2px 8px; paid `--turquoise-soft`/`--turquoise`; pending `--saffron-soft`/`--saffron-ink`; refunded `--lapis-soft`/`--lapis`; cancelled/failed `--pomegranate-soft`/`--pomegranate`.
- Dialogs: `--surface`, radius `--radius-lg`, `--shadow-3`, backdrop `rgba(18,41,76,.55)`, `role="dialog" aria-modal="true"`.
