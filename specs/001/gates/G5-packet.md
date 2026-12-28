# Gate packet — G5 Security signed off

- Date: 2026-12-28 (UTC) · Lane: critical · Spec: `specs/001/threat-model.md`, `docs/security/security-review.md`, `docs/security/threat-model-review.md`
- Prepared by: orchestrator (from security-engineer `sec-rereview`, `docs/security/*`, `reports/security/*`)
- Target repo: `Sajjad83Ja/campus-event`, `main` at `a4350e9` (fix round `2b45def` merged at `92c8539`)

## Decision needed (one question)
Sign off G5 (security) on the final-tree security review: no Critical/High findings, SEC-01/02/03/04/09/10 fixed and retested, remaining Info items accepted with deployment notes, V1–V18 verified — accepting the recorded residual risks and conditions?

## What changed (files)
- **Fixes in `2b45def`:** `src/api/app.ts` — SEC-01 `Vary: Accept-Encoding` on 304 and every compressible-MIME response before bail-outs (non-compressible types unchanged); `src/api/lib/logger.ts` — SEC-03 deny-list now redacts `cardholder` keys, `cardholderName`/`card_holder`/`cardholder_name` keys and string values; `.github/workflows/ci.yml` — SEC-02 all 12 `uses:` pinned to 40-hex SHAs (verified against upstream tags), SEC-09 blocking `npm audit --omit=dev --audit-level=high` moved to its own `audit` job (`e2e` needs `verify` only), SEC-10 `node --test scripts/perf/check-size.test.mjs` in `verify`; tests `compression.test.ts`, `security.test.ts`, `lib.test.ts`, `holds.test.ts` (row 8 admin caller), `payments.test.ts` (rows 14–16 admin caller), `spa-preload.test.ts` — SEC-04 admin-caller coverage + `specs/001/permission-matrix.md:55`.
- **New surface reviewed:** server-inlined `#event-preload` JSON on `/events/<uuid>` (`src/api/app.ts:333-371`, `:415-431`, `:522-538`; client `src/web/src/api/preload.ts`, `src/web/src/App.tsx:28`) — delta review §9 of `docs/security/security-review.md`.
- **Security docs/reports in `a4350e9`:** `docs/security/security-review.md`, `docs/security/threat-model-review.md`, `reports/security/{npm-audit-prod.json,npm-audit-all.json,dependency-review.md,leak-scan.md,sql-injection-scan.md,headers-and-cookies.md}`, `specs/001/threat-model.md` (one §5 residual-risk row for the inline preload).

## Evidence (tests/screenshots/reports)
Security-engineer `sec-rereview` on the final tree (2026-12-28, local ~19:05–19:13 +0330):

- **Findings:** no Critical or High findings (original review or delta) → no `SEC-*.md` defect files (policy: critical/high only). Low/Info tracked in `docs/security/security-review.md` §4:
  - **Fixed:** SEC-01 (304 missing `Vary`), SEC-02 (mutable action tags), SEC-03 (`cardholderName` not redacted), SEC-04 (permission-matrix test claim + admin-caller gaps rows 8/14/15/16), SEC-09 (`e2e` skipped when audit failed), SEC-10 (check-size self-tests not in CI).
  - **Info accepted (no change):** SEC-05 (bcrypt 72-byte truncation vs 128-char max), SEC-06 (no generic rate limit on hold/payment/admin writes beyond `HOLD_LIMIT` + auth IP limits; lazy-expiry write on public event reads incl. the HTML preload route), SEC-07 (`TRUST_PROXY` default `false` — deployment note), SEC-08 (demo student credential gated to non-production / `SEED_DEMO`), SEC-11 (last4-only simulated gateway — must not ship against a real PSP), SEC-12 (single admin, no MFA; admin only via seed CLI).
  - **New findings this round: none (no SEC-13+).**
