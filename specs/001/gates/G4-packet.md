# Gate packet — G4 Feature accepted

- Date: 2026-12-28 (UTC) · Lane: critical · Spec: `specs/001/`
- Prepared by: orchestrator (from test-engineer `verify-final`, frontend-performance, security-engineer `sec-rereview`, code-reviewer `stage6-review`)
- Target repo: `Sajjad83Ja/campus-event`, `main` at `a4350e9` (fix round `2b45def` merged at `92c8539`; docs/evidence at `a4350e9`)

## Decision needed (one question)
Accept the feature set as verified in Stage 6 (58/58 requirements covered, 699/699 Vitest, 29/29 Chromium E2E, all performance budgets pass, DEF-01 closed, code review APPROVE) so Stage 7 release preparation can start?

## What changed (files)
Fix round committed in `2b45def` (26 files, +1602/−70), docs/evidence in `a4350e9`:

- **Product code:** `src/api/app.ts` (DEF-01: `#event-preload` inline JSON for `/events/<uuid>` with escaping + fallback to plain shell; SEC-01: `Vary: Accept-Encoding` on 304 and compressible responses), `src/api/lib/logger.ts` (SEC-03: `cardholder*` redaction), `src/web/src/api/preload.ts` (new: read/validate `#event-preload`), `src/web/src/App.tsx` (seed query cache at boot), `src/web/src/components/SeatMap.tsx` (Persian kbd hints), `src/web/index.html` + `src/web/public/favicon.svg` (new), `src/web/src/styles/tokens.css` + `src/web/src/styles/components.css` (font-face ranges), `src/web/public/fonts/{Lalezar,Vazirmatn}-arabic.woff2` (re-subset: 52,128 → 36,000 B and 46,308 → 41,964 B).
- **CI:** `.github/workflows/ci.yml` — 12 actions pinned to commit SHAs (SEC-02), blocking `npm audit --omit=dev --audit-level=high` moved to its own `audit` job (SEC-09), check-size unit tests in `verify` (SEC-10), `e2e` needs `verify` only.
- **Tests:** new `tests/integration/api/spa-preload.test.ts` (6), `tests/unit/web/eventPreload.test.tsx` (17); extended `compression.test.ts` (Vary/304), `concurrency.test.ts` (+3: overlapping multi-seat sets, 20 parallel distinct-key confirms, same key ×20), `holds.test.ts` (+1 admin-caller row 8), `payments.test.ts` (+1 admin-caller rows 14–16), `security.test.ts` + `lib.test.ts` (cardholder redaction), `seats.test.tsx` (Persian kbd); `offline-resilience.spec.ts` adapted to the preload path (direct load renders from preload; client-side navigation still asserts error + retry).
- **Specs/evidence:** `specs/001/defects/DEF-01-event-detail-lcp.md` (FIXED/CLOSED, 2/2 attempts), `specs/001/{permission-matrix,test-strategy,threat-model}.md`, `reports/test-matrix.md`, `reports/traceability.md`, `reports/visual-qa/**` (24 screenshots + diagnostics), `reports/e2e/**`, `reports/perf/**`, `docs/security/**`, `reports/security/**`.

## Evidence (tests/screenshots/reports)
All on the final tree (build `assets/index-C_SSPj1Z.js` / `assets/index-7zm5p0nQ.css`), test-engineer `verify-final` 2026-12-28:

