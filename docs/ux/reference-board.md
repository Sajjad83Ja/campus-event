# Reference board — Campus Event («رویداد کالج»)

Stage 2 · UX/UI design · Spec 001 · Checked 2026-12-27.
Purpose: ground the visual identity in real Persian ticketing/culture sites and ticketing patterns, and state explicitly what we reject.

## Reference sites (what we take, what we don't)

| # | Reference | What we take | What we don't take |
|---|---|---|---|
| 1 | **ایوند — evand.com** (Persian event listing/ticketing; title «خرید بلیت و ثبت‌نام آنلاین رویداد», uses IranSans family; aria-labels for search/category/day navigation) | Event discovery as a *programme*: date-led browsing, search field with a clear Persian label («جستجوی رویداد»), separate «رویدادهای پیشِ رو» / «محبوب‌ترین» groupings, category filter as text tabs, available-seat awareness before opening an event. | Dense multi-rail home page; carousel of "special" events; card-only grid where every card looks identical; marketing banners. |
| 2 | **تیوال — tiwall.com** (Persian arts & culture ticketing; «تئاتر، فیلم، کنسرت، گالری»; page renders with Tahoma fallback) | **Playbill/poster energy**: events presented like a theatre programme — title carries the weight, date and venue are a ruled meta line, category words are plain Persian nouns (کنسرت، تئاتر، کارگاه). Confirms that Persian cultural sites can be typographic rather than photo-driven. | Tahoma-era plainness and grey box UI; cluttered navigation mega-menu; promo tiles. |
| 3 | **سینماتیکت — cinematicket.org** (cinema ticketing; self-hosts the Dana Persian font) | **Seat-picker conventions for Iranian users**: a stage/screen bar at the top, numbered seats in a row grid, four unambiguous seat states (free / selected / held / sold), a legend always next to the map, a price + CTA bar that follows the selection. Also: a Persian site committing to one bespoke Persian webfont (Dana) — we commit to Lalezar + Vazirmatn instead. | Dense dark cinema chrome, red-heavy palette, small seat targets, phone-first layout that breaks on desktop. |
| 4 | **دانشگاه صنعتی شریف — sharif.edu** (campus site, `lang="fa-IR"`) | **Campus identity cues**: the institution as the trust anchor («دانشگاه» in the footer, venue names like «تالار اجتماعات دانشگاه», «آمفی‌تئاتر دانشکده فنی»), formal-but-warm Persian register, announcements as ruled lists rather than cards. | Bureaucratic portal look: boxed sidebars, dated icon sets, long unbroken text columns. |
| 5 | **Eventbrite — eventbrite.com** (international ticketing) | Event detail information architecture: title → date/venue block → description → ticket/seat section → checkout; a persistent order summary that stays visible while choosing seats; clear "what happens next" copy after payment. | Generic rounded-card kit: identical cards, same radius/shadow everywhere, purple-blue gradients, hero illustration. |
| 6 | **DICE — dice.fm** (international music ticketing) | A **single decisive typographic moment** on event detail (one oversized title, little else), restraint in colour, and a checkout that feels like a printed ticket stub. | Dark full-bleed photography (out of scope: text-only events, no cover images in MVP), app-first navigation. |
| 7 | **Stripe Checkout / hosted payment page pattern** (industry pattern for "you are now on the payment step") | Visually separating the gateway from the site: a distinct, calmer surface, amount repeated in large type, LTR card fields, one primary pay action, a clearly secondary cancel, and explicit result screens (success / declined / cancelled / timeout) each with the exact next step. | Stripe's own brand colours/layout; real card-brand logos (we simulate). |

## Persian webfont pairing decision

**Display: Lalezar** (single weight 400) · **Body/UI: Vazirmatn** (variable 400–800).
Both are available on Google Fonts and as npm packages (`@fontsource/lalezar`, `@fontsource/vazirmatn`), both SIL Open Font License 1.1 — free for commercial use, self-hosting allowed.

- **Lalezar** (designer: Borna Izadpanah; OFL 1.1): a bold, high-contrast Persian display face with calligraphic-modern energy. It reads like a poster masthead — exactly the playbill register we want for event titles, day numbers and the wordmark. Only ever at large sizes (≥ 24 px); never for body text or numerals in tables.
- **Vazirmatn** (designer: Saber Rastikerdar; OFL 1.1): a calm, highly legible Persian sans with real 400–800 weights and tabular numerals. It carries all UI text, forms, tables, prices and the seat numbers, and it degrades cleanly to Tahoma on old systems.
- Why not the alternatives: **Estedad** (also OFL, on Google Fonts and `@fontsource/estedad`) is a fine single-family option but gives less contrast between masthead and body; **Morabba / Sahel / Dana** are not on Google Fonts (Sahel/Morabba/Dana are not in `@fontsource` either — verified 404) so they add hosting/licence bookkeeping for no gain in MVP; **IRANSans** (used by evand) is proprietary and not redistributable.
- **Loading plan (production, stage 5):** install `@fontsource-variable/vazirmatn` and `@fontsource/lalezar` via npm and import the Arabic + Latin subsets in `main.tsx`/`styles.css` (no third-party CDN at runtime; keeps CSP `default-src 'self'` honest). `font-display: swap`, `preload` the Vazirmatn Arabic subset, `unicode-range` split so Latin digits/em-dash load from the Latin subset.
- **Prototype loading:** the four woff2 subsets are already self-hosted in `prototypes/assets/fonts/` (`Vazirmatn-arabic.woff2`, `Vazirmatn-latin.woff2`, `Lalezar-arabic.woff2`, `Lalezar-latin.woff2`), declared with `@font-face` in `prototypes/assets/styles.css`. No CDN, works from `file://`.

## What we reject (anti AI-slop list)

1. **Default purple/blue gradient** anywhere — no gradient buttons, no gradient hero, no violet accents. Our lapis is a flat tile-glaze blue, and it is a *surface*, not a glow.
2. **Generic black-and-gold "luxury Persian"** look (black background + gold serif) — that is the stock "Iranian premium" cliché. We use paper + ink + lapis + one saffron accent.
3. **Warm cream + terracotta** editorial default — our paper is a cool chalky grey-green (`#EEF1EC`), never `#F4F1EA`.
4. **Emoji as icons or illustration** — all icons are inline SVG strokes; seat states use text/icon cues, not emoji.
5. **Identical card grids** — the discovery page is a *programme list* (ruled rows with a date column) plus one featured playbill block; cards are not repeated in a uniform 3×N grid.
6. **Dead space and tiny boxed hero** — no empty 60vh banner with a small centred box; the masthead is compact and content starts immediately.
7. **Duplicated titles** — a page heading and the first card never repeat the same wording; «رویدادهای پیشِ رو» is followed by the featured event's own title.
8. **Generic SaaS card kit** — no single border-radius on everything, no uniform `rgba(0,0,0,.1)` shadow on every element; hierarchy comes from rules, type scale and flat colour blocks.
9. **Tracked-out ALL-CAPS eyebrow labels, `A · B · C` meta strings, `→` appended to links, monospace data labels** — Persian has no caps; meta lines use «—» or line breaks; links carry a chevron icon only where direction matters.
10. **Stock photography / hero illustration / 3D / WebGL / Blender** — out of scope and not needed; the identity is typographic and typographic only.
11. **Decorative motion** — no fade-up on every section, no parallax, no looping animation; motion only confirms an action (selection, countdown, dialog).
12. **English placeholder text** — every visible string is real Persian campus-event content.
