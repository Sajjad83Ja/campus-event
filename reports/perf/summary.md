# Performance report — Stage 6 verify / final round (Campus Event)

Date: 2026-12-28 (UTC). Budgets come from `perf-budgets.json` (source: specs/001/spec.md NFR table,
specs/001/design.md §13, specs/001/tasks.md C2). Budgets were **not** relaxed, and neither
`perf-budgets.json` nor `lighthouserc.json` was changed in this round.

This file describes the **current tree** (Stage 6 verify, fix round, DEF-01 attempt 2): the
working tree with the server-inlined `#event-preload` JSON block for `/events/<uuid>` HTML
(`src/api/app.ts`), the client preload seeding (`src/web/src/App.tsx`,
`src/web/src/api/preload.ts`), the SeatMap Persian key labels, `/favicon.svg`, the smaller
Arabic font subsets (`src/web/public/fonts/`, `src/web/src/styles/tokens.css`), and the earlier
api-engineer changes (`src/api/app.ts` Vary placement, `src/api/lib/logger.ts` redaction). All
perf artifacts under `reports/perf/` were regenerated from this tree.

**Result on this tree: every budget PASSES, including the event-detail LCP (DEF-01 fixed on
attempt 2 of max 2).** Overall Lighthouse summary `pass: true`.

> **History (superseded).** All earlier numbers — the C2 baseline, perf-fix round 1 (D1–D4), the
> C4 build-stage round 2 and the Stage 6 fix-round attempt 1 (DEF-01 attempt 1, build
> `index-DxTMNL1Z.js` / `index-DUNEBTwm.css`, event-detail LCP 2592 ms) — are kept only for
> comparison in §3 and §4 and are **superseded** by the current-tree numbers in §1 and §2.

Machine: AMD Ryzen 5 PRO 5675U with Radeon Graphics (12 logical CPUs), 15 GB RAM, Windows 11
(10.0.28000) x64, Node v24.21.0, npm 12.2.3, Lighthouse 13.9.1 (mobile preset, simulated
throttling), Chrome 159. All runs are local; other agents were working on the same machine during
this round, so local latency/CPU numbers carry some machine-load noise.

## 1. Budgets vs measured — current tree (Stage 6 fix round, attempt 2 build)

Run timestamps (UTC) and artifacts produced by this round:

| Artifact | Generated (UTC) | Command |
| --- | --- | --- |
| `reports/perf/lighthouse/*.json|.html`, `summary.json` | 2026-12-28T15:33:43.643Z (audit fetchTimes 15:33:20–15:33:38Z) | `npm run perf:lighthouse` |
| `reports/perf/size.json` | 2026-12-28T15:34:26.041Z | `npm run size` |
| `reports/perf/latency.json`, `latency.md` | 2026-12-28T15:35:31.217Z | `npm run perf:latency` |

Measured build (identical hashes in the build logs of every command and in the Lighthouse
`network-requests`):

- `assets/index-C_SSPj1Z.js` — 433,883 B raw, 132,221 B gzip level 9 (129.1 KB gz),
  sha256 `cf941c31ac0fc48f7dd9598ccc84f9a1d65aeee78933ca051c42ba58801c3733`; served with brotli as
  126,189 B.
- `assets/index-7zm5p0nQ.css` — 59,525 B raw, 10,670 B gzip level 9 (10.4 KB gz),
  sha256 `ffee6ece4f3a4b337fa1d208c8b19181f1c8249b0f1ef013c73b674fba7a22b7`; served with brotli
  as 11,297 B.
- Font subsets: `Lalezar-arabic.woff2` 36,000 B and `Vazirmatn-arabic.woff2` 41,964 B (down from
  52,128 B and 46,308 B); `Lalezar-latin.woff2` 16,578 B and `Vazirmatn-latin.woff2` 34,524 B are
  still shipped for routes that need Latin glyphs, but neither is requested on `/events/<id>`.

### 1.1 Budget summary (value / limit / result)

