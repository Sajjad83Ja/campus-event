# Performance report — C2 (budgets, bundle size, Lighthouse, latency)

Date: 2026-12-28 (UTC). Budgets come from `perf-budgets.json` (source: specs/001/spec.md NFR table,
specs/001/design.md §13, specs/001/tasks.md C2). Budgets were **not** relaxed to make a run pass.

Machine: AMD Ryzen 5 PRO 5675U with Radeon Graphics (12 logical CPUs), 15 GB RAM, Windows 11
(10.0.28000) x64, Node v24.21.0, Lighthouse 13.9.1 (mobile preset, simulated throttling), Chrome
159. All runs are local; local numbers vary with machine load and CPU.

## 1. Budgets vs measured

| Area | Budget | Measured | Result |
| --- | --- | --- | --- |
| Initial JS, gzip level 9 | <= 250 KB (256,000 B) | 131.4 KB gz (134,568 B, 52.6% of budget) — 1 file: `assets/index-DSmYzvVD.js` | PASS |
| Initial CSS, gzip level 9 | no budget (informational) | 11.2 KB gz (`assets/index-D0ilFUK4.css`) | INFO |
| Lazy route chunks | not counted | 7 files, 29.7 KB raw / 11.2 KB gz | INFO |
| Secret scan of `src/web/dist` | 0 hits | 11 text files scanned, 0 hits | PASS |
| Lighthouse mobile `/` | Perf >= 90, A11y >= 95, LCP <= 2500 ms, CLS <= 0.1 | Perf 78, A11y 100, LCP 1057 ms, CLS 0.5909 | FAIL (Perf, CLS) |
| Lighthouse mobile `/login` | same | Perf 99, A11y 100, LCP 1057 ms, CLS 0.079 | PASS |
| Lighthouse mobile `/register` | same | Perf 95, A11y 100, LCP 1056 ms, CLS 0.1394 | FAIL (CLS) |
| Lighthouse mobile `/events/<seeded id>` | same | Perf 63, A11y 100, LCP 4734 ms, CLS 0.4459 | FAIL (Perf, LCP, CLS) |
| API reads at 50 connections | p95 <= 300 ms | health 4.6 ms, events list 27.8 ms, event detail 26.1 ms | PASS |
| API writes at 50 connections | p95 <= 500 ms | hold 93.9 ms, checkout 64.8 ms, payment confirm 96.9 ms | PASS |
| Payment attempt (in the same flow) | 500 ms for information | p95 78.4 ms | INFO (within) |
| Register burst, 50 concurrent (informational) | not in the NFR write list | p95 12,774 ms | INFO (see §4) |

Evidence files: `reports/perf/size.json`, `reports/perf/lighthouse/summary.json` +
`<route>.report.json` / `.report.html`, `reports/perf/latency.json`, `reports/perf/latency.md`.

## 2. Bundle size and secret scan (`npm run size`)

- Builds `@campus-event/web` (`tsc --noEmit` + `vite build`), parses `src/web/dist/index.html`
  for the entry module script, `modulepreload`/`preload as=script` JS and inline JS, sums
  `gzipSync(level 9)` bytes and compares with 250 KB gz.
- Initial JS 131.4 KB gz = 52.6% of budget (the Vite terminal prints 136.09 kB because it uses a
  lower gzip level; the budget check uses level 9).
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

| Route | Perf | A11y | Best practices | SEO | FCP | LCP | TBT | CLS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `/` | 78 | 100 | 96 | 91 | 1057 ms | 1057 ms | 7 ms | 0.5909 |
| `/login` | 99 | 100 | 96 | 91 | 1057 ms | 1057 ms | 5 ms | 0.079 |
| `/register` | 95 | 100 | 96 | 91 | 1056 ms | 1056 ms | 9 ms | 0.1394 |
| `/events/<seeded>` | 63 | 100 | 96 | 91 | 1057 ms | 4734 ms | 7 ms | 0.4459 |

