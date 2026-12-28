# API latency report (C2)

Generated: 2026-12-28T00:51:34.813Z by `scripts/perf/latency.ts (autocannon)`.

Machine: AMD Ryzen 5 PRO 5675U with Radeon Graphics (12 logical CPUs), 15 GB RAM, win32 10.0.28000 x64, Node v24.21.0.

Target: local production build: Express API (NODE_ENV=production) on a temp localhost port with a temp seeded SQLite database (IP_MAX_AUTH_PER_WINDOW=100000, HOLD_LIMIT=100).

Budgets (specs/001/spec.md NFR): read endpoints p95 <= 300 ms; hold create, checkout and payment confirm p95 <= 500 ms; measured at 50 concurrent connections. Reads run for 10 s each. The write flow runs 1000 cycles (50 connections x 20 cycles x 4 requests) against 200 fixture users and 2 fixture events x 500 seats inserted into the temp database.

| Endpoint | Budget p95 | Requests | RPS | p50 ms | p95 ms | p99 ms | mean ms | max ms | non-2xx | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `GET /api/health` | <= 300 ms | 127897 | 12788.8 | 3.7 | 4.6 | 6.0 | 3.9 | 29.1 | 0 | PASS |
| `GET /api/events` | <= 300 ms | 26533 | 2412.5 | 19.8 | 27.8 | 29.9 | 20.7 | 45.4 | 0 | PASS |
| `GET /api/events/4bf0011e-27e0-467d-9c1e-dc4beec8cd1e` | <= 300 ms | 23595 | 2360.0 | 20.1 | 26.1 | 30.3 | 21.2 | 52.5 | 0 | PASS |
| `POST /api/holds` | <= 500 ms | 1000 | 199.2 | 65.4 | 93.9 | 100.5 | 66.0 | 105.4 | 0 | PASS |
| `POST /api/holds/:id/checkout` | <= 500 ms | 1000 | 199.2 | 47.5 | 64.8 | 79.5 | 48.6 | 82.6 | 0 | PASS |
| `POST /api/orders/:id/payment-attempts` | (500 ms, info) | 1000 | 199.2 | 51.5 | 78.4 | 82.3 | 54.3 | 85.1 | 0 | INFO (within budget: yes) |
| `POST /api/orders/:id/payment-confirm` | <= 500 ms | 1000 | 199.2 | 70.9 | 96.9 | 101.1 | 71.8 | 104.6 | 0 | PASS |
| `POST /api/auth/register (burst of 50)` | informational | 50 | 3.6 | 6694.4 | 12774.0 | 13308.1 | 6817.5 | 13308.1 | 0 | INFO (not gating) |

Overall: **PASS** (gating scenarios only).

## Notes

- Read scenarios: `GET /api/health`, `GET /api/events`, `GET /api/events/:id` for the first published seeded event, each for the full read duration at 50 keep-alive connections.
- Latency statistics (p50/p95/p99/mean/max) are nearest-rank percentiles over autocannon per-response timings of 2xx responses; non-2xx responses are counted separately (any non-2xx fails a gating scenario). RPS is the mean requests per second reported by autocannon.
- Write flow: per cycle `POST /api/holds` -> `POST /api/holds/:id/checkout` -> `POST /api/orders/:id/payment-attempts` (success test card 4242 4242 4242 4242) -> `POST /api/orders/:id/payment-confirm` (fresh `Idempotency-Key`, amount from the checkout response). Per-endpoint latency is taken from autocannon per-response timings; errors/timeouts columns are totals for the whole flow run.
- Payment attempt is measured as part of the flow and compared with the 500 ms write budget for information only; the gating write endpoints are hold create, checkout and payment confirm (spec NFR list).
- Register burst is informational and does not gate: 50 concurrent unique registrations; bcryptjs cost 12 is synchronous and CPU-bound, so they queue behind each other. Register is not in the spec NFR write list.
- POST /api/auth/register (burst of 50): 50 concurrent unique registrations (one per connection). bcryptjs cost 12 (~250 ms per hash, synchronous) makes this CPU-bound and it is not in the spec NFR write list (hold create, checkout, payment confirm); recorded for the NFR table only.
- Status code distribution per scenario is recorded in `reports/perf/latency.json`.

## Re-run

```
npm run perf:latency
```

Starts a temp production-mode API server on a free port with a temp seeded SQLite database, runs the scenarios, writes `reports/perf/latency.json` + `reports/perf/latency.md`, then stops the server and deletes the temp database. Local numbers vary with machine load and CPU; compare runs on the same machine.