| Area | Measured (current tree) | Limit | Result |
| --- | --- | --- | --- |
| Initial JS, gzip level 9 | 129.1 KB gz (132,221 B, 51.6% of budget), 1 file `assets/index-C_SSPj1Z.js` | <= 250 KB gz (256,000 B) | PASS |
| Initial CSS, gzip level 9 | 10.4 KB gz (10,670 B), `assets/index-7zm5p0nQ.css` | no budget (informational) | INFO |
| Lazy route chunks | 15 JS files, 101.2 KB raw / 35.8 KB gz (103,611 B raw / 36,627 B gz) | not counted | INFO |
| Secret scan of `src/web/dist` | 24 text files, 0 findings | 0 hits | PASS |
| Lighthouse Performance (worst route) | 100 (all four routes) | >= 90 | PASS |
| Lighthouse Accessibility (worst route) | 100 (all four routes), no failing a11y audits | >= 95 | PASS |
| Lighthouse LCP (worst route) | **765 ms (`/`)**; event-detail 760 ms | <= 2500 ms | PASS |
| Lighthouse CLS (worst route) | 0 (all four routes) | <= 0.1 | PASS |
| API reads, p95 at 50 connections (worst) | 36.4 ms (`GET /api/events`) | <= 300 ms | PASS |
| API writes, p95 at 50 connections (worst) | 123.0 ms (`POST /api/orders/:id/payment-confirm`) | <= 500 ms | PASS |

### 1.2 Lighthouse mobile per route (current tree)

Production build served by the real Express API (`NODE_ENV=production`) on a temp port with a
temp seeded SQLite database; mobile preset, simulated throttling (Lantern), 1 run per route.

| Route | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `/` | 100 | 100 | 96 | 100 | 765 ms | 765 ms | 9 ms | 0 | PASS |
| `/login` | 100 | 100 | 96 | 100 | 759 ms | 759 ms | 10 ms | 0 | PASS |
| `/register` | 100 | 100 | 96 | 100 | 756 ms | 756 ms | 31 ms | 0 | PASS |
| `/events/4bf0011e-27e0-467d-9c1e-dc4beec8cd1e` | 100 | 100 | 96 | 100 | 760 ms | 760 ms | 14 ms | 0 | PASS |

Worst route per Lighthouse budget: Performance 100 on all routes (PASS); Accessibility 100 on
all routes (PASS, no failing Lighthouse a11y audits); LCP 765 ms on `/` (PASS); CLS 0 on all
routes (PASS). Best practices stays 96 on purpose (the only failing audit is `errors-in-console`
from the anonymous `GET /api/auth/me` 401, inherent to auth bootstrap; not a budget). SEO is 100
on all routes. Overall Lighthouse summary `pass: true`.

The LCP element on event detail is still the event title
`<h1 class="playbill__title" id="event-title">` inside `section.playbill` (text).
`lcp-breakdown-insight` (observed): TTFB 10.4 ms, element render delay 160.9 ms. Before attempt 2
the h1 could only render after a post-JS `GET /api/events/<id>`; with the preload block seeded
at boot the h1 paints on the first React render (FCP = LCP = 760 ms simulated).

### 1.3 Bundle size and secret scan (`npm run size`)