Accessibility: 100 on every route; **no failing Lighthouse accessibility audits** (so nothing to
hand to the axe suite beyond what it already covers, R49–R53).

### Why the Lighthouse budgets fail (diagnosed, not fixed in C2)

C2 owns `perf-budgets.json`, `lighthouserc.json`, `scripts/perf/**` and `reports/perf/**`; `src/**`
was out of scope, so these are carry-forwards for the web/API owners:

1. **CLS from the web-font swap (all routes, dominates `/register` 0.139 and `/login` 0.079).**
   `src/web/src/styles/tokens.css` declares Vazirmatn/Lalezar with `font-display: swap` and no
   metric overrides, and `src/web/index.html` does not preload the fonts. Observed with a CDP
   `layout-shift` observer at 412x823: the Lalezar swap changes the brand box from 29 px to 35 px
   tall, the header from 82 px to 90 px, and moves `main` + footer down 8 px. Because `main` fills
   the viewport, that 8 px shift alone scores ~0.08–0.14. Fix direction: metric-matched fallback
   `@font-face` (`size-adjust` / `ascent-override` / `descent-override` / `line-gap-override`),
   and/or lock the header row height (`block-size: var(--header-h)` on `.header-inner`), plus
   `<link rel="preload" as="font" type="font/woff2" crossorigin>` for the two Arabic subsets.
2. **`/` CLS 0.59 from the events data swap.** `src/web/src/features/events/EventsPage.tsx` renders
   a 3-row `FilterSkeleton` without the featured playbill while `GET /api/events` is pending, then
   replaces it with `FeaturedPlaybill` + list and a re-created `.section-head`; the layout jump is
   attributed to `main#main`. Fix direction: reserve the final height while loading (skeleton that
   matches the playbill + rows, or a `min-height` on `.discovery__main`) and keep `.section-head`
   mounted in every state. LCP (1.06 s) and TBT (7 ms) are already well inside budget, so CLS is
   the only thing keeping `/` Perf at 78.
3. **Event detail LCP 4.73 s / Perf 63.** The LCP element is the event `<h1 class="playbill__title">`,
   which is only rendered after the SPA boots and `GET /api/events/:id` resolves (simulated slow
   4G chain: HTML -> render-blocking CSS -> 131 KB gz JS -> API fetch -> paint). The footer also
   jumps 0.42 when the detail content replaces the loading state (CLS 0.446). Fix direction:
   server-render or inline the event title in `index.html`, or reserve the detail content height in
   the loading state; shorten the JS/CSS chain (see 4).
4. **No text compression on the production server (API owner, `src/api/app.ts`).**
   `GET /assets/index-DSmYzvVD.js` (447,747 B), `index-D0ilFUK4.css` (66,597 B) and `/api/events`
   are served with **no `content-encoding`** even when `Accept-Encoding: gzip, deflate, br` is sent
   (verified with a raw HTTP request against the temp prod server). On Lighthouse's slow-4G
   simulation that is ~447 KB JS + 66 KB CSS + ~150 KB fonts = 656–661 KiB; gzip alone would remove
   roughly 1.8 s of the simulated LCP. Fix direction: gzip/brotli for static assets and API JSON
   (or precompressed `.gz`/`.br` with `Content-Encoding`), keeping `Vary: Accept-Encoding`.
5. Informational: Best Practices 96 fails `errors-in-console` (the anonymous `/api/auth/me` 401 is
   logged as a console error); SEO 91 fails `robots-txt` (no `/robots.txt`, so the SPA fallback
   returns `index.html` with 200 for it). Neither is a budget.

## 4. API latency (`npm run perf:latency`)

Runner: `scripts/perf/latency.ts` (autocannon 9.0.0, Node 24 native type stripping). Production-mode
API server on a free localhost port with a temp seeded SQLite DB; `IP_MAX_AUTH_PER_WINDOW=100000`,
`HOLD_LIMIT=100` so rate limits do not distort results. Percentiles are nearest-rank over 2xx
per-response timings. Full table in `reports/perf/latency.md`.

