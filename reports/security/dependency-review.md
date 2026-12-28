# Dependency & Supply-Chain Review — Stage 6 (verify)

- Date: 2026-12-28 (UTC)
- Reviewer: security-engineer (static review; no builds, no servers, no git/gh writes)
- Repository: `C:\Users\sajjad\Documents\campus-event` (branch `main`)
- Tool versions: node v24.21.0, npm 12.2.3

## 1. Commands run

```bash
npm audit --omit=dev --json > reports/security/npm-audit-prod.json   # exit 0
npm audit --json            > reports/security/npm-audit-all.json    # exit 0
node -e "…package-lock.json summary…"                                 # read-only
```

Raw outputs: `reports/security/npm-audit-prod.json`, `reports/security/npm-audit-all.json`.
Neither file contains tokens, credentials or environment data — only audit metadata.

## 2. Audit result counts

| Scope | info | low | moderate | high | critical | total |
|---|---|---|---|---|---|---|
| Production (`--omit=dev`) | 0 | 0 | 0 | 0 | 0 | 0 |
| All dependencies (incl. dev) | 0 | 0 | 0 | 0 | 0 | 0 |

Metadata from both runs: `dependencies: { prod: 83, dev: 289, optional: 56, peer: 10, total: 371 }`.
The two JSON outputs are byte-identical: the full tree currently has zero advisories, so the
production subset (83 packages) necessarily has zero as well. **0 high / 0 critical in production
dependencies — R56/NFR "npm audit --omit=dev" target and threat-model V17 audit clause met at the
time of this scan.**

Caveat: the result is a snapshot of the npm advisory database on 2026-12-28. A newly published
advisory can change it at any time; the CI step re-runs the check on every push/PR.

## 3. Lockfile integrity

Source: `package-lock.json` (lockfileVersion 3, 372 `packages` entries incl. root and 2 workspace links).

- All registry-resolved packages use `https://registry.npmjs.org/` and carry an `integrity` hash.
- The only entries without `resolved`/`integrity` are the two local workspace links
  (`node_modules/@campus-event/api` → `src/api`, `node_modules/@campus-event/web` → `src/web`).
- No `git+`, `file:`, `http:` or tarball-URL dependencies.
- `hasInstallScript` packages: 2 — `esbuild` (postinstall binary check, transitive via Vite/Vitest/tsx)
  and `fsevents` (optional macOS watcher). Both are expected in this toolchain; `npm ci` in CI runs
  with the read-only token and no repository secrets.
- Workspaces: root, `src/api`, `src/web`. Direct runtime dependencies are small and well-known:
  - root: `zod`
  - `src/api`: `bcryptjs`, `express`
  - `src/web`: `@tanstack/react-query`, `jalaali-js`, `react`, `react-dom`, `react-router`
- Dev tooling: `@axe-core/playwright`, `@playwright/test`, `autocannon`, `chrome-launcher`,
  `lighthouse`, `tsx`, `typescript`, `vitest`, `@types/*`. None is shipped to production.
- No newly published, typosquat-like or unexplained packages were found in the direct dependency set.

## 4. CI workflow supply chain (`.github/workflows/ci.yml`)

| Control | State | Evidence |
|---|---|---|
| Token permissions | `permissions: contents: read` at workflow top level; no job override | `ci.yml:14` |
| Triggers | `push` (main), `pull_request`, `workflow_dispatch`; **no** `pull_request_target` | `ci.yml` header |
| Secrets referenced | none | `grep -n 'secrets\.' .github/workflows/ci.yml` → no matches |
| Install | `npm ci` (lockfile-exact) in every job | `ci.yml` verify/e2e/lighthouse jobs |
| Blocking audit | `npm audit --omit=dev --audit-level=high` in `verify` (blocks merge) | `ci.yml:69` |
| Concurrency | `cancel-in-progress` | `ci.yml` |
| Action pinning | **mutable major tags** `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4` | `ci.yml:32,35,78,81,104,113,122,135,138,165` |

### Assessment of mutable-tag pinning (carried note d)

- Finding **SEC-02 (Low, supply-chain hygiene)**. A compromised or retagged major tag would run
  arbitrary code in CI. Mitigations already present: actions are first-party GitHub-maintained
  actions; the job token is read-only (`contents: read`); no repository secrets are exposed to any
  job; the workflow never uses `pull_request_target`; `pull_request` from forks runs with a
  read-only token and no secrets.
- Recommended fix: pin the four actions to full commit SHAs (with a comment naming the version)
  and let Dependabot/renovate bump them. Owner: devops-engineer.
- Severity rationale: Low, not Medium/High, because there are no secrets or write permissions to
  steal in this workflow; the main impact would be CI tampering, not credential disclosure.

## 5. CI process observations

- **SEC-09 (Info, process risk — carried note b):** the `e2e` job has `needs: verify` (`ci.yml:73`)
  and `verify` contains the blocking `npm audit` step (`ci.yml:69`). A new advisory against a
  production dependency fails `verify` and therefore *skips* E2E rather than running it. This is
  not a security vulnerability (the build is still blocked), but it couples test signal to
  advisory-DB churn. Recommendation: move the audit into its own job (or keep it in `verify` but
  remove it from `e2e`'s `needs` via a separate `build-and-test` job) so E2E still runs and its
  result is visible when the audit fails. Owner: devops-engineer.
- **SEC-10 (Info — carried note c):** `scripts/perf/check-size.test.mjs` is written for
  `node --test` (`check-size.test.mjs:3`) and is not matched by `vitest.config.ts` include globs
  (`src/shared/tests/**`, `tests/**`, `src/api/**`, `src/web/**`) nor invoked by any npm script or
  CI step (`package.json` scripts only call `scripts/perf/check-size.mjs` via `npm run size`).
  The helper unit tests therefore never run in CI. Low impact: `check-size.mjs` itself still runs
  in `verify` (budget + dist secret scan, `check-size.mjs:152-169`), so the secret-scan and budget
  behaviour is exercised, only its unit tests are not. Recommendation: add a CI step
  `node --test scripts/perf/check-size.test.mjs`. Owner: devops-engineer.
- Lighthouse is non-blocking by design (`continue-on-error: true`, `ci.yml:157`); V17's Lighthouse
  clause is therefore tracked by QA/test-engineer, not enforced by CI.

## 6. Dist bundle secret scan (summary; details in `reports/security/secrets-scan.md`)

`src/web/dist` was scanned read-only for `ADMIN_PASSWORD`, `DATABASE_PATH`, `bcrypt`, `process.env`,
`SESSION_`, `DEMO_STUDENT_PASSWORD`, `sqlite`, `db/data`, `TRUST_PROXY`, `APP_ORIGIN`,
`localhost:3001`. Zero server-only markers. The two `SESSION_` hits are the public API error code
`SESSION_EXPIRED` (allow-listed in `perf-budgets.json`). Test card numbers and the
`Idempotency-Key` / `X-CSRF-Token` header names appear once each — documented public test-mode
guidance and protocol header names, not secrets.

## 7. Verdict

- Production dependencies: **0 high / 0 critical** (0 advisories of any severity).
- Full dependency tree: **0 advisories**.
- No Critical or High dependency/supply-chain findings. Two Low/Info supply-chain hygiene items
  (SEC-02 action pinning, SEC-09/SEC-10 CI wiring) are recorded in `docs/security/security-review.md`.
- Not verified by me: runtime behaviour of `npm ci` on a clean runner (CI/DevOps), and future
  advisory-DB changes after 2026-12-28.
