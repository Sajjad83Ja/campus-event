# Performance report — C2 baseline + perf-fix round 1

Date: 2026-12-28 (UTC). Budgets come from `perf-budgets.json` (source: specs/001/spec.md NFR table,
specs/001/design.md §13, specs/001/tasks.md C2). Budgets were **not** relaxed to make a run pass.
Section 1 compares the C2 baseline (earlier on 2026-12-28) with the perf-fix round 1 re-run; the
diagnosis and evidence of the round are in §3.

Machine: AMD Ryzen 5 PRO 5675U with Radeon Graphics (12 logical CPUs), 15 GB RAM, Windows 11
(10.0.28000) x64, Node v24.21.0, Lighthouse 13.9.1 (mobile preset, simulated throttling), Chrome
159. All runs are local; local numbers vary with machine load and CPU.

## 1. Budgets vs measured

### 1.1 Perf-fix round 1 result (current build)

| Area | Budget | C2 baseline | Round 1 measured | Result |
| --- | --- | --- | --- | --- |
| Initial JS, gzip level 9 | <= 250 KB (256,000 B) | 131.4 KB gz (134,568 B) | 133.1 KB gz (136,342 B, 53.3% of budget) — 1 file: `assets/index-BL9goe_L.js` | PASS |
| Initial CSS, gzip level 9 | no budget (informational) | 11.2 KB gz | 11.5 KB gz (`assets/index-WPSS7EX6.css`) | INFO |
| Lazy route chunks | not counted | 7 files, 29.7 KB raw / 11.2 KB gz | 12 files, 78.5 KB raw / 27.6 KB gz (B9 admin chunks added meanwhile) | INFO |
| Secret scan of `src/web/dist` | 0 hits | 0 hits | 18 text files scanned, 0 hits | PASS |
| API reads at 50 connections | p95 <= 300 ms | health 4.6, events 27.8, detail 26.1 ms | health 6.8, events 27.5, detail 28.6 ms | PASS |
| API writes at 50 connections | p95 <= 500 ms | hold 93.9, checkout 64.8, payment confirm 96.9 ms | hold 92.5, checkout 67.6, payment confirm 107.1 ms | PASS |
| Payment attempt (in the same flow) | 500 ms for information | p95 78.4 ms | p95 87.2 ms | INFO (within) |
| Register burst, 50 concurrent (informational) | not in the NFR write list | p95 12,774 ms | p95 12,827 ms | INFO (see §4) |

| Lighthouse mobile route | Budget | C2 baseline | Round 1 measured | Result |
| --- | --- | --- | --- | --- |
| `/` | Perf >= 90, A11y >= 95, LCP <= 2500 ms, CLS <= 0.1 | Perf 78, A11y 100, LCP 1057 ms, CLS 0.5909 | Perf 99, A11y 100, LCP 765 ms, CLS 0.0094 | PASS |
| `/login` | same | Perf 99, A11y 100, LCP 1057 ms, CLS 0.079 | Perf 98, A11y 100, LCP 1531 ms, CLS 0.079 | PASS |
| `/register` | same | Perf 95, A11y 100, LCP 1056 ms, CLS 0.1394 | Perf 95, A11y 100, LCP 758 ms, CLS 0.1399 | FAIL (CLS) |
| `/events/<seeded id>` | same | Perf 63, A11y 100, LCP 4734 ms, CLS 0.4459 | Perf 95, A11y 100, LCP 2948 ms, CLS 0.0281 | FAIL (LCP) |

Evidence files: `reports/perf/size.json`, `reports/perf/lighthouse/summary.json` +
`<route>.report.json` / `.report.html`, `reports/perf/latency.json`, `reports/perf/latency.md`.

Remaining red budgets after round 1 (2 items, both diagnosed, both need code outside this round's
ownership — see §3.4 and §7):

- `/register` CLS 0.1399 (budget 0.1) — `AuthFormSkeleton` -> real form swap in
  `src/web/src/features/auth/AuthShell.tsx`; **not a font problem**.
