# Runbook — performance regression

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when a budget
is missed or users report slowness:

| Budget (source) | Limit | Where enforced / measured |
| --- | --- | --- |
| API read endpoints p95 (`specs/001/spec.md` NFR) | ≤ 300 ms at 50 concurrent | `npm run perf:latency`, manual |
| Hold create / checkout / payment confirm p95 | ≤ 500 ms at 50 concurrent | `npm run perf:latency`, manual |
| Initial route JS | ≤ 250 KB gzip (256,000 B) | `npm run size` — gating in CI |
| Mobile Lighthouse Performance / Accessibility | ≥ 90 / ≥ 95 | `npm run perf:lighthouse` (CI Lighthouse is non-blocking) |
| LCP / CLS | ≤ 2.5 s / ≤ 0.1 | `npm run perf:lighthouse` |

Current recorded state (`reports/perf/summary.md`): all budgets pass. p95 latency (ms): health
8.7, events 36.4, detail 34.3, hold 100.8, checkout 72.0, payment-attempt 80.5, payment-confirm
123.0. Lighthouse `/` 765 ms LCP, `/login` 759, `/register` 756, `/events/<id>` 760 ms; all
scores 100 except Best Practices 96 (the anonymous `/api/auth/me` 401). Initial JS
`assets/index-C_SSPj1Z.js` 129.1 KB gzip, CSS `assets/index-7zm5p0nQ.css` 10.4 KB gzip.

There is no real-user monitoring and no production latency series. A regression is only known
from a re-run of the scripts, a CI failure on `npm run size`, or user reports.

History worth knowing (`reports/perf/summary.md`): `/events/<id>` LCP was 4734 ms at the C2
baseline, then 2948, 2658, 2592 ms across fix rounds; the final round fixed it to 760 ms.
`/register` CLS was 0.1399 before its fix. Regressions re-appear when the event-detail preload
or font loading is touched.

## First checks (commands)

Run from `<repo>`. **These scripts are CPU-heavy and write into `reports/perf/` in the repo**;
they are read-only toward the live database (each spawns its own temporary production server on
a free port with a seeded SQLite file in the OS temp dir and deletes it on exit; the child env
strips `DATABASE_PATH`). Do not run them as the production process. Lighthouse needs a Chrome
binary (`CHROME_PATH` or `--chrome-path`).

```bash
# 0. Host state first: load, memory, disk. A busy or throttled host explains most noise.
uptime; free -m; df -h <data-dir>
node -v; npm -v

# 1. Latency against budgets (starts its own temp server; ~1-2 min)
npm run perf:latency

# 2. Bundle budget + dist secret scan (builds the web app)
npm run size

# 3. Lighthouse on the four public routes (needs Chrome; several minutes)
npm run perf:lighthouse
# or with an explicit browser:
CHROME_PATH="<chrome-path>" npm run perf:lighthouse

# 4. Read the recorded results and compare with the baseline above
ls -l reports/perf/ reports/perf/lighthouse/ 2>/dev/null
grep -n -E 'p95|PASS|FAIL|pass' reports/perf/latency.md | head -n 40
```

Interpretation:

- `perf:latency` exits 1 on a gating miss or any non-2xx. One endpoint with p95 over budget
  while the others are flat points at that handler or its query; everything slow together
  points at the host (CPU steal, memory pressure, disk) or Node version.
- `perf:latency` also runs a bcrypt register burst; it is informational, not gating (cost 12 is
  synchronous by design).
- `perf:lighthouse` with a runtime error usually means Chrome was not found or the machine
  was overloaded; check the `runtimeError` field in `reports/perf/lighthouse/summary.json`.
- `size` exit 1: either the gzip budget or the dist secret scan. The scan reports matched
  values masked to 4 characters; a hit is a security incident → `security-incident.md`.
- Numbers move with machine load. The recorded caveats: simulated mobile throttling, one run
  per route, signed-in routes are not measured. Re-run once on a quiet host before declaring a
  regression.

## Mitigation

1. **Host noise first:** re-run on an idle host; confirm no other build, backup or second app
   copy is running; check Node is 24.x (`engines.node >= 24`). Do not tune budgets to make a
   check pass — `perf-budgets.json` is the contract.
2. **Bundle over budget after a change:** inspect the built `assets/index-*.js` size in
   `reports/perf/size.json`; a new dependency or a large import pulled into the initial chunk
   is the usual cause. Fix forward or revert the change.
3. **Event-detail LCP regression (the known repeat offender):** compare the `/events/<id>`
   result and the built index hash with `reports/perf/summary.md`; look at recent changes to
   the inline `#event-preload` script or font loading. It was fixed before — reuse that fix.
4. **API p95 over budget with the host idle:** check for a new query or a missing index, a
   larger data set (event with many seats), or lock waits showing as
   `"msg":"request failed"` 500s (`database-locked-or-corrupt.md`). Compare the running build
   with the release SHA recorded at deploy.
5. **Regression came with the deploy and is not a one-off:** roll back per
   `docs/release/rollback-plan.md` §4 (human owner approves; max 2 attempts).
6. **Re-run after any fix** and attach the four numbers (latency p95, initial JS gzip, LCP,
   CLS) to the incident record.

## Escalation

- Frontend owner: bundle, LCP, CLS regressions.
- Backend owner: API p95 per endpoint, register burst.
- Hosting: host load, disk, CPU throttling, Node version.
- Rollback decider (`docs/release/rollback-plan.md` §5) if it shipped with the release.

## Post-incident follow-ups

- Record: host, Node version, build asset hashes, each metric vs budget, and the fix or
  rollback.
- Follow-ups: make the Lighthouse CI step blocking or at least alerting
  (`alerts-to-add.md`); add real-user monitoring for LCP/CLS and route timing (not present;
  see the `real-user-monitoring` guidance); alert on p95 over NFR from proxy or app metrics;
  keep `reports/perf/summary.md` updated with each round.