- Builds `@campus-event/web` (`tsc --noEmit` + `vite build`), parses `src/web/dist/index.html`
  for initial JS (entry module + modulepreload/preload JS + inline JS), sums
  `gzipSync(level 9)` and compares with 250 KB gz. Current: 129.1 KB gz (132,221 B, 51.6%) —
  PASS. `assets/index-C_SSPj1Z.js` is 433,883 B raw; served with brotli q5 it is 126,189 B.
  (Vite's terminal prints 133.68 kB because it uses a lower gzip level.)
- Initial CSS 10.4 KB gz (59,525 B raw; 11,297 B brotli on the wire) — informational.
- Lazy chunks (not counted): 15 files, 103,611 B raw / 36,627 B gz (admin, checkout, payment,
  tickets, and shared UI chunks).
- Secret scan: 11 server-only patterns + demo seed password literal + ambient
  `ADMIN_PASSWORD` / `ADMIN_EMAIL` / `DATABASE_PATH` values; 24 text files scanned (now includes
  `favicon.svg`), 0 findings — PASS.
- Consistency with the Lighthouse build: `npm run perf:lighthouse` built the web workspace
  itself, then `npm run size` rebuilt it (same asset hashes `index-C_SSPj1Z.js` /
  `index-7zm5p0nQ.css`; verified in the Lighthouse `network-requests`: raw 433,883 B and
  59,525 B), then `npm run size -- --skip-build --no-report` re-checked the same dist with
  identical numbers (129.1 KB gz, 10.4 KB CSS, 15 lazy files, 0 findings) — PASS, so
  `size.json` matches the measured Lighthouse build.

### 1.4 API latency (`npm run perf:latency`)

Runner: `scripts/perf/latency.ts` (autocannon 9.0.0). Production-mode API server on a free
localhost port with a temp seeded SQLite DB; `IP_MAX_AUTH_PER_WINDOW=100000`, `HOLD_LIMIT=100`.
Reads: 10 s each at 50 keep-alive connections. Writes: 50 connections x 20 cycles = 1,000 cycles
of hold -> checkout -> payment attempt (success card) -> payment confirm, 4,000 requests total.
Percentiles are nearest-rank over 2xx per-response timings. Full table in
`reports/perf/latency.md`.

| Endpoint | Budget p95 | p50 | p95 | p99 | Requests | non-2xx | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `GET /api/health` | <= 300 ms | 7.2 ms | 8.7 ms | 11.1 ms | 74,404 | 0 | PASS |
| `GET /api/events` | <= 300 ms | 24.6 ms | 36.4 ms | 45.5 ms | 20,284 | 0 | PASS |
| `GET /api/events/:id` | <= 300 ms | 24.0 ms | 34.3 ms | 39.0 ms | 21,442 | 0 | PASS |
| `POST /api/holds` | <= 500 ms | 71.6 ms | 100.8 ms | 125.2 ms | 1,000 | 0 | PASS |
| `POST /api/holds/:id/checkout` | <= 500 ms | 50.9 ms | 72.0 ms | 84.8 ms | 1,000 | 0 | PASS |
| `POST /api/orders/:id/payment-attempts` | 500 ms for info | 55.7 ms | 80.5 ms | 101.0 ms | 1,000 | 0 | INFO (within) |
| `POST /api/orders/:id/payment-confirm` | <= 500 ms | 81.8 ms | 123.0 ms | 139.6 ms | 1,000 | 0 | PASS |
| `POST /api/auth/register` (burst of 50) | informational | 7014.2 ms | 13343.8 ms | 13895.5 ms | 50 | 0 | INFO |

Worst read p95 = 36.4 ms (`GET /api/events`), worst gated write p95 = 123.0 ms
(`payment-confirm`); every gating scenario passes with a wide margin after the server change.
The HTML injection on `GET /events/<uuid>` adds a DB read to the HTML route only; it is not an
API endpoint and was not part of the autocannon scenarios — the API read/write p95 above are
unchanged within noise (reads 34–36 ms, writes 72–123 ms) and within NFR. Register burst stays
~13.3 s p95 because bcryptjs cost 12 is synchronous and the 50 concurrent hashes serialize;
register is not in the spec NFR write list. The write p95 values are a little higher than the
earlier round-1 run (e.g. payment-confirm 107.1 -> 123.0 ms), consistent with machine load from
concurrent agents. Note: the `latency.json` / `latency.md` files present before the Stage 6 fix
round carried `generatedAt 2026-12-28T02:53:44.904Z` (the earlier round-1 run); they have now
been re-measured twice on the Stage 6 tree (attempt 1 and attempt 2).

## 2. DEF-01 — event-detail LCP (status: FIXED, attempt 2 of max 2)

**Verdict: FIXED.** Current `/events/<id>` mobile LCP = **760 ms** vs <= 2500 ms budget
(-1740 ms margin; 30.4% of the budget). Performance 100, Accessibility 100, CLS 0, TBT 14 ms,
FCP 760 ms. Delta vs attempt 1 (2592 ms, build `index-DxTMNL1Z.js`): **-1832 ms**; vs C4 round 2
(2658 ms): -1898 ms; vs perf-fix round 1 (2948 ms): -2188 ms. Evidence:
`reports/perf/lighthouse/summary.json` and `event-detail.report.json|.html` (summary generated
2026-12-28T15:33:43.643Z, audit fetchTime 15:33:38.681Z) for build `assets/index-C_SSPj1Z.js` /
`assets/index-7zm5p0nQ.css`.

### 2.1 What attempt 2 changed

1. **Inline event preload (server + client).** `GET/HEAD /events/<uuid>` HTML now carries a
   non-executable `<script type="application/json" id="event-preload" data-event-id="<uuid>">`
   block with the same JSON as `GET /api/events/:id`, inserted before the module script; other
   routes are unchanged (`src/api/app.ts`). The SPA seeds react-query from it at boot
   (`src/web/src/App.tsx`, `src/web/src/api/preload.ts`), so event detail renders without
   `GET /api/events/:id`. Verified against the temp production server: served event-detail HTML
   is 6,279 B (preload block 4,930 B), block present and before the module script, `data-event-id`
   equals the seeded event id, inline JSON deep-equals the `GET /api/events/:id` response body;
   `/` HTML (1,236 B) has no preload block.
2. **SeatMap Latin key labels removed.** `<kbd dir="ltr">Enter</kbd>` / `<kbd dir="ltr">Space</kbd>`
   in `src/web/src/components/SeatMap.tsx` replaced by Persian key names, so
   `Vazirmatn-latin.woff2` (35,250 B) is no longer requested on `/events/<id>`.
3. **Favicon.** `src/web/index.html` links `/favicon.svg` (681 B resource, 1,430 B transfer,
   `image/svg+xml` 200); the browser no longer requests `/favicon.ico`. (`/favicon.ico` still
   resolves to the SPA fallback HTML if requested directly, but nothing requests it.)
4. **Smaller Arabic subsets.** `Lalezar-arabic.woff2` 52,128 -> 36,000 B and
   `Vazirmatn-arabic.woff2` 46,308 -> 41,964 B (presentation-form codepoints dropped);
   `tokens.css` Arabic `unicode-range` updated to `U+0020, U+00A0, U+0600-06FF, U+0750-077F,
   U+08A0-08FF, U+200C-200E`. Latin faces unchanged.
5. **Earlier Stage 6 changes** remain in the tree: the `@font-face` range narrowing (attempt 1),
   the api-engineer Vary/logger changes, D1–D4 from round 1 (compression, font preloads,
   loading skeletons, `robots.txt`), and the CLS fixes from C4 round 2.

### 2.2 Network-requests evidence on `/events/<id>` (Lighthouse, current build)

From `audits['network-requests'].details.items` of `event-detail.report.json` (transferSize /
resourceSize; requests start 1–160 ms observed):

| # | Request | Transfer B | Resource B | Status / type | Start (ms) |
| ---: | --- | ---: | ---: | --- | ---: |
| 1 | `/events/4bf0011e-27e0-467d-9c1e-dc4beec8cd1e` (HTML incl. 4,930 B inline JSON) | 2,742 | 6,279 | 200 text/html | 1 |
| 2 | `/fonts/Lalezar-arabic.woff2` | 36,726 | 36,000 | 200 font/woff2 | 21 |
| 3 | `/fonts/Vazirmatn-arabic.woff2` | 42,690 | 41,964 | 200 font/woff2 | 21 |
| 4 | `/assets/index-C_SSPj1Z.js` | 126,189 | 433,883 | 200 text/javascript (br) | 21 |
| 5 | `/assets/index-7zm5p0nQ.css` | 11,297 | 59,525 | 200 text/css (br) | 21 |
| 6 | `/api/auth/me` | 819 | 96 | 401 application/json | 154 |
| 7 | `/favicon.svg` | 1,430 | 681 | 200 image/svg+xml | 156 |

- **`GET /api/events/<id>` is ABSENT** — no request; the event data came from the inline
  `#event-preload` block (verified in §2.1).
- **`Vazirmatn-latin.woff2` is ABSENT** on `/events/<id>`, and so is `Lalezar-latin.woff2`
  (neither Latin subset requested). Fonts fetched: `Lalezar-arabic.woff2` 36,000 B resource
  (36,726 B transfer) and `Vazirmatn-arabic.woff2` 41,964 B resource (42,690 B transfer) —
  77,964 B resource / 79,416 B transfer total.
- **`/favicon.ico` is ABSENT**; `/favicon.svg` is fetched instead.

Font requests on the other routes (for completeness): `/` fetches only the two Arabic faces
(99,888 B resource in attempt 1 -> now 77,964 B; no latin subsets). `/login` and `/register`
still fetch `Vazirmatn-latin.woff2` (34,524 B resource / 35,250 B transfer, starting at
177/174 ms observed) — informational; both routes pass at ~759/756 ms LCP. `/api/auth/me` 401
is present on all four routes (anonymous auth bootstrap; the only Best-practices deduction).

### 2.3 Remaining options (not required — budget passes)

- `/login` and `/register` still request `Vazirmatn-latin.woff2` (35,250 B transfer); if their
  Latin trigger is ever removed they would save ~35 KB (routes already pass, LCP ~760 ms).
- `/favicon.ico` still answers with SPA fallback HTML (1,171 B text/html 200) if requested
  directly; the browser uses `/favicon.svg` now. Nothing to do unless non-browser clients matter.
- Register burst latency (~13.3 s p95 at 50 concurrent) is informational and unchanged:
  bcryptjs cost 12 is synchronous. Backend decision (async bcrypt / worker pool) if it matters.
- Human checkpoint before G4: open `/` and `/events/<id>` on a mid-range phone over mobile data;
  real CDP-throttled LCP was 1988 ms at C4 round 2 (before attempt 2). Re-measuring real
  CDP-throttled LCP on the final build is optional and not part of the budget check.

### 2.4 Ruled-out levers (kept for the record)

- **react-router "development build" as a bundle root cause — NOT supported (ruled out).**
  react-router 7.18.8's package exports map has no `"production"` condition (all runtime
  conditions point at `dist/development/*`), and `dist/production` is byte-for-byte the same size
  as `dist/development` (the main runtime chunk is 379,378 B vs 379,377 B; totals 1,281,357 B vs
  1,281,355 B). Switching to the production folder does not shrink the bundle and is not a lever.
