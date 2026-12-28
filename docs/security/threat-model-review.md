# Threat Model Review — Stage 6 (verify), delta re-review on the final fix-round tree

- Date: 2026-12-28 (UTC). Original review on `b13ce7a`; this revision updates the V-table and
  residual-threat section for the fix-round changes (uncommitted on top of `b13ce7a`):
  SEC-01 `Vary` placement, SEC-03 `cardholder` redaction, SEC-04 admin-caller tests + doc fix,
  SEC-02/09/10 CI fixes, and the new server-inlined `#event-preload` JSON block in `/events/<uuid>`
  HTML + client reader.
- Author: security-engineer (static review + targeted test/probe runs; see security-review §3.1)
- Inputs: `specs/001/threat-model.md` (assets, trust boundaries B1–B4, STRIDE per component,
  abuse cases 1–12, residual risks, §6 verification list V1–V18), plus the implementation under
  `src/api`, `src/web`, `db`, `.github`, and the test suites under `tests/`.
- Legend: **VERIFIED** = code review confirms the control and a named test exists covering it
  (plus runtime evidence where noted); **PARTIAL** = control present but verification coverage
  is incomplete; **GAP** = control missing or failing; **NOT VERIFIABLE STATICALLY** = requires
  runtime execution this stage.

## 1. Verification list V1–V18 (final tree)

