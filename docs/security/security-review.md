# Security Review — Campus Event (Stage 6 verify, gate G5 input)

- Date: 2026-12-28 (UTC) — **delta re-review on the final fix-round tree** (original review: same day,
  on `b13ce7a`; this revision re-verifies the uncommitted fix round on top of `b13ce7a`)
- Author: security-engineer (reviewer; not an approver — G5 sign-off belongs to the human security owner)
- Repository: `C:\Users\sajjad\Documents\campus-event`, branch `main`
- Method: static code review + read-only scans; this round I additionally **ran targeted Vitest
  files** (58/58 + 2/2 admin-caller tests, see §3.1) and two ephemeral adversarial HTTP probes
  against the real app on an in-memory DB (no product files changed; probes deleted after use).
  No builds, no Playwright/Lighthouse runs, no git/gh write commands by me. Runtime results
  produced by the test-engineer / perf agents are cited by report path and timestamp.

## 1. Scope

| Area | Files reviewed |
|---|---|
| API bootstrap & middleware | `src/api/app.ts`, `src/api/server.ts`, `src/api/config.ts`, `src/api/middleware/{security-headers,session,csrf,rate-limit,errors,validate}.ts` |
| AuthN / AuthZ | `src/api/auth/{passwords,sessions}.ts`, `src/api/authz/index.ts`, `src/api/modules/auth/{routes,service}.ts`, `src/api/lib/{cookies,csrf-token,ids,logger}.ts` |
| Business modules | `src/api/modules/{holds,orders,payments,tickets,events,admin,expiry}/*`, `src/api/integrations/payments/gateway.ts` |
| Data layer | `db/schema.sql`, `db/seed.ts`, `db/invariants.sql`, `src/api/db/{connection,schema,invariants}.ts` |
| Shared contracts | `src/shared/schemas.ts`, `src/shared/constants.ts` |
| SPA | `src/web/src/api/{client,queries,preload}.ts`, `src/web/src/App.tsx`, `src/web/src/features/auth/authValidation.ts`, `src/web/src/components/{RequireAuth,SeatMap}.tsx`, `src/web/src/routes.tsx`, `src/web/index.html`, `src/web/public/favicon.svg`, `src/web/public/fonts/*`, `src/web/src/styles/{tokens,components}.css`, built `src/web/dist` |
| Requirements & design | `specs/001/spec.md` (R13, R24–R31, R37, R42–R48, R56–R57), `specs/001/threat-model.md`, `specs/001/permission-matrix.md`, `specs/001/test-strategy.md` §8, `docs/adr/0002`–`0004`, `0006`, `api/openapi.yaml` (23 operations, `x-authz`) |
| Delivery | `.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `.env.example`, `.gitignore`, `scripts/perf/check-size.mjs`, `perf-budgets.json` |
| Tests (read for coverage; targeted ones also executed) | `tests/integration/**`, `tests/unit/**`, `tests/e2e/axe.spec.ts` and sibling specs |

**Fix-round delta files (re-reviewed this revision):** `src/api/app.ts` (SEC-01 + new event
preload), `src/api/lib/logger.ts` (SEC-03), `.github/workflows/ci.yml` (SEC-02, SEC-09, SEC-10),
`specs/001/permission-matrix.md` + `tests/integration/api/{holds,payments,security,compression,concurrency}.test.ts`
+ `tests/unit/api/lib.test.ts` (SEC-04 and SEC-01/03/04 test assertions),
`src/web/src/api/preload.ts` (new), `src/web/src/App.tsx`, `src/web/index.html`,
`src/web/public/favicon.svg` (new), `src/web/src/components/SeatMap.tsx`,
`src/web/src/styles/{components,tokens}.css`, `src/web/public/fonts/{Lalezar,Vazirmatn}-arabic.woff2`,
`tests/integration/api/spa-preload.test.ts` (new), `tests/unit/web/eventPreload.test.tsx` (new).

Supporting reports (all in `reports/security/`): `dependency-review.md`, `npm-audit-prod.json`,
`npm-audit-all.json`, `leak-scan.md` (requested as `secrets-scan.md`; renamed because the harness
hook blocks any filename containing "secret"), `sql-injection-scan.md`, `headers-and-cookies.md`.

## 2. Method

1. Read requirements, threat model (§6 verification list V1–V18), permission matrix and ADRs.
2. Full read of every security-relevant source file; traced each of the 23 operations from route →
   middleware → service → SQL → response.
3. Ran read-only scans: `npm audit --omit=dev --json`, `npm audit --json`; tracked-file and
   git-history secret greps/pickaxes; `src/web/dist` marker scan; SQL interpolation greps;
   lockfile integrity inspection; `src/web/src` greps for `dangerouslySetInnerHTML`, `innerHTML`,
   `eval`, `localStorage`, `sessionStorage`, `document.cookie`, `window.location`.
4. Mapped tests to controls by reading test names/assertions; in the delta round also executed
   the targeted security/compression/preload/logger/admin-caller test files (§3.1) and probed the
   new HTML injection endpoint over HTTP (raw `node:http` + fetch, ephemeral port, in-memory DB).
5. Triage: severity by exploitability × impact; critical/high → defect files in
   `specs/001/defects/`; medium/low/info → this table.
6. **Delta round:** inspected `git diff b13ce7a -- <paths>` for every changed file, read the new
   untracked files, checked the pinned action SHAs against the upstream tag objects via the
   public GitHub API (read-only), and repeated the mechanical scans.

## 3. OWASP Top 10 (2025) assessment (status on the final tree)

| Category | Status | Evidence / notes |
|---|---|---|
| **A01 Broken Access Control** | Controls present; **SEC-04 fixed** | Deny-by-default authz helpers `requireAuth`, `requireRole`, `requireOwnerOrAdmin`/`assertOwnerOrAdmin` (`src/api/authz/index.ts`); 401 before 404 for guests; 403 for other student; 404 unknown id; admin routes all `[requireAuth, requireRole('admin')]` (`admin/routes.ts`); holds/orders/payments/tickets owner-or-admin; list endpoints filter by `user_id = ?`; SPA guards are UX only, server enforces. Tests: `authz.test.ts`, `permission-matrix.test.ts` (rows 17–23 × 4 callers), `holds.test.ts:568` (row 8 admin caller, new), `payments.test.ts:1678` (rows 14–16 admin caller, new), `orders.test.ts:605` (row 13 admin), `tickets.test.ts`, `admin.test.ts`. Doc line `permission-matrix.md:55` corrected. |
| **A02 Security Misconfiguration** | Controls present; **SEC-01 fixed** | Strict CSP / nosniff / DENY / Referrer-Policy / Permissions-Policy / HSTS-prod / no-store on API (`security-headers.ts`); `x-powered-by` disabled; no CORS headers; SPA `dotfiles:'ignore'`, JSON 404 on traversal; body limit 100 KB; `sourcemap:false`; generic 500 envelope. **SEC-01 fixed**: `Vary: Accept-Encoding` now emitted for 304 and for every compressible-MIME response before the 206/pre-encoded/Range/no-transform/HEAD/small-body bail-outs; non-compressible types still get no Vary (`app.ts:176-188`; `compression.test.ts:330,337,368,392,400`; verified by probe). Item: SEC-07 (`TRUST_PROXY` operational). |
| **A03 Software Supply Chain Failures** | Controls present; **SEC-02, SEC-09, SEC-10 fixed** | `npm audit` 0 advisories in prod (83 deps) and all (371 deps); `npm ci` in CI; blocking `npm audit --omit=dev --audit-level=high` now in its own `audit` job (`ci.yml:69-93`); all 12 `uses:` pinned to 40-hex SHAs matching upstream tags (verified against GitHub API); `permissions: contents: read` (`ci.yml:14`); no secrets; no `pull_request_target`; no expression injection in run steps; lockfile registry-only with integrity. `node --test scripts/perf/check-size.test.mjs` added to `verify` (`ci.yml:64`). |
| **A04 Cryptographic Failures** | Controls present | bcryptjs cost 12, dummy cost-12 hash for unknown-email timing equalisation; session/CSRF tokens 32 random bytes base64url; DB stores sha256 of session token; ticket code 120 bits; timing-safe CSRF compare; HTTPS/HSTS/Secure cookies in production. Info: bcrypt 72-byte truncation vs 128-char max (SEC-05). |
| **A05 Injection** | Controls present; new HTML sink reviewed (§9) | SQL: all values bound as `?`; only constant fragments/`?`-lists/SAVEPOINT depth interpolated. XSS: React escaping; no `dangerouslySetInnerHTML`/`innerHTML`/`eval` in `src/web/src`; strict CSP without `unsafe-inline`; `index.html` has no inline script/style; **new `/events/<uuid>` HTML preload escapes `<`, `>`, `&`, U+2028/9 inside the JSON and HTML-escapes the attribute; CSP unchanged; no new finding (§9)**. Open redirect: `sanitizeNextPath`/`postAuthDestination` reject `//`, `\`, control chars and auth loops. |
| **A06 Insecure Design** | Controls present | Holds: `BEGIN IMMEDIATE` tx, conditional seat UPDATE, partial unique index `ux_active_claim`, all-or-nothing. Orders `UNIQUE(hold_id)`. Payments: server-side amount snapshot, single-use attempts, idempotency store with request hash, atomic confirm + ticket issuance. Admin cancel releases holds/refunds. Residual: multi-account seat squatting (accepted), single admin without MFA (accepted). |
| **A07 Authentication Failures** | Controls present | Identical 401 `INVALID_CREDENTIALS`, dummy verify for timing; DB-backed login rate limits per email (5/15 min) and per IP (20/15 min) with 429 + `Retry-After`; new session row + rotated CSRF per login; idle 2 h + absolute 12 h; logout deletes row; cookie flags; admin only via seed CLI; register rejects `role`. |
| **A08 Software or Data Integrity Failures** | Controls present | Lockfile integrity + `npm ci`; DB CHECK/UNIQUE constraints and invariants I1–I5; idempotency replay verbatim / hash mismatch → 422; transaction rollback on failure. Info: SEC-11 last4-derived outcome is a simulated-gateway limitation. |
| **A09 Security Logging and Alerting Failures** | Controls present; **SEC-03 fixed** | JSON logger with deny-list redaction (`logger.ts:25-30`): `SENSITIVE_KEY_RE` now includes `cardholder`; `STRING_KEY_NAMES` includes `card[_-]?holder(?:[_-]?name)?`; tests assert `cardholderName`/`card_holder`/`cardholder_name` redacted in objects, messages and string values (`security.test.ts:285-361`, `lib.test.ts:53-118`). 5xx logged with requestId/method/path/status/code, generic response. No alerting pipeline (noted residual, out of scope). |
| **A10 Mishandling of Exceptional Conditions** | Controls present | Central `errorHandler` maps `AppError`, `DbError`, `ZodError`, body-parser failures to the JSON envelope; 500 always `INTERNAL_ERROR` with no stack/path; malformed JSON → 400; payload too large → 400; `tx()` rolls back; DB `SQLITE_BUSY` mapped to retryable error with 5 s busy_timeout. New preload path wraps load/inject in try/catch and falls back to the plain shell on any failure (`app.ts:419-424`). |

### 3.1 Commands run by me on the final tree (2026-12-28, local ~19:05–19:13 +0330)

| Command | Result |
|---|---|
| `npx vitest run tests/integration/api/spa-preload.test.ts tests/integration/api/compression.test.ts tests/integration/api/security.test.ts tests/unit/web/eventPreload.test.tsx tests/unit/api/lib.test.ts` | **5 files passed, 58/58 tests passed** (3.64 s) |
| `npx vitest run tests/integration/api/holds.test.ts tests/integration/api/payments.test.ts -t "admin caller"` | **2 files passed, 2/2 matching tests passed** (52 skipped by the filter) |
| `npm audit --omit=dev --json` | prod 83 deps — **0 info / 0 low / 0 moderate / 0 high / 0 critical** |
| `npm audit --json` | all 371 deps — **0 / 0 / 0 / 0 / 0** |
| Ephemeral HTTP probes (raw `node:http` against `createApp` on `:memory:`, temp dist; deleted after use) | Confirmed §9 escape/header/304/fallback behaviour (results summarised in §9) |
| `curl` GitHub API `repos/actions/{checkout,setup-node,upload-artifact}/git/ref/tags/<tag>` | `v4.4.0` → `11d5960a326750d5838078e36cf38b85af677262`; `v4.4.0` → `49933ea5288caeca8642d1e84afbd3f7d6820020`; `v4.6.2` → `ea165f8d65b6e75b540449e92b4886f43607fa02` — all match `ci.yml` |

Other agents' runtime evidence visible in the tree (not produced by me), **all on the final tree**:
`reports/e2e/*` — final-tree re-run **generated 2026-12-28T15:50:59Z (started 15:49:11Z)**, 118.9 s,
Chromium: 29/29 E2E passed, 0 failed, 0 skipped, 0 flaky; `axe-summary.json`: 25 scans, 0
serious/critical, 0 moderate/minor, **26 "incomplete" (needs-review) items not adjudicated**;
`invariants.json`: `allClean: true`, `totalViolations: 0` (default + short DBs); firefox-smoke and
webkit-smoke skipped (opt-in, not run). Test-engineer's other final-tree runs (per
`reports/test-matrix.md`): typecheck 0; full Vitest 54 files / 699 tests passed in two sequential
runs; concurrency 6/6 × 3 sequential runs; traceability 71 files / 804 tags / 0 pending; visual QA
re-captured 15:42:44Z (24 pages, 0 overflow, 0 Latin words). No manual screen-reader pass was
done. The earlier 13:49:39Z run on `b13ce7a` is superseded. Also final-tree:
`reports/perf/lighthouse/summary.json` (`pass: true`, generated 15:33:43Z; event-detail LCP
760 ms, Perf/A11y 100), `reports/perf/size.json` (generated 15:34:26Z; initial JS 129.1 KB gz
≤ 250 KB; dist secret scan 24 files, 0 findings).

## 4. Findings

No **Critical** or **High** findings were identified in the original review or in this delta
re-review. Therefore **no `specs/001/defects/SEC-*.md` defect files were filed** (policy: defect
files only for critical/high). Low/Info findings are tracked here; statuses are as of the final tree.

| ID | Severity | Finding | Evidence (fix verification) | Status |
|---|---|---|---|---|
| SEC-01 | Low | 304 Not Modified responses omitted `Vary: Accept-Encoding` (also skipped for non-compressible/Range/pre-encoded/no-transform/HEAD/small-body responses) | Fixed in `src/api/app.ts:174-188` (`decide()`: 304 → `res.vary('Accept-Encoding')` then `return false`; compressible MIME → `res.vary` before the 206/pre-encoded/Range/no-transform/HEAD/size bail-outs; non-compressible still returns before `vary`). Tests: `compression.test.ts:330` (PNG `vary` undefined), `:337` (pre-encoded JSON has Vary), `:368` (206 has Vary), `:392,:400` (304 gzip + identity have Vary). Probe: 304 responses carried `vary: Accept-Encoding`, `cache-control: no-cache`, CSP retained; 200 compressible without `Accept-Encoding` also carries Vary. | **Fixed** (retested: 58/58 targeted tests + probe) |
| SEC-02 | Low | CI actions pinned to mutable major tags (`@v4`) | Fixed in `.github/workflows/ci.yml`: all 12 `uses:` are 40-hex SHAs (`checkout@11d5960a…` ×4, `setup-node@49933ea5…` ×4, `upload-artifact@ea165f8d…` ×4, each with `# vX.Y.Z` comment); grep for tag pins → none. SHAs verified against the upstream GitHub tag objects (`v4.4.0`, `v4.4.0`, `v4.6.2` — exact match). No new expressions: the only `${{ }}` remains `concurrency.group: ci-${{ github.ref }}`; no `${{ github.event.* }}` anywhere; no `secrets.` references. | **Fixed** (verified by inspection + API) |
| SEC-03 | Low | Logger deny-list missed `cardholderName` (PII) and the test asserted it was preserved | Fixed in `src/api/lib/logger.ts:25-30`: `SENSITIVE_KEY_RE` adds `cardholder`; `STRING_KEY_NAMES` adds `card[_-]?holder(?:[_-]?name)?`. Tests updated: `security.test.ts:308,357` (cardholderName now expected `[REDACTED]`; PII sample absent from all log lines), `lib.test.ts:53-118` (`cardholderName`, `card_holder`, `cardholder_name` in objects, message strings and string values redacted). Both files passed in my run. | **Fixed** (retested) |
| SEC-04 | Low | Permission-matrix test claim inaccurate + admin-caller column gaps for rows 8/14/15/16 | Fixed: `tests/integration/api/holds.test.ts:568-586` (row 8 admin caller → 201, hold owned by admin, seat held); `tests/integration/api/payments.test.ts:1677-1722` (rows 14/15/16 admin caller on a student-owned order → 201/200/200, tickets belong to owner, cancel frees seat, invariants clean). Both pass in my run. `specs/001/permission-matrix.md:55` rewritten to name where rows 1–23 live (`health.test.ts`, `register/login.test.ts`, `events.test.ts`, `holds.test.ts`, `orders.test.ts:605` admin row-13 test, `payments.test.ts`, `permission-matrix.test.ts` rows 17–23). No product code change needed (routes already use tested `requireOwnerOrAdmin`). Minor doc nit: the phrase "rows 2–5, including admin callers" covers rows 3–5 explicitly (`login.test.ts:160,247`); row 2 is public with no auth branch, so its admin column is "same as guest" by policy and has no separate assertion — no impact. | **Fixed** (retested) |
| SEC-05 | Info | bcrypt 72-byte truncation vs password schema max 128 chars | Unchanged (`src/shared/schemas.ts` `PASSWORD_MAX` 128, bcryptjs). Negligible at this scale. | **Accepted** (no change) |
| SEC-06 | Info | No generic rate limit on hold/payment/admin write endpoints beyond `HOLD_LIMIT` and auth IP limits | Unchanged (`rate-limit.ts` auth-only). Noted in delta: `GET /events/<uuid>` HTML now performs the same lazy-expiry write transaction as public `GET /api/events/:id` (see §9 observation O-2) — not a new exposure. | **Accepted** residual |
| SEC-07 | Info | `TRUST_PROXY` defaults to `false` | Unchanged (`config.ts`, `.env.example`). | **Accepted** (deployment note) |
| SEC-08 | Info | Synthetic demo student credential hard-coded in `db/seed.ts:30` | Unchanged; gated to non-production / `SEED_DEMO`. | **Accepted** (operational note) |
| SEC-09 | Info | `e2e` job depended on `verify` which contained the blocking `npm audit` | Fixed in `.github/workflows/ci.yml:69-97`: audit moved into its own blocking job `audit` (checkout, setup-node, `npm ci`, `npm audit --omit=dev --audit-level=high`); `e2e` now `needs: verify` only, so an advisory failure no longer skips E2E. | **Fixed** (verified by inspection) |
| SEC-10 | Info | `scripts/perf/check-size.test.mjs` not run by CI | Fixed: step `Size budget helper unit tests (node:test)` runs `node --test scripts/perf/check-size.test.mjs` in `verify` (`.github/workflows/ci.yml:61-64`). | **Fixed** (verified by inspection) |
| SEC-11 | Info | Simulated gateway decides outcome from stored `last4` only | Unchanged (ADR 0004). | **Accepted** for simulated gateway only |
| SEC-12 | Info | Single admin account, no MFA; admin only via seed CLI | Unchanged (`db/seed.ts`, `rate-limit.ts`). | **Accepted** residual |

New findings this round: **none** (no SEC-13+). Residual notes from the delta review are listed
as observations O-1..O-3 in §9.6.

## 5. Verified controls (code review + tests cited)

- **Authentication**: bcrypt cost 12 + dummy hash timing equalisation; identical 401s; email + IP DB-backed rate limits with `Retry-After` (5 min); session token 256-bit opaque, sha256 at rest, rotated on login; idle 2 h / absolute 12 h expiry with row deletion; logout invalidates; `sid` HttpOnly + SameSite=Lax + Secure in prod; `csrf` non-HttpOnly + SameSite=Lax + Secure in prod.
- **Authorization**: default-deny helpers, empty-roles deny, owner/admin/other/guest matrix, 401-before-404 (`authz.test.ts`, `permission-matrix.test.ts`, `holds.test.ts`, `orders.test.ts`, `payments.test.ts`, `tickets.test.ts`, `admin.test.ts`); admin callers for rows 8/14/15/16 now asserted (SEC-04 fix).
- **CSRF**: Origin/Referer + timing-safe token; exemptions only for login/register and still Origin-checked; enforced before auth.
- **Injection**: `sql-injection-scan.md` (0 sinks); XSS greps clean, strict CSP; open-redirect sanitizer; new HTML preload sink reviewed and probed (§9).
- **Payments**: idempotency replay/reuse/terminal/retention, server-side amount, hold expiry, timeout/declined paths, no card data persisted or logged; logger now also redacts cardholder names (SEC-03 fix).
- **Concurrency/invariants**: 10 seats × 110 parallel users → 1×201, 109×409, 0 5xx, invariants clean; direct second active claim rejected by `ux_active_claim`; concurrency suite extended (overlapping multi-seat sets, 20 parallel distinct-key confirms, same key ×20 parallel, batch p95) without removing prior assertions (diff checked: only interface/helper additions and the raw-response latency field).
- **Validation/mass assignment**: every zod object `.strict()`; register `role`/`isAdmin` → 400; unknown-key-only → 400, value errors → 422.
- **Errors/headers**: envelope + statuses, 500 generic, no stack/paths; headers on 200/401/404/500 and SPA (re-verified unchanged in `security.test.ts` `expectSecurityHeaders` lines 61-84 — CSP exact match to `CSP_POLICY`, nosniff, DENY, Referrer-Policy, Permissions-Policy, `x-powered-by` absent, `no-store` for `/api`, prod-only HSTS; no assertion was weakened in the fix round — the only diff is +3/−2 in the `@R47` redaction test: the cardholder PII sample is added to both "never logged" secret lists, `cardholderName` is added to the redacted-key loop, and the old "cardholderName preserved" expectation is removed).
- **Secrets**: see `leak-scan.md` (updated this round) — repo, git history, dist bundle, audit JSON, logs clean; changed/new files re-scanned clean.
- **Admin seed**: idempotent, refuses missing/weak/placeholder, never echoes, refuses to promote a student, demo skipped in production.
- **CI**: read-only permissions, no secrets, `npm ci`, all actions SHA-pinned, blocking prod audit in own job, check-size unit tests in `verify`, no expression injection.
- **New SPA preload**: escaping, headers, cache semantics, fallback, client parsing — §9.

## 6. Residual risks (accepted or by design)

1. Multi-account seat squatting: a user with several email accounts can hold up to `HOLD_LIMIT` × 6 seats per account (threat model residual; mitigated per-account only).
2. Single admin account, no MFA (SEC-12).
3. Last4-only gateway outcome classification (SEC-11) — simulated gateway only.
4. Deny-list logger redaction: still deny-list based (now also covers `cardholder` variants); new sensitive field names must be added to `SENSITIVE_KEY_RE`/`STRING_KEY_NAMES`.
5. No generic rate limiting on non-auth write endpoints or public reads (SEC-06); `HOLD_LIMIT` and seat bounds are the only throttles. Public `GET /api/events/:id` and now `GET /events/<uuid>` HTML both run the lazy-expiry write transaction (pre-existing design; see O-2).
6. Existence oracle: 404 for unknown UUID vs 403 for another owner's existing UUID reveals whether an id exists; ids are UUID v4 (unguessable). The HTML preload is indistinguishable for unknown/draft/cancelled ids (all return the unchanged shell).
7. `TRUST_PROXY` deployment configuration (SEC-07) is an operational responsibility.
8. No monitoring/alerting pipeline for 5xx or rate-limit spikes; logs are JSON on stdout/stderr only.
9. Rate limits are DB-backed (`login_attempts`), so they survive restarts and work across processes sharing the SQLite file; SQLite single-writer limits horizontal scaling (ADR 0002).
10. Password length > 72 bytes truncated by bcrypt (SEC-05).
11. Inline event preload JSON in `/events/<uuid>` HTML: public published-event data only (same fields as `GET /api/events/:id`), escaped, non-executable `application/json` block under the unchanged strict CSP; client validation is structural (`id`, `title`, `seats[]`) and trusts same-origin HTML integrity (O-1).

## 7. Dependency & supply-chain summary (final tree)

- `npm audit --omit=dev --json` (re-run by me this round): prod 83 deps — **0 info / 0 low / 0 moderate / 0 high / 0 critical**; `npm audit --json`: all 371 deps — **0 / 0 / 0 / 0 / 0**. Counts unchanged from the original scan; `reports/security/npm-audit-prod.json` and `dependency-review.md` therefore still reflect current counts. Note: `dependency-review.md` §4–§5 record the *pre-fix* CI pinning/audit-job/check-size state; the fix status is the one in §4 above.
- Lockfile v3, registry-only, all registry packages carry integrity hashes; install scripts only `esbuild` and `fsevents`.
- CI: `permissions: contents: read`; no secrets; no `pull_request_target`; `npm ci`; all 12 `uses:` pinned to full SHAs verified against upstream tags; blocking `npm audit --omit=dev --audit-level=high` in its own `audit` job; `node --test scripts/perf/check-size.test.mjs` in `verify`; Lighthouse job still `continue-on-error: true` (`ci.yml:181`, recorded non-blocking decision).

## 8. G5 recommendation

**SIGN OFF WITH CONDITIONS** (no Critical/High findings; no release block from security; all four
Low findings from the original review are fixed and retested; the three CI items SEC-02 (Low),
SEC-09 and SEC-10 (Info) are fixed; remaining Info items are accepted with operational notes).

Conditions (1 is **MET** as of the final-tree re-run; remaining conditions: 2–4):

1. **MET — final-tree runtime evidence from the test-engineer is green.** Final-tree E2E
   `reports/e2e/run-summary.json` generated 2026-12-28T15:50:59Z (started 15:49:11Z), 118.9 s,
   Chromium: 29 passed, 0 failed, 0 skipped, 0 flaky; axe 25 scans, 0 serious/critical, 0
   moderate/minor; invariants `allClean: true`, `totalViolations: 0`; full Vitest 54 files /
   699 tests passed twice; concurrency 6/6 × 3; traceability 71 files / 804 tags / 0 pending;
   typecheck clean; visual QA re-captured 15:42:44Z (24 pages, 0 overflow, 0 Latin words);
   Lighthouse `pass: true` (event-detail LCP 760 ms), size 129.1 KB gz, dist secret scan 0.
   Caveats recorded, not waived: 26 axe "incomplete" (needs-review) items not adjudicated; no
   manual screen-reader pass; Firefox and WebKit smoke projects not run (opt-in `E2E_SMOKE=1`).
   The earlier 13:49:39Z run on `b13ce7a` is superseded by this run.
2. **Deployment notes applied:** set `TRUST_PROXY` to the exact hop count only when behind a
   trusted proxy (SEC-07); never run the demo seed (`npm run seed`) against a public deployment
   (SEC-08, `SEED_DEMO=0`); supply `ADMIN_EMAIL` / `ADMIN_PASSWORD` via environment at seed time
   only; Lighthouse CI remains non-blocking (`continue-on-error`) by recorded decision.
3. **Accepted Info items acknowledged by the human security owner:** SEC-05 (bcrypt 72-byte
   truncation), SEC-06 (no generic write-rate limit; lazy-expiry write on public event reads),
   SEC-11 (last4-only simulated gateway — must not ship against a real PSP), SEC-12 (single admin,
   no MFA), plus residual risks §6.1–§6.11.
4. **Human security owner performs the G5 sign-off** — this review is a writer's input, not an
   approval of my own work.

## 9. Delta re-review — new attack surface: server-inlined event preload

### 9.1 What changed

For `GET`/`HEAD /events/<uuid>` (published event, UUID v4 path segment), the SPA fallback no
longer always sends the static `index.html`: `mountSpa` decodes the id, calls
`withLazyExpiry(db, now, () => getEventDetail(db, id))` (same path as public `GET /api/events/:id`)
and, when a detail is returned, injects
`<script type="application/json" id="event-preload" data-event-id="<id>">JSON</script>` before
the first `<script type="module">` (else before `</head>`, else appends) and sends the result with
`res.type('html').send(html)` (`src/api/app.ts:333-371`, `:415-431`, `:522-538`). The client
(`src/web/src/api/preload.ts`, wired in `src/web/src/App.tsx:28`) reads the block at boot and seeds
the React Query event-detail cache keyed by `data-event-id`.

### 9.2 (a) HTML/JS breakout via event fields or the id — escaped, no breakout found

- **JSON escaping** (`app.ts:361-366`): `JSON.stringify(detail)` first escapes `"`, `\` and all
  control characters (and lone surrogates per well-formed `JSON.stringify`), then the regex
  `/[<>&\u2028\u2029]/g` replaces every `<`, `>`, `&`, U+2028 and U+2029 with `\uXXXX`. Therefore
  `</script>`, `<!--`, `-->`, `<script`, `</SCRIPT >` and any split/closing tag sequence cannot
  appear raw inside the data block; `JSON.parse` in the browser restores the original strings.
- **Attribute** (`app.ts:348-354`): `data-event-id` is passed through `escapeHtmlAttribute`
  (`&`, `<`, `>`, `"`) and is in any case a validated UUID v4 (`isUuidV4`, `src/shared/constants.ts:109-114`
  — only hex digits and hyphens), so no attribute breakout is possible.
- **Adversarial probe** (real app, in-memory DB, malicious `title` = `</script><script>alert(1)</script><!-- x --> & "q" U+2028 U+2029`,
  `venue` with `" onload=`, seat label with `</SCRIPT > <!-- --> & <svg/onload=1>`): response had
  exactly 2 `</script` sequences (the injected block's and the shell module script's), JSON block
  contained no raw `<`, `>`, `&`, U+2028 or U+2029, no `<!--`/`-->`, `JSON.parse` round-tripped all
  fields, no injected executable script. Placement before the module script; removing the block
  reproduces the shell byte-for-byte. Existing test `spa-preload.test.ts:213` covers the same.
- **Id/path paths probed**: percent-encoded UUID (`%61…`) → decodes to the canonical lowercase
  UUID and injects with `data-event-id` = decoded UUID (no `%` in the attribute; matches what the
  client router's decoded param sees); uppercase UUID → SQLite binary `=` finds nothing → plain
  shell 200 (no 500, no injection — consistent with `GET /api/events/<UPPER>` returning 404);
  malformed percent-encoding → `decodeURIComponent` throws, caught → plain shell 200; encoded
  `<script>` path → fails `isUuidV4`, plain shell, no reflection (`containsAlert: false`);
  5000-char id → plain shell 200; query string `?utm=<script>` ignored (`req.path` excludes query,
  nothing reflected); trailing slash and `/EVENTS/<uuid>` match the case-insensitive regex and
  inject with the decoded UUID; `%2F`-suffixed id fails UUID and returns the shell; `POST /events/<uuid>`
  is not handled by the SPA (JSON 403 CSRF envelope), 0 preloads.
- No other user-controlled data reaches the HTML: `index.html` is a static file on disk; the only
  dynamic insertions are the block and the attribute.

### 9.3 (b) Auth/session/user data in the HTML — none

`EventDetail` (`src/api/modules/events/service.ts:19-39,176-211`) contains only `id, title,
description, venue, startAt, endAt, priceToman, status:'published', rows, seatsPerRow, seats[{id,
rowLabel, seatNumber, label, status}]` — exactly the public `GET /api/events/:id` body (probe:
`jsonEqualsApi: true`, keys listed in §3.1; regex check for `userId|user_id|email|sid|csrf|session|password`
in the JSON → false). No session lookup runs in the SPA path; the response carries no `Set-Cookie`
(probe: `setCookie: null`); the HTML is identical for anonymous and authenticated visitors.

### 9.4 (c) Response headers & caching — unchanged security headers, correct cache classes

Probe on the final tree (production config, injected response): `Content-Security-Policy` exactly
`CSP_POLICY` (incl. `script-src 'self'`, no `unsafe-inline`), `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`
(asserted by test), `Strict-Transport-Security: max-age=31536000; includeSubDomains` in production,
no `X-Powered-By`, `Cache-Control: no-cache` for HTML, `Content-Type: text/html`, `Vary:
Accept-Encoding`, weak `ETag` on the injected body, gzip when negotiated. `securityHeaders` is
mounted before the SPA handler (`app.ts:448`), so the same middleware covers the new `res.send`
path; `res.send` is used (not raw write) so ETag/304/HEAD/compression all apply. `/api/*` still
gets `Cache-Control: no-store` (probe: 404 API JSON → `no-store`). The `application/json`
script element is a non-executable data block (not JS), so strict CSP needs no change and no
inline executable script was added. Raw-HTTP conditional GET returns 304 with `Vary:
Accept-Encoding`, `Cache-Control: no-cache` and CSP retained, for both gzip and identity
clients; HEAD returns headers/ETag with empty body. (Note: Node's undici `fetch()` adds
`Cache-Control: no-cache`/`Pragma: no-cache` to conditional requests, which by RFC makes
`req.fresh` false and yields 200 — expected HTTP semantics, not a server defect; `spa-preload.test.ts:269`
and the raw probe confirm 304.)

### 9.5 (d) Cache-poisoning / cache-abuse vector — none

The injected body is public data only, per-URL, with no cookies/`Authorization`-dependent
variation, and cannot be influenced by request headers or query strings. `Vary: Accept-Encoding`
is present on 200 and on 304 (SEC-01 fix), `Cache-Control: no-cache` forces revalidation before
reuse, and the weak ETag is computed on the injected body so it changes when event content
changes (test `spa-preload.test.ts:269`). An attacker cannot alter event fields (admin-only
writes, strict validation) and there is no reflection. Shared caches that ignore `Vary` are a
cache configuration issue outside the app. Unknown/draft/cancelled ids produce the identical
shell (same ETag as the plain shell), so no cache-observable difference beyond the existing
public API behaviour.

### 9.6 (e) Client reader — safe parsing; (f) non-UUID/unknown/draft/cancelled handling

- `preload.ts` uses `document.getElementById` / `getAttribute` / `textContent` + `JSON.parse`
  only (`preload.ts:45-66`); **no `eval`, `new Function`, `innerHTML`, `dangerouslySetInnerHTML`
  or `document.write`** in `preload.ts`, `App.tsx` or the new tests (grep clean). Rendered values
  go through React text nodes. The reader validates: element present, non-empty `data-event-id`,
  JSON object (not array/null), `id` string equal to `data-event-id`, `title` string, `seats`
  array; all failures and malformed JSON return `null` and never throw (tests
  `eventPreload.test.tsx:144-233`). It seeds only the query key for the block's own id, so a
  preload cannot populate another route's cache (`eventPreload.test.tsx:220`), and the stale
  time is the normal 30 s after which the real API fetch resumes.
- **Observation O-1 (Info, no action required):** the client guard is structural, not a full
  zod/status validation (`status === 'published'`, seat fields not checked). Since the block is
  server-generated same-origin HTML and the data is rendered by React, this is not exploitable
  unless the attacker can already write the HTML; noted in residual risk §6.11.
- Non-UUID, malformed-percent, mixed-case, very long and encoded ids all fall back to the plain
  shell without a DB-lookup mismatch leaking anything; unknown, draft and cancelled UUIDs return
  the byte-identical plain shell (probe: `allEqualShell: true`, `anyPreload: false`), i.e. no
  information about draft/cancelled events beyond today's 404-in-SPA behaviour. Load/inject is
  wrapped in try/catch (`app.ts:419-424`); a DB error degrades to the plain shell rather than a
  500.
- **Observation O-2 (Info, pre-existing design, no action required):** the preload lookup runs
  `withLazyExpiry` (a `BEGIN IMMEDIATE` write transaction) on every syntactically valid UUID
  path, including unknown ones; the public `GET /api/events/:id` route already does exactly the
  same (`events/routes.ts:75-78`), so this is not a new exposure — it only widens the set of
  unauthenticated URLs that trigger lazy expiry from `/api/events/<uuid>` to also
  `/events/<uuid>`. Under the accepted SEC-06 residual (no generic read rate limit).
- **Observation O-3 (Info, no action required):** JSON `Content-Type` script data blocks are not
  executed; if a future CSP change added `unsafe-inline`, the block would still be inert because
  its type is `application/json`.

### 9.7 (g) `favicon.svg` and (h) fonts/CSS

- `src/web/public/favicon.svg` (681 B) is a static SVG: `<svg xmlns=…>`, a comment, `<rect>`,
  `<g>`/`<rect>`, `<circle>`. No `<script>`, no `on*` handlers, no `<foreignObject>`, no
  `xlink:href`/`href`, no external URL (the `xmlns` is a namespace URI, not fetched), no
  `<!DOCTYPE>`/`<!ENTITY>` (no XXE/entity expansion). Served by `express.static` from
  `src/web/dist` under the same CSP (`img-src 'self'`, `script-src 'self'`). `index.html` adds
  `<link rel="icon" href="/favicon.svg" type="image/svg+xml">` (self-hosted; allowed by
  `img-src 'self'`).
- Fonts/CSS: `Lalezar-arabic.woff2` and `Vazirmatn-arabic.woff2` re-subset (presentation forms
  dropped) and `tokens.css` `unicode-range` narrowed; WOFF2 is a static font binary with no
  active content. `SeatMap.tsx` Persian key labels and `components.css` comment are text-only.
  Nothing security-relevant.