- `/events/<id>` LCP 2948 ms (budget 2500 ms) — simulated 1.6 Mbps pipe carries 129.8 KB br JS and
  152 KB of font subsets in parallel before the `h1` can paint; no lever inside the owned files
  moves it below 2500 ms (experiments in §3.4).

## 2. Bundle size and secret scan (`npm run size`)

- Builds `@campus-event/web` (`tsc --noEmit` + `vite build`), parses `src/web/dist/index.html`
  for the entry module script, `modulepreload`/`preload as=script` JS and inline JS, sums
  `gzipSync(level 9)` bytes and compares with 250 KB gz.
- Round 1: initial JS 133.1 KB gz = 53.3% of budget (the Vite terminal prints 137.88 kB because it
  uses a lower gzip level; the budget check uses level 9). The +1.7 KB gz vs C2 is the new skeleton
  markup/styles for D3/D4 plus the B9 admin code that landed in the working tree since the baseline.
  Served over the wire the same file is 129.8 KB with brotli q5 (measured by the Lighthouse run).
- Secret scan covers 11 server-only patterns (`ADMIN_PASSWORD`, `DATABASE_PATH`, `ADMIN_EMAIL`,
  `SESSION_*`, `IDEMPOTENCY_KEY_MAX`, `TRUST_PROXY`, `sqlite`, `process.env`, `db/data`, `bcrypt`,
  `DEMO_STUDENT_PASSWORD`), the demo seed password literal, and the values of ambient
  `ADMIN_PASSWORD` / `ADMIN_EMAIL` / `DATABASE_PATH`. Only the exact public error code
  `SESSION_EXPIRED` is allowed for the `SESSION_*` rule (it is rendered by the SPA). Value hits
  are printed masked to 4 characters. A negative probe file with `ADMIN_PASSWORD` and the demo
  password produced 2 findings, masked output and exit 1 (probe removed afterwards).
- Self-test: `node --test scripts/perf/check-size.test.mjs` — 6/6 pass (`@R47` in every test name).

## 3. Lighthouse mobile (production build, real API server, temp seeded DB)

Runner: `npm run perf:lighthouse` (`scripts/perf/lighthouse.mjs`). Builds the web workspace, starts
the real API server with `NODE_ENV=production` on a free localhost port with a temp seeded SQLite
database (`APP_ORIGIN=http://localhost:<port>`), audits `/`, `/login`, `/register` and the first
published seeded event (`/events/4bf0011e-27e0-467d-9c1e-dc4beec8cd1e`, id read from the temp DB),
one run per route, then stops the server and deletes the temp DB. `lighthouserc.json` carries the
same budgets/URLs for `@lhci/cli` (not installed; `npx @lhci/cli autorun` was not run).

### 3.1 C2 baseline (before round 1)