- Brotli quality 11 (JS 117,696 B vs 126,066 B br at q5, -12 KB): LCP 2989 vs 2948 ms in round 1
  — no simulated gain, reverted to q5.
- Removing the two font preloads: 2946 vs 2935 ms in round 1 — no gain; preloads kept (they cut
  the font-swap reflow / CLS).
- HTTP compression of `.woff2`: files are already brotli-compressed; the server does not
  recompress them (transfer is only slightly above resource size = headers).
- D1–D4 from round 1 (compression, preloads, skeletons, robots.txt): already in the build and
  reflected in the current numbers.

## 3. Earlier rounds (superseded — kept for comparison)

Artifacts from these rounds have been overwritten by the current run in the same paths.

### 3.1 Stage 6 fix round, attempt 1 (build `index-DxTMNL1Z.js` / `index-DUNEBTwm.css`, superseded)

`tokens.css` `@font-face` unicode-range narrowing only. Lighthouse summary generated
2026-12-28T15:02:49.471Z; size 15:04:10.816Z; latency 15:05:12.847Z. Initial JS 129.0 KB gz
(132,059 B), CSS 10.4 KB gz (10,692 B), lazy 15 files 35.8 KB gz, secret scan 23 files 0
findings. API p95: health 8.3, events 31.4, detail 35.0; hold 123.0, checkout 91.6,
payment-attempt 90.8, payment-confirm 123.7; register burst 13,363.0 ms.