| ID | Requirement (threat-model §6) | Status | Evidence | Gaps / notes |
|---|---|---|---|---|
| V1 | Table-driven Supertest from `permission-matrix.md` for all 23 operations × 4 callers | **VERIFIED** (SEC-04 fixed) | `tests/integration/api/permission-matrix.test.ts` covers rows 17–23 × 4 callers; `authz.test.ts` covers `requireAuth`, `requireRole`, `requireOwnerOrAdmin`; module tests cover rows 1–16: `health.test.ts` (1), `register/login.test.ts` (2–5, admin callers in `login.test.ts:160,247`), `events.test.ts` (6–7), `holds.test.ts:568` (row 8 admin caller, new), `orders.test.ts:605` (row 13 admin), `payments.test.ts:1678` (rows 14–16 admin caller, new), `tickets.test.ts`, `admin.test.ts`. `permission-matrix.md:55` now describes the actual layout. New admin-caller tests ran green in my targeted run (2/2). | Minor doc nit only: row 2 is public (no auth branch), so its admin column is "same as guest" without a separate assertion. No runtime gap. |
| V2 | IDOR: other student gets 403 without data on every owner-scoped resource | **VERIFIED** | `holds.test.ts` @R21; `orders.test.ts` @R35 (+ admin 200 at `:605`); `payments.test.ts` @R32; `tickets.test.ts` @R35; `permission-matrix.test.ts` rows 9,10,11,13,18; new admin-caller test asserts admin confirm creates tickets owned by the order owner (`payments.test.ts:1678`). | — |
| V3 | 10 seats × 110 parallel users: exactly one 201 per seat, 109×409, zero 5xx, invariants clean | **VERIFIED** | `tests/integration/api/concurrency.test.ts` headline batch + overlapping multi-seat all-or-nothing + new §5 items (12 users race for two seats; 20 parallel distinct-key confirms → one paid order/one ticket per seat; same Idempotency-Key ×20 parallel → identical body; batch p95 informational). No prior assertion removed (diff checked). Final-tree run: concurrency 6/6 tests pass × 3 sequential runs, and the full Vitest suite 54 files / 699 tests passes twice (`reports/test-matrix.md` §1, 2026-12-28 ~15:38Z–15:41Z). | — |
| V4 | Direct SQL second active claim rejected by `ux_active_claim` UNIQUE | **VERIFIED** | `concurrency.test.ts` direct second active claim → `SEAT_UNAVAILABLE`; `tests/integration/db/schema.test.ts`; `db/schema.sql` partial unique index; `connection.ts` `mapSqliteError`. | — |
| V5 | Register with `role: admin` rejected; no API path creates/promotes admin | **VERIFIED** | `tests/integration/auth/register.test.ts` unknown fields (`role`, `isAdmin`) → 400, never escalate; `registerUser` hard-codes `'student'`; schema CHECK; no admin user endpoints. | — |
| V6 | 5 failed logins lock email → 429 even with correct password; 21st IP auth attempt → 429 + `Retry-After` | **VERIFIED** | `tests/integration/auth/rate-limit.test.ts`; `src/api/middleware/rate-limit.ts`. | — |
| V7 | CSRF: Origin/Referer + double-submit token; login/register Origin-checked; enforced before auth | **VERIFIED** | `tests/integration/auth/csrf.test.ts`; `security.test.ts` CSRF test; `permission-matrix.test.ts` admin CSRF; `middleware/csrf.ts`. New `GET`-only preload path adds no CSRF-relevant mutation endpoint (lazy-expiry write is system-driven, same as public `GET /api/events/:id`). | — |
| V8 | Session cookie flags; new token per login; logout invalidates; idle + absolute expiry | **VERIFIED** | `login.test.ts`, `register.test.ts`, `session.test.ts`, `lib.test.ts`. Fix-round `security.test.ts` header/cookie assertions unchanged (`expectSecurityHeaders` lines 61–84 intact). | — |
| V9 | Payment: replay same key → original 200; same key different payload → 422; new key on terminal → original state; amount mismatch → 422; expired hold → 409 `HOLD_EXPIRED` | **VERIFIED** | `payments.test.ts` @R25–@R31; `unit/api/idempotency.test.ts`; new concurrency confirm-race test asserts the documented contract (same key ×20 → identical body; new key on paid/refunded order → 200 current state, not 409), consistent with `payments.test.ts`. | — |
| V10 | Card data never stored or logged; bundle scan for server-only names | **VERIFIED** (SEC-03 fixed) | `payments.test.ts` never-stores-or-logs test; `security.test.ts:285-361` now asserts `cardholderName` is `[REDACTED]` and the PII sample is absent from every log line; `lib.test.ts:53-118` covers `cardholderName`/`card_holder`/`cardholder_name` in objects, messages and string values; `logger.ts:25-30`; DB stores only `last4`; `src/web/dist` scan 0 findings (`reports/perf/size.json`, 24 files; my re-grep clean); logger tests passed in my run (58/58). | Logger redaction remains deny-list based (residual). |
| V11 | Security headers on every response (200/4xx/500/304) | **VERIFIED** (SEC-01 fixed) | `security.test.ts` header test unchanged (CSP exact, nosniff, DENY, Referrer-Policy, Permissions-Policy, no-store on `/api`, HSTS prod-only); `app.ts:174-188` emits `Vary: Accept-Encoding` on 304 and every compressible-MIME response before the 206/pre-encoded/Range/no-transform/HEAD/size bail-outs; `compression.test.ts:330,337,368,392,400`; new `spa-preload.test.ts:139-188` asserts CSP/nosniff/HSTS/no `x-powered-by`/Vary/ETag/`no-cache` on the injected HTML (passed in my run); my raw-HTTP probe confirmed 304 keeps CSP, `no-cache`, `Vary` for gzip/identity and HEAD matches ETag. | Non-compressible types correctly get no Vary (`compression.test.ts:330`). |
| V12 | Error envelope on 100% of error responses; 500 never leaks stack/paths | **VERIFIED** | `security.test.ts` envelope test; `health.test.ts`; unknown `/api/*` JSON 404; malformed JSON → 400; `errors.ts`. New preload path catches load/inject failures and falls back to the plain SPA shell (`app.ts:419-424`), so it cannot turn a DB error into a 500 or leak a stack. Probe: `POST /events/<uuid>` → JSON 403 envelope; unknown/malformed paths → 200 shell. | — |
| V13 | Admin seed idempotent; refuses missing/weak/placeholder; never prints password/hash; no admin via API | **VERIFIED** | `tests/integration/db/seed.test.ts` @R37; `db/seed.ts`. | — |
| V14 | Event edit/cancel invariants: no seat removal/relabel, paid orders keep snapshotted totals, cancel releases holds, refunds paid orders/tickets, idempotent | **VERIFIED** | `admin.test.ts` @R39/@R40; `tickets.test.ts` @R36; `invariants.test.ts`. | — |
| V15 | Env TTL/limit overrides honoured | **VERIFIED** | `unit/api/lib.test.ts`; `holds.test.ts`; `payments.test.ts`; `session.test.ts`; `rate-limit.test.ts`; `config.ts`. | — |
| V16 | axe: 0 critical/serious violations on all routes/states; keyboard journeys | **VERIFIED** (runtime, final tree) | `reports/e2e/run-summary.json` generated 2026-12-28T15:50:59Z (started 15:49:11Z) **on the final tree**: 29/29 E2E passed, 0 failed/skipped/flaky, 118.9 s, Chromium; `reports/e2e/axe-summary.json`: 25 scans, 0 serious/critical, 0 moderate/minor; keyboard/Persian-RTL/reduced-motion specs included. | Caveats recorded, not waived: 26 axe "incomplete" (needs-review) items across 24 of 25 scans **not adjudicated**; manual screen-reader pass **not done**; firefox-smoke/webkit-smoke skipped (opt-in, not run). The earlier 13:49:39Z run on `b13ce7a` is superseded. Lighthouse A11y = 100 on all four routes (`reports/perf/lighthouse/summary.json`, 15:33Z, final tree). |
| V17 | Initial JS ≤250 KB gz; Lighthouse mobile targets; `npm audit --omit=dev` 0 high/critical | **VERIFIED** | Audit clause: re-run by me on the final tree — prod 83 deps 0 advisories, all 371 deps 0 advisories (`reports/security/npm-audit-prod.json`). Size: `reports/perf/size.json` (15:34:26Z, final tree) initial JS 129.1 KB gz (51.6% of 250 KB), dist secret scan 24 files 0 findings. Lighthouse: `reports/perf/lighthouse/summary.json` (15:33:43Z, final tree) `pass: true`; all four routes Performance 100 / A11y 100 / CLS 0; event-detail LCP 760 ms, home 765 ms, login 759 ms, register 756 ms (all ≤ 2500 ms). CI `verify` runs `npm run size` and (new, SEC-10) `node --test scripts/perf/check-size.test.mjs`; `audit` is its own blocking job (SEC-09). | Lighthouse CI job remains `continue-on-error: true` (`ci.yml:181`) — recorded non-blocking decision; release evidence is the current-tree summary above. Lighthouse run is 1 run per route, simulated throttling. |
| V18 | Invariant SQL I1–I5 zero violations after E2E + concurrency | **VERIFIED** (runtime, final tree) | `reports/e2e/invariants.json` generated 2026-12-28T15:50:59Z **on the final tree** (teardown of the final-tree E2E run): `allClean: true`, `totalViolations: 0` for default + short DBs; `tests/integration/api/invariants.test.ts` proves each invariant/CLI path; `tests/integration/db/invariants.test.ts`; concurrency suite 6/6 × 3 runs on the final tree. | Same caveats as V16 (26 axe incomplete not adjudicated, no manual screen-reader pass, Firefox/WebKit not run — none affect invariants). The earlier 13:49:39Z run on `b13ce7a` is superseded. |