| Endpoint | Budget p95 | Requests | p50 | p95 | p99 | non-2xx | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `GET /api/health` | 300 ms | 127,897 | 3.7 ms | 4.6 ms | 6.0 ms | 0 | PASS |
| `GET /api/events` | 300 ms | 26,533 | 19.8 ms | 27.8 ms | 29.9 ms | 0 | PASS |
| `GET /api/events/:id` | 300 ms | 23,595 | 20.1 ms | 26.1 ms | 30.3 ms | 0 | PASS |
| `POST /api/holds` | 500 ms | 1,000 | 65.4 ms | 93.9 ms | 100.5 ms | 0 | PASS |
| `POST /api/holds/:id/checkout` | 500 ms | 1,000 | 47.5 ms | 64.8 ms | 79.5 ms | 0 | PASS |
| `POST /api/orders/:id/payment-attempts` | 500 ms (info) | 1,000 | 51.5 ms | 78.4 ms | 82.3 ms | 0 | INFO (within) |
| `POST /api/orders/:id/payment-confirm` | 500 ms | 1,000 | 70.9 ms | 96.9 ms | 101.1 ms | 0 | PASS |
| `POST /api/auth/register` burst of 50 | informational | 50 | 6,694 ms | 12,774 ms | 13,308 ms | 0 | INFO |

- Reads: 10 s each at 50 keep-alive connections.
- Writes: 50 connections x 20 cycles = 1,000 cycles of the real purchase flow (hold -> checkout ->
  payment attempt with the success test card -> payment confirm with a fresh `Idempotency-Key` and
  the amount from checkout), 4,000 requests total, all 2xx. Fixtures (200 users with sessions,
  2 published events x 500 seats) are inserted into the temp DB only.
- Register burst: 50 concurrent unique registrations complete with 201, but p95 is 12.8 s because
  bcryptjs cost 12 is synchronous (~250 ms per hash) and blocks the event loop, so the 50 requests
  serialize. Register is not in the spec NFR write list (hold create, checkout, payment confirm);
  recorded for the NFR table. If registration throughput under burst matters, move hashing off the
  event loop (async bcrypt or a worker pool) — backend decision.

## 5. Checks run

| Command | Exit | Notes |
| --- | ---: | --- |
| `npm run size` | 0 | PASS, initial JS 131.4 KB gz, secret scan clean, wrote `reports/perf/size.json` |
| `node --test scripts/perf/check-size.test.mjs` | 0 | 6/6 pass, `@R47` |
| `npm run perf:lighthouse` | 1 | Reports written; budgets failed on `/`, `/register`, event detail (see §3) |
| `npm run perf:latency` | 0 | All gating endpoints within budget |
| `npm run traceability` | 0 | 47 test files, 615 tags, 56/58 covered (pending R42, R49 — unchanged) |
| `npm run typecheck` | 0 | Workspace typecheck; `scripts/perf/**` is not part of the workspace tsconfigs |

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

- Lighthouse mobile budgets are **not met** yet on `/`, `/register` and the event detail route
  (Perf/CLS/LCP, see §3). Fixes belong to the web owner (font metrics/preload, skeleton height,
  LCP content) and API owner (text compression). The budgets stay as specified.
- Human checkpoint before G4: open the key pages on a mid-range phone over mobile data.
- Lighthouse a11y is 100 with no failing audits on the four public routes; signed-in routes
  (`/tickets`, `/checkout`, `/payment`, `/admin`) are not audited here (auth-gated, covered by E2E
  in C1).
- `lighthouserc.json` targets `npx @lhci/cli autorun` via `scripts/perf/serve-prod.mjs`; `@lhci/cli`
  is not a dependency and that path was only smoke-tested (server starts, `/api/health` 200,
  `PERF_SERVER_READY` printed), not run through LHCI. On Windows, a forced kill of the wrapper
  leaves its temp DB in the OS temp dir.