| Route | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `/` | 100 | 100 | 96 | 100 | 768 ms | 768 ms | 40 ms | 0 | PASS |
| `/login` | 100 | 100 | 96 | 100 | 762 ms | 762 ms | 15 ms | 0 | PASS |
| `/register` | 100 | 100 | 96 | 100 | 758 ms | 758 ms | 14 ms | 0 | PASS |
| `/events/<seeded>` | 97 | 100 | 96 | 100 | 763 ms | 2592 ms | 39 ms | 0 | FAIL (LCP) |

Attempt-1 network evidence: `/` fetched only the two Arabic faces; `/events/<id>` fetched
Lalezar-arabic 52,854 B transfer, Vazirmatn-arabic 47,034 B, Vazirmatn-latin 35,250 B (triggered
by SeatMap "<kbd>Enter</kbd>/<kbd>Space</kbd>" after the event JSON landed), plus
`GET /api/events/<id>` 2,175 B and `/favicon.ico` 1,357 B (SPA fallback); Lalezar-latin
(17,298 B) was already gone. Ablations with `blockedUrlPatterns` on event detail: baseline mean
2640 ms (2584–2746, 4 runs); block Vazirmatn-latin mean 2552 ms (-88 ms, 2/4 pass); block
Lalezar-arabic 2436 ms (-204 ms, 2/2 pass); block all fonts 2148 ms.

