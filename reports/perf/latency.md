# API latency report (C2)

Generated: 2026-12-28T15:35:31.217Z by `scripts/perf/latency.ts (autocannon)`.

Machine: AMD Ryzen 5 PRO 5675U with Radeon Graphics (12 logical CPUs), 15 GB RAM, win32 10.0.28000 x64, Node v24.21.0.

Target: local production build: Express API (NODE_ENV=production) on a temp localhost port with a temp seeded SQLite database (IP_MAX_AUTH_PER_WINDOW=100000, HOLD_LIMIT=100).

Budgets (specs/001/spec.md NFR): read endpoints p95 <= 300 ms; hold create, checkout and payment confirm p95 <= 500 ms; measured at 50 concurrent connections. Reads run for 10 s each. The write flow runs 1000 cycles (50 connections x 20 cycles x 4 requests) against 200 fixture users and 2 fixture events x 500 seats inserted into the temp database.

| Endpoint | Budget p95 | Requests | RPS | p50 ms | p95 ms | p99 ms | mean ms | max ms | non-2xx | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `GET /api/health` | <= 300 ms | 74404 | 6764.6 | 7.2 | 8.7 | 11.1 | 7.4 | 38.2 | 0 | PASS |
| `GET /api/events` | <= 300 ms | 20284 | 1844.1 | 24.6 | 36.4 | 45.5 | 27.1 | 50.6 | 0 | PASS |
| `GET /api/events/4bf0011e-27e0-467d-9c1e-dc4beec8cd1e` | <= 300 ms | 21442 | 1949.3 | 24.0 | 34.3 | 39.0 | 25.6 | 74.1 | 0 | PASS |
| `POST /api/holds` | <= 500 ms | 1000 | 165.8 | 71.6 | 100.8 | 125.2 | 73.3 | 144.1 | 0 | PASS |
| `POST /api/holds/:id/checkout` | <= 500 ms | 1000 | 165.8 | 50.9 | 72.0 | 84.8 | 52.4 | 87.2 | 0 | PASS |
| `POST /api/orders/:id/payment-attempts` | (500 ms, info) | 1000 | 165.8 | 55.7 | 80.5 | 101.0 | 58.6 | 107.6 | 0 | INFO (within budget: yes) |
| `POST /api/orders/:id/payment-confirm` | <= 500 ms | 1000 | 165.8 | 81.8 | 123.0 | 139.6 | 85.6 | 145.1 | 0 | PASS |
| `POST /api/auth/register (burst of 50)` | informational | 50 | 3.6 | 7014.2 | 13343.8 | 13895.5 | 7124.0 | 13895.5 | 0 | INFO (not gating) |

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