### Counts (final tree)

- VERIFIED: **18** — V1–V15 and V17 on final-tree code/tests/artifacts (V1, V10, V11 re-verified
  after the fix round; V17 audit+size+Lighthouse on the final tree); V16 and V18 verified against
  the final-tree runtime evidence generated 2026-12-28T15:50:59Z (E2E 29/29, axe 0 serious/
  critical, invariants `allClean: true`), alongside the final-tree Vitest 54 files / 699 tests ×2,
  concurrency 6/6 ×3, `reports/test-matrix.md`.
- PARTIAL: **0** (was 2: V1, V17)
- GAP: **0**
- NOT VERIFIABLE STATICALLY: **0** (was 2: V16, V18)
- Caveats carried (not waived; none is a failed verification item): 26 axe "incomplete"
  (needs-review) items not adjudicated; **no manual screen-reader pass**; **Firefox and WebKit
  smoke projects not run** (opt-in `E2E_SMOKE=1`); Lighthouse is 1 run per route; the earlier
  13:49:39Z run on `b13ce7a` is superseded.

### V10 note on cardholder name (updated)

Spec R24/R47 requires PAN, expiry and CVV never persisted or logged; cardholder name is PII.
`server.ts`/`errorHandler` paths are unchanged; the fix round added `cardholder` to
`SENSITIVE_KEY_RE` and `card[_-]?holder(?:[_-]?name)?` to `STRING_KEY_NAMES` (`logger.ts:25-30`),
and the test expectation was flipped from "preserved" to "`[REDACTED]`" (`security.test.ts:357`).
SEC-03 is closed; the deny-list limitation remains a residual (new sensitive field names must be
added to the list).