| Route | Perf | A11y | Best practices | SEO | FCP | LCP | TBT | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/` | 78 | 100 | 96 | 91 | 1057 ms | 1057 ms | 7 ms | 0.5909 |
| `/login` | 99 | 100 | 96 | 91 | 1057 ms | 1057 ms | 5 ms | 0.079 |
| `/register` | 95 | 100 | 96 | 91 | 1056 ms | 1056 ms | 9 ms | 0.1394 |
| `/events/<seeded>` | 63 | 100 | 96 | 91 | 1057 ms | 4734 ms | 7 ms | 0.4459 |

### 3.2 Perf-fix round 1 (current build)

| Route | Perf | A11y | Best practices | SEO | FCP | LCP | TBT | CLS | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `/` | 99 | 100 | 96 | 100 | 765 ms | 765 ms | 112 ms | 0.0094 | PASS |
| `/login` | 98 | 100 | 96 | 100 | 1531 ms | 1531 ms | 6 ms | 0.079 | PASS |
| `/register` | 95 | 100 | 96 | 100 | 758 ms | 758 ms | 13 ms | 0.1399 | FAIL (CLS) |
| `/events/<seeded>` | 95 | 100 | 96 | 100 | 758 ms | 2948 ms | 11 ms | 0.0281 | FAIL (LCP) |

Accessibility: 100 on every route; **no failing Lighthouse accessibility audits**. SEO is 100 on
all four routes after adding `src/web/public/robots.txt` (23 B, previously SEO 91 on every route
because the SPA fallback answered `/robots.txt` with `index.html`). Best practices stays 96 on
purpose: the only failing audit is `errors-in-console` from the anonymous `GET /api/auth/me` 401,
which is inherent to the auth bootstrap and not a budget.

Run-to-run variance (single run per route, simulated throttling): in the earlier round-1 run
(same build, before the temporary experiments were reverted) `/` scored Perf 100 / LCP 761 ms,
`/login` LCP 757 ms, `/register` LCP 757 ms, event detail LCP 2935 ms; the run recorded above is
the official `npm run perf:lighthouse` output in `reports/perf/lighthouse/summary.json`. Home TBT
went 7 -> 112 ms (still Perf 99); this is consistent with the page now painting its skeleton
immediately and the real content render landing inside the TBT window instead of after it, and
with run-to-run load on the machine.

### 3.3 What round 1 changed (D1–D4)

1. **D1 — response compression (`src/api/app.ts`, `node:zlib` only, no new dependency).**
   Middleware in `buildBaseChain` (right after the request-id middleware) wraps `res.write` /
   `res.end`, negotiates `br` (q5) then `gzip` (level 6) from `Accept-Encoding` with q-values,
   adds `Vary: Accept-Encoding`, and compresses bodies >= 1024 B for HTML, CSS, JS, JSON, XML, SVG
   and plain text. Identity responses are streamed untouched; existing `Content-Encoding`, `Range`
   requests, `no-transform`, HEAD and small/non-compressible bodies skip compression; the weak
   ETag / 304 still works across encodings. Compressed responses stream chunked (no
   `Content-Length`). Verified on the prod server: `index-BL9goe_L.js` 442.7 KB raw -> 129.8 KB
   br (about 117.7 KB at br q11, see §3.4), `index-WPSS7EX6.css` 66.5 KB -> ~12.4 KB br, HTML and
   `/api/events*` JSON compressed. New test `tests/integration/api/compression.test.ts` (9 tests)
   covers negotiation, gzip/br on static + API, large streaming files, identity cases, HEAD/Range,
   304 across encodings and supertest auto-decompression. API latency p95 unchanged (§4).
2. **D2 — font preloads (`src/web/index.html`).** Two `<link rel="preload" as="font"
   type="font/woff2" crossorigin>` for `/fonts/Lalezar-arabic.woff2` and
   `/fonts/Vazirmatn-arabic.woff2` (the two subsets above the fold) so both fetches start during
   HTML parse instead of after the CSS + React boot. Measured effect on the CDP layout-shift
   trace (412x823): font-swap reflow on `/` dropped from 0.0042 to 0.0002 CLS; the remaining
   0.0094 per shift is the header user-button toggle (see below). Metric-override fallback faces
   in `src/web/src/styles/tokens.css` were **not** added: `tests/a11y/tokens.test.ts` asserts
   exactly 4 `@font-face` blocks with URLs matching
   `url("/fonts/(Vazirmatn|Lalezar)-(arabic|latin).woff2")` and verbatim `--font-body` /
   `--font-display` stacks, and `tests/a11y/**` is outside this round's ownership. Adding them
   needs that a11y test relaxed to allow extra fallback faces whose `src` is `local(...)`.
3. **D3 — `/` CLS 0.59 -> 0.0094 (`src/web/src/features/events/EventsPage.tsx`, `events.css`).**
   `FeaturedPlaybillSkeleton` (inside `.featured`, a dark `.playbill` with skeleton bars) is
   rendered in place of the featured playbill while the first page of events is loading or
   paginating, with reserved heights matching the real playbill per breakpoint (437 px default,
   366 px <= 960, 452 px <= 560, 490 px <= 480). The `.section-head` stays mounted. Result: no
   layout jump when the data lands; Perf 78 -> 99, CLS 0.5909 -> 0.0094.
4. **D4 — event detail (`src/web/src/features/events/EventDetailPage.tsx`, `event-detail.css`).**
   `EventDetailLoading` now mirrors the loaded geometry: back-link row (25 px), playbill with
   title/date/meta/foot bars and reserved height (363 px default, 362 px <= 960, 462 px <= 560,
   501 px <= 440), then `.event-layout` with a seats panel (500 px) holding the skeleton seat
   grid, an about panel (145 px) and the selection panel (314 px) with a CTA block. The sr-only
   `h1` and status text stay inside the `role="status"` wrapper. The footer no longer jumps:
   CLS 0.4459 -> 0.0281 (now 3 x 0.0094 header toggle). LCP 4734 -> 2948 ms is from D1 + D2
   (HTML/CSS/JS now compressed, fonts start earlier); the rest is analysed in §3.4.
5. **`src/web/public/robots.txt`** — new 23 B file (`User-agent: *` / `Allow: /`), served by
   `express.static`; SEO 91 -> 100 on all routes.

Residual CLS shared by all routes: `Header.tsx` renders `.header-user` as
`meQuery.isPending ? null : <login/register buttons>`. The buttons (36 px) make the header row
82 px without them and 90 px with them at <= 860 px wide, so every pending -> settled transition
of `useMe()` shifts `main` by 8 px = 0.0094 CLS. On `/events/:id` `EventDetailContent` calls
`useMe()` on mount after the event resolves, which triggers a second `/api/auth/me` and two more
toggles (3 x 0.0094 = 0.0281); the hook result there is only used in `handleHoldClick`. Fix
direction (not in this round's ownership): reserve the `.header-user` height with a fixed-size
placeholder / `min-block-size` in `Header.tsx` + `components.css`, and/or read `me` from the
query cache in `EventDetailContent` (`useQueryClient().getQueryData` / `ensureQueryData` instead
of a refetch-on-mount). On `/login` and `/register` the same toggle is part of the 0.079 / 0.1399.

### 3.4 Remaining failures — root cause and experiments (2 attempts done)

**`/register` CLS 0.1399 (attempts: preloads; metric-override fallback faces rejected by a11y
test).** Root cause is not fonts. `AuthShell.tsx` renders `AuthFormSkeleton` while `useMe()` is
pending, then swaps in `RegisterForm`. At 412x823 the skeleton is 519 px tall and the real form
card 631 px, so `main` grows from ~750 px to ~861 px and pushes the register page's admin note
~128 px below the fold: one large shift (0.1305) plus the header toggle. Evidence: aborting all
fonts still gives CLS 0.1409 (so the font swap is not the driver); `/login` is 0.079 because its
form is close to the skeleton height. The fix belongs to the auth feature: size
`AuthFormSkeleton` to the real card height (or render the form shell immediately and only
disable the submit while `me` is pending) and/or reserve the header user slot. Not fixable inside
the files owned by this round.

**`/events/<id>` LCP 2948 ms (budget 2500 ms).** The LCP element is the event `<h1 class="playbill__title">`
(text). Lighthouse's Lantern simulation (pessimistic graph, 1.6 Mbps / 150 ms RTT / 4x CPU,
simulated records up to the observed LCP at 2.3 s real time) loads in parallel: HTML -> CSS
(bloated by the fonts' `unicode-range`; all four subsets are children of the CSS), the main JS
(129.8 KB br, high priority) and the four woff2 subsets (152.4 KB: Lalezar-arabic 52,854 B,
Vazirmatn-arabic 47,034 B, Vazirmatn-latin 35,250 B, Lalezar-latin 17,298 B - the latin subsets
are fetched for Persian text because spaces/punctuation fall into their ranges). Lantern shares
the pipe equally between in-flight requests: JS finishes at ~2715 ms simulated, then the
`/api/events/:id` JSON (2,175 B) and a second `/api/auth/me` (819 B) finish at ~2945 ms and the
`h1` paints. Experiments run on the real build (throttled via `src/web/dist` rebuilds or blocked
URL patterns):
- fonts blocked entirely: LCP 2273 ms (passes);
- latin font subsets blocked: 2685 ms; favicon blocked: 2885 ms; `/api/auth/me` blocked: 2871 ms;
- brotli quality 11 (JS 117,696 B, -12 KB): LCP 2989 ms - no gain, Lantern's JS end time does not
  move; reverted to q5 (faster TTFB, same simulated result);
- no-preload vs preload build: 2946 vs 2935 ms (preloads kept: they remove the font-swap reflow
  and do not hurt LCP);
- real CDP-throttled (150 ms / 1.6 Mbps / 4x CPU, no Lantern) LCP: 1988 ms - the simulated
  number is the conservative bound.

No change inside the owned files reaches <= 2500 ms: the remaining latency is the single 130 KB
br main bundle + 152 KB of fonts on a 1.6 Mbps pipe. Levers, all outside this round's ownership:
(a) code-split the eager routes in `src/web/src/routes.tsx` (`/login`, `/register`, `/tickets`,
`/checkout` are currently in the initial bundle) so event detail only downloads the shell +
events feature; (b) subset/repair the font `unicode-range` so Persian text does not fetch the
latin subsets, and reduce the Arabic subset sizes (or self-host fewer weights); (c) server-render
or inline the event title/shell in `index.html` so the LCP text does not wait for JS + API. Item
(b) also touches `tests/a11y/tokens.test.ts`.

## 4. API latency (`npm run perf:latency`)

Runner: `scripts/perf/latency.ts` (autocannon 9.0.0, Node 24 native type stripping). Production-mode
API server on a free localhost port with a temp seeded SQLite DB; `IP_MAX_AUTH_PER_WINDOW=100000`,
`HOLD_LIMIT=100` so rate limits do not distort results. Percentiles are nearest-rank over 2xx
per-response timings. Full table in `reports/perf/latency.md`. Round 1 (with compression
middleware mounted) vs C2 baseline:

| Endpoint | Budget p95 | C2 p95 | Round 1 p95 | Round 1 p50 | Requests | non-2xx | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `GET /api/health` | 300 ms | 4.6 ms | 6.8 ms | 4.7 ms | 99,902 | 0 | PASS |
| `GET /api/events` | 300 ms | 27.8 ms | 27.5 ms | 20.5 ms | 25,459 | 0 | PASS |
| `GET /api/events/:id` | 300 ms | 26.1 ms | 28.6 ms | 21.2 ms | 24,625 | 0 | PASS |
| `POST /api/holds` | 500 ms | 93.9 ms | 92.5 ms | 68.8 ms | 1,000 | 0 | PASS |
| `POST /api/holds/:id/checkout` | 500 ms | 64.8 ms | 67.6 ms | 46.7 ms | 1,000 | 0 | PASS |
| `POST /api/orders/:id/payment-attempts` | 500 ms (info) | 78.4 ms | 87.2 ms | 51.6 ms | 1,000 | 0 | INFO (within) |
| `POST /api/orders/:id/payment-confirm` | 500 ms | 96.9 ms | 107.1 ms | 78.9 ms | 1,000 | 0 | PASS |
| `POST /api/auth/register` burst of 50 | informational | 12,774 ms | 12,827.1 ms | 6,690.6 ms | 50 | 0 | INFO |

- Reads: 10 s each at 50 keep-alive connections. Writes: 50 connections x 20 cycles = 1,000 cycles
  of the real purchase flow (hold -> checkout -> payment attempt with the success test card ->
  payment confirm with a fresh `Idempotency-Key` and the amount from checkout), 4,000 requests
  total, all 2xx. Fixtures (200 users with sessions, 2 published events x 500 seats) are inserted
  into the temp DB only.
- Compression does not move the gated p95 numbers beyond run-to-run noise (the read endpoints
  answer small JSON; write endpoints return small envelopes).
- Register burst: 50 concurrent unique registrations complete with 201, but p95 is ~12.8 s because
  bcryptjs cost 12 is synchronous (~250 ms per hash) and blocks the event loop, so the 50 requests
  serialize. Register is not in the spec NFR write list (hold create, checkout, payment confirm);
  recorded for the NFR table. If registration throughput under burst matters, move hashing off the
  event loop (async bcrypt or a worker pool) — backend decision, unchanged since C2.

## 5. Checks run (round 1)

| Command | Exit | Notes |
| --- | ---: | --- |
| `npm run size` | 0 | PASS, initial JS 133.1 KB gz, secret scan clean, wrote `reports/perf/size.json` |
| `npm run perf:lighthouse` | 1 | Reports rewritten; `/` and `/login` PASS, `/register` CLS 0.1399 FAIL, event detail LCP 2948 ms FAIL (see §3) |
| `npm run perf:latency` | 0 | All gating endpoints within budget, wrote `reports/perf/latency.json` / `.md` |
| `npm run traceability` | 0 | 68 test files, 781 tags, 0 pending, 58/58 covered |
| `npx tsc -p src/api/tsconfig.json --noEmit` | 0 | API typecheck |
| `npx tsc -p src/web/tsconfig.json --noEmit` | 0 | Web typecheck |
| `npx vitest run tests/unit/web tests/a11y` | 0 | 24 files, 368 tests passed |
| `npx vitest run tests/unit/api tests/integration/api tests/integration/auth tests/integration/db src/shared/tests` | 0 | 28 files, 289 tests passed (includes the new `compression.test.ts`, 9 tests; the logged 500 `DbError` line is an expected error-envelope test) |

(The C2 `scripts/perf/check-size.test.mjs` self-test was not re-run in round 1; `scripts/perf/**`
was not modified.)

## 6. How to re-run

```bash
npm run size                                   # build web + size budget + secret scan
node --test scripts/perf/check-size.test.mjs  # self-test for the size/secret-scan helpers
npm run perf:lighthouse                        # mobile Lighthouse, 4 routes, writes reports/perf/lighthouse/
npm run perf:latency                           # autocannon reads + write flow, writes reports/perf/latency.*
npm run traceability
```

`perf:lighthouse` and `perf:latency` each start their own temp production server on a free port
with a temp seeded SQLite database in the OS temp dir and delete it on exit; `CHROME_PATH` (or
`--chrome-path`) selects Chrome for Lighthouse. Neither needs a running dev server.

## 7. Open items / carry-forwards

- **`/register` CLS 0.1399 (FAIL, budget 0.1).** Root cause: `AuthFormSkeleton` (519 px) swapped for
  the real register form (631 px) in `src/web/src/features/auth/AuthShell.tsx` / `auth.css`; fonts
  are not the cause. Next step: auth-feature owner sizes the skeleton to the form card (or renders
  the form shell immediately) and reserves the header user slot. Not owned by perf-fix round 1.
- **Event detail LCP 2948 ms (FAIL, budget 2500 ms).** Root cause: 129.8 KB br main bundle +
  152 KB font subsets sharing Lantern's simulated 1.6 Mbps pipe before the `h1` paints (details and
  experiments in §3.4). Next step: route code-splitting in `src/web/src/routes.tsx`, font subset /
  `unicode-range` tuning (needs `tests/a11y/tokens.test.ts` updated), or SSR/inline of the event
  title. Not owned by perf-fix round 1; after two honest attempts no in-scope change reaches the
  budget. The budget stays at 2500 ms.
- Residual CLS 0.0094 per header toggle (all routes; 0.0281 on event detail): `Header.tsx`
  `.header-user` pending placeholder + the second `/api/auth/me` from `EventDetailContent`'s
  `useMe()`. Passes the budget today; fix when `Header.tsx` / `EventDetailContent` are next owned.
- Metric-override fallback `@font-face` faces for `tokens.css`: blocked by the exact-4-@font-face
  assertion in `tests/a11y/tokens.test.ts` (not editable in this round).
- Human checkpoint before G4: open the key pages on a mid-range phone over mobile data.
- Lighthouse a11y is 100 with no failing audits on the four public routes; signed-in routes
  (`/tickets`, `/checkout`, `/payment`, `/admin`) are not audited here (auth-gated, covered by E2E
  in C1).
- `lighthouserc.json` targets `npx @lhci/cli autorun` via `scripts/perf/serve-prod.mjs`; `@lhci/cli`
  is not a dependency and that path was only smoke-tested (server starts, `/api/health` 200,
  `PERF_SERVER_READY` printed), not run through LHCI. On Windows, a forced kill of the wrapper
  leaves its temp DB in the OS temp dir.