### 3.2 C4 build-stage round 2 (build `index-BLfvNKzz.js` / `index-D9BESBxJ.css`, superseded)

Artifacts generated 2026-12-28T13:25:11Z (size) / 13:25:54Z (Lighthouse). Initial JS 129.0 KB gz
(132,065 B), CSS 10.4 KB gz (10,645 B), lazy 15 files 35.8 KB gz, secret scan 23 files 0 findings.
The `latency.json` present at that time was still the round-1 file (`generatedAt 02:53:44Z`).

| Route | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `/` | 99 | 100 | 96 | 100 | 1587 ms | 1587 ms | 32 ms | 0 | PASS |
| `/login` | 99 | 100 | 96 | 100 | 1576 ms | 1576 ms | 8 ms | 0 | PASS |
| `/register` | 100 | 100 | 96 | 100 | 761 ms | 761 ms | 20 ms | 0 | PASS |
| `/events/<seeded>` | 96 | 100 | 96 | 100 | 761 ms | 2658 ms | 87 ms | 0 | FAIL (LCP) |

This is the run that opened DEF-01 (event-detail LCP 2658 ms, real CDP-throttled 1988 ms;
all four font subsets fetched = 152,436 B).

### 3.3 Perf-fix round 1 and C2 baseline (superseded)

Perf-fix round 1 (2026-12-28T08:45Z; D1–D4): initial JS 133.1 KB gz (136,342 B); CSS 11.5 KB gz;
lazy 12 files 27.6 KB gz; `/` Perf 99, LCP 765 ms, CLS 0.0094, TBT 112 ms; `/login` Perf 98,
LCP 1531 ms, CLS 0.079; `/register` Perf 95, LCP 758 ms, CLS 0.1399 (FAIL); `/events/<id>`
Perf 95, LCP 2948 ms, CLS 0.0281 (FAIL). API p95: health 6.8, events 27.5, detail 28.6;
hold 92.5, checkout 67.6, payment-attempt 87.2, payment-confirm 107.1; register burst
12,827.1 ms. Round-1 experiments: fonts blocked -> 2273 ms; latin subsets blocked -> 2685 ms;
`/api/auth/me` blocked -> 2871 ms; `/favicon.ico` blocked -> 2885 ms; real CDP-throttled 1988 ms.

C2 baseline: initial JS 131.4 KB gz (134,568 B); CSS 11.2 KB gz; `/` Perf 78, LCP 1057 ms,
CLS 0.5909; `/login` Perf 99, LCP 1057 ms, CLS 0.079; `/register` Perf 95, LCP 1056 ms,
CLS 0.1394; `/events/<id>` Perf 63, LCP 4734 ms, CLS 0.4459. API p95: health 4.6, events 27.8,
detail 26.1; hold 93.9, checkout 64.8, payment-attempt 78.4, payment-confirm 96.9; register
burst 12,774 ms.

## 4. Environment and methodology caveats

- **Lantern simulation vs real CDP throttling.** The lighthouse budget check uses Lighthouse's
  simulated throttling (Lantern graph model, mobile preset: 1.6 Mbps down / 150 ms RTT / 4x CPU,
  shared-pipe model). It is the NFR's stated measurement method and is conservative; real
  CDP-throttled numbers measured at C4 round 2 were lower than the simulated ones (LCP 1988 ms
  vs 2658 ms). The human checkpoint (open the key pages on a mid-range phone over mobile data
  before G4) remains.
- **Single run per route** (`perf-budgets.json` `numberOfRuns: 1`). Run-to-run variance in
  earlier rounds was ~±80 ms on event-detail LCP; the current 760 ms is far inside the budget.
- **Machine load.** Other agents ran builds/tests concurrently during this round; API latency
  p95 varies run to run (reads 34–36 ms, writes 72–123 ms) while remaining far inside the
  300/500 ms budgets.
- **Local production server**: Express API `NODE_ENV=production` serving `src/web/dist` on a
  free localhost port with a temp seeded SQLite DB; no CDN, no HTTP/2, bfcache not exercised.