- **Targeted tests (final tree):** 5 files 58/58 (`spa-preload`, `compression`, `security`, `eventPreload`, `lib`); admin-caller tests 2/2 (`holds`, `payments`).
- **Dependencies:** `npm audit --omit=dev` prod 83 deps — 0 advisories; all 371 deps — 0 advisories. Lockfile v3 registry-only with integrity; install scripts only esbuild/fsevents.
- **Secrets:** `reports/security/leak-scan.md` — repo, git history, rebuilt dist (24 files), audit JSON, logs clean; changed/new files re-scanned 0 findings.
- **Injection/XSS:** `reports/security/sql-injection-scan.md` 0 sinks; no `dangerouslySetInnerHTML`/`innerHTML`/`eval` in `src/web/src`; strict CSP unchanged (no `unsafe-inline`); preload JSON escapes `<`, `>`, `&`, U+2028/9 and the attribute is HTML-escaped; adversarial probes (`</script>`, `<!--`, `-->`, `<svg/onload>`, malformed/encoded/uppercase ids, 5000-char id, query string) → escaped or plain shell, no reflection, no executable injection; public data only; client uses `JSON.parse`/`textContent`.
- **Headers/cookies:** `reports/security/headers-and-cookies.md`; CSP / nosniff / DENY / Referrer-Policy / Permissions-Policy / HSTS-prod / `no-store` on `/api*`; `x-powered-by` absent; 304 responses retain headers and now carry `Vary`.
- **Threat-model V1–V18:** 18/18 VERIFIED on the final tree (including the 15:50:59Z final E2E/axe/invariants run), 0 PARTIAL, 0 GAP (`docs/security/threat-model-review.md` §3).
- **Code review:** code-reviewer APPROVE on the final Stage 6 diff (doc-only must-fixes applied and re-checked).

## Risks / open questions
- **Accepted residuals (human security owner to acknowledge):** SEC-05, SEC-06 (incl. lazy-expiry write on public reads), SEC-11 (simulated gateway only), SEC-12; multi-account seat squatting; deny-list logging (new sensitive field names must be added); existence oracle for UUID ids (unguessable); no monitoring/alerting pipeline; SQLite single-writer; inline preload trusts same-origin HTML integrity; no generic write rate limit.
- **Operational conditions for any deployment (not yet approved):** set `TRUST_PROXY` to the exact hop count only behind a trusted proxy; never run the demo seed against a public deployment (`SEED_DEMO=0`); supply `ADMIN_EMAIL`/`ADMIN_PASSWORD` via environment at seed time only; Lighthouse CI stays non-blocking by recorded decision; real TLS terminator / Secure cookie behaviour and HTTPS/HSTS in production are not exercised locally.
- **Caveats recorded, not waived:** 26 axe "incomplete" items not adjudicated; no manual screen-reader pass; Firefox/WebKit smoke not run.
- **CI execution of the new workflow** (pinned SHAs, `audit` job, check-size step): run `52336103942` on `a4350e9` — **all 4 jobs SUCCESS** (Verify, Audit, Lighthouse non-blocking, E2E Chromium); YAML, SHAs, and job graph were also verified statically and against the GitHub API.

## Recommendation
**SIGN OFF WITH CONDITIONS** (security-engineer, `docs/security/security-review.md` §8): no Critical/High findings; no release block from security; all four Low findings from the original review fixed and retested; the CI items SEC-02 (Low), SEC-09 and SEC-10 (Info) fixed; remaining Info items accepted with operational notes. Condition 1 (final-tree runtime evidence green) is **MET**. Remaining conditions: (2) deployment notes applied when/if a deployment is ever approved; (3) the human security owner acknowledges the accepted Info items and residual risks; (4) the human security owner performs the G5 sign-off (this review is a writer's input, not self-approval).

## Human decision: approve / request changes / reject — name, date
APPROVED — Sajjad (via AskUserQuestion), 2026-12-28.