- **Typecheck:** `npm run typecheck` exit 0.
- **Vitest:** 54 files, **699/699 passed** in two sequential runs (26.98 s / 26.30 s), 0 failed, 0 skipped. The earlier one-off `paymentPage.test.tsx` failure was not reproduced (17/17 in both runs; watch in CI).
- **Concurrency:** `concurrency.test.ts` 6/6 × 3 sequential runs (18/18; 7 runs total 42/42), 0 invariant violations. Batch p95 1113.6 / 1392.5 / 1019.2 ms (informational; 1,100-request single-process queue, not the NFR scenario).
- **E2E Chromium (last Playwright run):** `npx playwright test --project=chromium` → **29 passed, 0 failed, 0 skipped, 0 flaky**, 118.9 s, 16 spec files (`reports/e2e/run-summary.json`, generated 15:50:59Z).
- **axe:** 25 scans, 0 serious/critical, 0 moderate/minor; 26 "incomplete" needs-review items not adjudicated.
- **Invariants:** `reports/e2e/invariants.json` `allClean: true`, 0 violations (default + short DBs); seeded temp-DB CLI run `OK — 0 violations (I1–I5)`. (Bare `npm run invariants` is vacuous — no default DB.)
- **Traceability:** 71 test files, 804 tags, 0 pending, **58/58** requirements covered. Threat model V1–V18: **18 COVERED, 0 PARTIAL, 0 GAP** (V17 moved to COVERED).
- **Performance (all budgets pass; budgets unchanged):** Lighthouse mobile summary 15:33:43Z `pass: true` — Perf 100 / A11y 100 on all 4 routes, LCP `/` 765 ms, `/login` 759, `/register` 756, **`/events/<id>` 760 ms** (was 2658 ms at C4 round 2, 2592 ms at attempt 1; budget 2500 ms), CLS 0. Initial JS 129.1 KB gz (132,221 B, 51.6% of 250 KB). API p95 at 50 connections: reads 36.4 ms (≤300), writes 123.0 ms (≤500). Event-detail network: no `GET /api/events/<id>`, no Latin font subsets, no `/favicon.ico`.
- **Visual QA (re-captured 15:42:44Z):** 24 pages (12 desktop 1440×900, 12 mobile 360×800), 0 overflow, 0 Latin words, `lang=fa dir=rtl` 24/24; event-detail shows Persian kbd hints; only known «12/34» Latin digits (documented triage); 3+3 hidden-`thead` diagnostics on mobile admin are false positives.
- **Security delta:** SEC-01/02/03/04/09/10 fixed and retested; SEC-05/06/07/08/11/12 Info accepted; no new finding on the inline preload surface; `npm audit` 0 advisories (prod 83 deps, all 371 deps).
- **Code review:** code-reviewer verdict **APPROVE** (first verdict CHANGES_REQUESTED on two documentation-accuracy items only, both fixed and re-checked; 3 non-blocking nits recorded: `tokens.css` comment overstates coverage, `permission-matrix.md:55` admin `/me` assertion location, 304 adds `Vary` for non-compressible files).
- **CI:** GitHub Actions run `52336103942` on `a4350e9` — **all 4 jobs SUCCESS**: Verify (pinned actions, typecheck, 699 tests, build, size budget + dist secret scan, check-size unit tests, traceability), Audit (prod deps high/critical), Lighthouse (non-blocking), E2E (Playwright chromium).

## Risks / open questions
- **Not verified in this environment (recorded, not waived):** Firefox/WebKit smoke projects (opt-in `E2E_SMOKE=1`, browsers not installed — NFR "latest 2 browsers" verified on Chromium only); manual screen-reader smoke pass (NVDA/VoiceOver); adjudication of 26 axe "incomplete" items; real-device CDP-throttled LCP on the final build (Lighthouse simulated throttling only); optional worker-thread/multi-process concurrency variant. (GitHub Actions execution of the updated workflow is no longer open: run `52336103942` on `a4350e9` is green on all 4 jobs.)
- **Pre-existing low/cosmetic notes carried** (not requirement violations; see `reports/test-matrix.md` §6): RTL select chevron direction, `.tabs` `overflow-x` focus-halo edge, `tests/a11y` not in web tsconfig, gateway hint «12/34» Latin digits, B4 `SEAT_IN_USE` unreachable via frozen `EventUpdateRequest`, N+1 `loadSeatLabels`, register burst p95 ~13.3 s (informational), `/login` + `/register` still fetch `Vazirmatn-latin.woff2` (~35 KB; both pass).
- **Environment incidents during build (honest record):** C4/C5 agents hit gateway 503/429 at startup and were retried once; perf history: round 1 2948 ms → C4 round 2 2658 ms → attempt 1 2592 ms → attempt 2 760 ms; E2E history: 21/28 → 27/28 → 28/28 → 29/29 → lazy-auth flake → revert → 29/29 → Stage 6 first run 28/29 (test assumption) → adapted → 29/29.
- **Deploy is NOT part of G4** and is not approved; nothing is deployed.

## Recommendation
**ACCEPT WITH CONDITIONS** (test-engineer G4 view, `reports/test-matrix.md` §8). No further code or test fix is required from the verification results. Conditions: (a) human G4 walkthrough on the preview — open `/` and `/events/<id>` on desktop and a mid-range phone; (b) if Firefox/Safari support is claimed, run `E2E_SMOKE=1 npx playwright test` after installing those browsers; (c) complete the manual screen-reader smoke pass and adjudicate the 26 axe "incomplete" items if formal a11y sign-off is required; (d) optionally repeat the real-device CDP-throttled LCP check on the final build.

## Human decision: approve / request changes / reject — name, date
APPROVED — Sajjad (via AskUserQuestion), 2026-12-28.