## 2. Threats in the model not (fully) mitigated

### 2.1 Residual risks carried from the threat model (accepted, still present)

| Threat-model residual | Status in code | Adjudication |
|---|---|---|
| Multi-account seat squatting (per-account hold limit only) | `HOLD_LIMIT` per user in `holds/service.ts`; no device/identity binding | Accepted for scope; no new mitigation possible without verified identity |
| Single admin account without MFA | Admin only via seed CLI; login rate-limited and locked; session cookie + CSRF | Accepted; recommend per-admin accounts + MFA post-release (SEC-12) |
| Deny-list logger redaction | `SENSITIVE_KEY_RE` / `STRING_KEY_NAMES` (`logger.ts:25-30`) now include cardholder variants | Accepted residual; SEC-03 fixed; any new sensitive field must be added to the list |
| Simulated gateway derives outcome from stored `last4` | `gateway.ts` `classifyStoredLast4`, ADR 0004; tested | Accepted for a simulated gateway only; must not ship against a real PSP (SEC-11) |
| SQLite single-writer / `SQLITE_BUSY` under load | WAL, `busy_timeout=5000`, `BEGIN IMMEDIATE`, `mapSqliteError` → retryable `INTERNAL_ERROR` | Accepted (ADR 0002). Note: public `GET /api/events/:id` and now `GET /events/<uuid>` HTML both run the lazy-expiry write transaction per valid-UUID request (pre-existing; O-2 in security-review §9.6) |
| `TRUST_PROXY` / `req.ip` behind proxy | Default `false`; hop count accepted; ADR 0003 flags G6 | Operational: set exact hop count behind trusted proxy (SEC-07) |
| No rate limit on non-auth writes (or public reads) | Only `HOLD_LIMIT` and seat bounds | Accepted residual (SEC-06) |
| No alerting/monitoring | JSON logs only | Accepted residual; out of scope for this stage |
| **NEW — inline event preload JSON in `/events/<uuid>` HTML** | Public published-event data only (`getEventDetail`, same fields as `GET /api/events/:id`, no user/session/cookie data); JSON escaped (`<`, `>`, `&`, U+2028/9 → `\uXXXX`), `data-event-id` attribute-escaped and UUID-validated; non-executable `application/json` block under unchanged strict CSP; `Vary: Accept-Encoding`, `Cache-Control: no-cache`, weak ETag on injected body; load/inject failures fall back to the plain shell; draft/cancelled/unknown ids return the byte-identical shell | Residual: the client reader's validation is structural (`id === data-event-id`, `title` string, `seats` array) and trusts same-origin HTML integrity; if an XSS ever allowed writing the HTML the preload would be an additional data source, but React escaping and strict CSP already prevent that. Accepted; no change required (O-1). |
| **NEW — event data reflected into HTML is admin-controlled** | Same stored-text threat as abuse case 7 (XSS via event text): admin-only write, strict zod schemas + DB length checks, escaping verified by probe/test, CSP blocks inline script | Accepted; covered by abuse case 7 controls + `spa-preload.test.ts:213` and my probe |

### 2.2 Newly identified gaps / weaknesses (not in the original threat model) — fix-round status