- **Not measured here**: signed-in routes (`/tickets`, `/checkout`, `/payment`, `/admin`; lazy
  chunks, auth-gated, covered by E2E in C1); the HTML-injection path on `/events/<uuid>` is not
  an API endpoint and is not in the autocannon scenarios; Lighthouse a11y is 100 with no failing
  audits on the four public routes.
- `lighthouserc.json` carries the same budgets/URLs for `npx @lhci/cli autorun` via
  `scripts/perf/serve-prod.mjs`; `@lhci/cli` is not installed and that path was not run in this
  round (`npm run perf:lighthouse` is the runner used for all numbers here).

## 5. Commands run (Stage 6 fix round, attempt 2 build)

| Command | Exit | Notes |
| --- | ---: | --- |
| `npm run build` | 0 | api `tsc --noEmit` + web `tsc --noEmit && vite build`; assets `index-C_SSPj1Z.js`, `index-7zm5p0nQ.css` |
| `npm run perf:lighthouse` | 0 | Rebuilds web (same hashes); reports rewritten; all 4 routes PASS, event-detail LCP 760 ms; wrote `reports/perf/lighthouse/*` |
| `npm run size` | 0 | Rebuilds web (same hashes); initial JS 129.1 KB gz PASS, CSS 10.4 KB gz, 15 lazy files, secret scan 24 files clean; wrote `reports/perf/size.json` |
| `npm run size -- --skip-build --no-report` | 0 | Same dist, identical numbers — PASS; `size.json` not rewritten |
| `npm run perf:latency` | 0 | All gating endpoints within budget; wrote `reports/perf/latency.json` + `latency.md` |
| Temp-server probe (inline script, `withTempServer`) | n/a | Verified `#event-preload` block in served `/events/<id>` HTML (4,930 B JSON, equals API JSON, before module script, absent on `/`), `/favicon.svg` 200 image/svg+xml |

No git/gh command was run; `src/web/**`, `src/api/**`, `tests/**` and `.github/workflows/ci.yml`
were not edited in this round. `perf-budgets.json` and `lighthouserc.json` are unchanged.

## 6. How to re-run

```bash
npm run build                                  # all workspaces
npm run size                                   # build web + size budget + secret scan
npm run size -- --skip-build --no-report       # re-check the existing dist without rewriting size.json
npm run perf:lighthouse                        # mobile Lighthouse, 4 routes, writes reports/perf/lighthouse/
npm run perf:latency                           # autocannon reads + write flow, writes reports/perf/latency.*
node --test scripts/perf/check-size.test.mjs   # self-test for the size/secret-scan helpers
```

`perf:lighthouse` and `perf:latency` each start their own temp production server on a free port
with a temp seeded SQLite database in the OS temp dir and delete it on exit; `CHROME_PATH` (or
`--chrome-path`) selects Chrome for Lighthouse. Neither needs a running dev server.

## 7. Open items / carry-forwards

- **DEF-01: FIXED on attempt 2 of max 2** — event-detail mobile LCP 760 ms vs <= 2500 ms
  (was 2658 ms at C4 round 2, 2592 ms at attempt 1). The orchestrator/test-engineer should mark
  the defect resolved in `specs/001/defects/DEF-01-event-detail-lcp.md` with the run timestamp
  2026-12-28T15:33:43.643Z and build `assets/index-C_SSPj1Z.js` / `assets/index-7zm5p0nQ.css`.
- `perf-budgets.json` and `lighthouserc.json` unchanged; both still encode Perf >= 90, A11y >= 95,
  LCP <= 2500 ms, CLS <= 0.1, initial JS <= 250 KB gz, reads p95 <= 300 ms, writes p95 <= 500 ms.
- Human checkpoint before G4: open `/` and `/events/<id>` on a mid-range phone over mobile data.
- `/login` and `/register` still fetch `Vazirmatn-latin.woff2` (35,250 B, informational; both
  routes pass at ~760 ms LCP).
- `/favicon.ico` still answers with SPA fallback HTML if requested directly (not requested by
  the browser; `/favicon.svg` is used).
- Register burst latency (~13.3 s p95 at 50 concurrent) is informational and unchanged;
  backend decision (async bcrypt / worker pool) if it matters.
- Signed-in routes are not in the Lighthouse/perf scope (auth-gated; E2E in C1).