| Item | Severity | Status on final tree |
|---|---|---|
| 304 responses / compressible responses omitted `Vary: Accept-Encoding` (caching hygiene; no private data exposed) | Low | **SEC-01 Fixed** (`app.ts:174-188`; `compression.test.ts:330,337,368,392,400`; probe) |
| GitHub Actions pinned to mutable `@v4` tags | Low | **SEC-02 Fixed** (all 12 `uses:` at 40-hex SHAs, verified against upstream tag objects via GitHub API) |
| `cardholderName` not redacted by logger | Low | **SEC-03 Fixed** (`logger.ts:25-30`; `security.test.ts:285-361`, `lib.test.ts:53-118`) |
| Admin-caller column for rows 8/14/15/16 not explicitly tested; permission-matrix doc claim inaccurate | Low | **SEC-04 Fixed** (`holds.test.ts:568`, `payments.test.ts:1678`, `permission-matrix.md:55`) |
| CI `e2e` depends on `verify` incl. blocking audit | Info | **SEC-09 Fixed** (audit split into its own blocking `audit` job; `e2e` needs `verify` only) |
| `check-size.test.mjs` not run in CI | Info | **SEC-10 Fixed** (`ci.yml:61-64`) |
| Demo student credential hard-coded (non-production only) | Info | SEC-08 accepted (operational note) |
| bcrypt 72-byte truncation vs 128-char schema max | Info | SEC-05 accepted (optional hardening) |
| Inline event preload JSON (new attack surface this round) | Info (observation) | Reviewed in `security-review.md` §9 — no breakout, no auth data, headers/caching correct, safe client parsing, safe fallbacks; no new finding (O-1..O-3) |

### 2.3 Threat-model items confirmed mitigated (spot check of abuse cases)

- Forced browsing to admin API as student/guest → 401/403 (V1; admin callers rows 8/14/15/16 now tested).
- IDOR on holds/orders/payments/tickets → 403/404 with no data (V2).
- Double-booking / seat race / hold race → conditional UPDATE + `ux_active_claim` + `BEGIN IMMEDIATE` (V3/V4).
- Credential stuffing / brute force / user enumeration → identical 401 + dummy hash + email/IP DB rate limits (V6).
- CSRF on state-changing routes (including admin and payment confirm) → Origin/Referer + double-submit token, enforced before auth (V7).
- Session theft via JS or fixation → HttpOnly sid, rotated opaque tokens, server-side sessions, expiry, logout invalidation (V8).
- Payment replay / tampering / amount manipulation / expired hold → idempotency hash, server-side amount, hold expiry (V9).
- Card data leakage → last4 only, redaction now includes cardholder name, bundle scan (V10).
- Header/XSS/clickjacking → strict CSP, nosniff, DENY, frame-ancestors none, no inline executable script; preload data block escaped and non-executable; Vary on 304 (V11).
- Error leakage → generic 500 envelope, no stack/paths; preload failures degrade to the plain shell (V12).
- Admin bootstrapping → seed-only, weak/placeholder refusal, no promote (V13).
- Event cancel/refund integrity → transactional cancel, refunds, invariants (V14).
- XSS via event text reaching the new HTML sink → escaping verified on all fields by test and probe (§9.2); CSP unchanged.

## 3. Verdict

On the final fix-round tree: **18/18 verification items VERIFIED** (all 18 now rest on
final-tree code/tests/artifacts, including the 15:50:59Z final-tree E2E/axe/invariants run),
0 PARTIAL, 0 GAP, 0 unverifiable statically. Caveats recorded, not waived: 26 axe "incomplete"
items not adjudicated, no manual screen-reader pass, Firefox/WebKit smoke not run. All four Low
findings from the original review (SEC-01..SEC-04) are fixed and
retested; the CI items SEC-02 (Low) and SEC-09/SEC-10 (Info) are fixed; the new server-inlined event preload attack
surface was reviewed and probed with no new finding (SEC-13+ none). Combined with zero
Critical/High findings, G5 recommendation is **SIGN OFF WITH CONDITIONS** as stated in
`docs/security/security-review.md` §8 (condition 1, final-tree runtime evidence, is MET).
