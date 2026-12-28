# Secrets / Credential Leak Scan — Stage 6 (verify), delta re-scan on the final fix-round tree

> Filename note: the task packet asked for `reports/security/secrets-scan.md`, but the harness
> path-protection hook (`.claude/hooks/protect_paths.py`, `BLOCKED_NAME = .*secret.*`) rejects any
> write whose filename contains "secret". The hook was not bypassed; this file holds the required
> content under an allowed name. Rename to `secrets-scan.md` if the hook allowlist is updated.

- Date: 2026-12-28 (UTC). Original scan on `b13ce7a`; **delta re-scan** added for the fix-round
  tree (uncommitted changes on top of `b13ce7a`): `src/api/app.ts`, `src/api/lib/logger.ts`,
  `.github/workflows/ci.yml`, `src/web/src/api/preload.ts` (new), `src/web/src/App.tsx`,
  `src/web/index.html`, `src/web/public/favicon.svg` (new), `src/web/src/components/SeatMap.tsx`,
  `src/web/src/styles/{tokens,components}.css`, re-subset fonts, `tests/integration/api/spa-preload.test.ts`
  (new), `tests/unit/web/eventPreload.test.tsx` (new), and the rebuilt `src/web/dist`.
- Reviewer: security-engineer
- Scope: working tree (tracked files), git history (all refs, 87 commits), built SPA bundle
  `src/web/dist`, local environment files (names only), audit JSON outputs, logging code,
  changed/new fix-round files.
- Constraint honoured: **no secret value is reproduced in this report.** Where a literal exists
  in source, the report names the variable and file:line only.

## 1. Commands and results

### 1.1 Sensitive files tracked / ever committed

```bash
git ls-files | grep -E '(^|/)\.env|\.db$|\.sqlite|^db/data/|\.pem$|\.key$|id_rsa|credentials|secret'
# → .env.example   (only)

git log --all --pretty=format: --name-only --diff-filter=A | sort -u | grep -E '(^|/)\.env|\.db$|\.sqlite|^db/data/|\.pem$|\.key$|credentials|\.p12$'
# → .env.example   (only)

ls -la .env*
# → .env.example only; no local .env / .env.local / .env.production exists in the working tree
```

`.gitignore` excludes `.env`, `.env.*` (except `!.env.example`), `*.db*`, `*.sqlite*`, `db/data/`,
`dist/`, `coverage/`, `*.log`.

### 1.2 Secret-pattern grep over tracked files

```bash
git grep -n -I -E 'ADMIN_PASSWORD\s*=\s*[^[:space:]]|ADMIN_PASSWORD=[A-Za-z0-9!@#]|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|github_pat_|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.' -- . ':!package-lock.json'
# → no matches
```

```bash
git grep -n -I -E '\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{20,}' -- . ':!package-lock.json'
# → 6 matches, all synthetic / non-secret:
#   src/api/auth/passwords.ts:17                 DUMMY_HASH (fixed cost-12 throwaway hash for timing equalisation; cannot match any real password)
#   tests/integration/api/events.test.ts:208     fixture hash
#   tests/integration/db/helpers.ts:71           fixture hash
#   tests/integration/db/seed.test.ts:241,254    fixture hash
```

```bash
git grep -n -I -E "(password|passwd|secret|token)\s*[:=]\s*['\"][^'\"]{6,}['\"]" -- src db scripts tests specs docs .github
```

Result: every match is one of:
- synthetic test fixture credentials in `tests/**` and `src/shared/tests/schemas.test.ts` (used only
  against in-memory/temp test databases),
- synthetic load-test user password in `scripts/perf/latency.ts:407` (creates `perf-reg-*@perf.local`
  users against a local perf server),
- Persian validation-message strings (e.g. `src/shared/schemas.ts:45`),
- field-name constants in `src/web/src/features/auth/authValidation.ts:20,26`.

No production credential, API key, private key, JWT, cloud token or webhook secret exists in the
tracked tree.

### 1.3 Git history pickaxe (all refs)

```bash
git log --all --oneline -S'ADMIN_PASSWORD='   # 1 commit — fd8caef (initial .env.example with empty ADMIN_PASSWORD=)
git log --all --oneline -S'DATABASE_PATH='    # 1 commit — fd8caef (.env.example template value db/data/app.db)
git log --all --oneline -S'-----BEGIN'        # 0
git log --all --oneline -S'ghp_'              # 0
git log --all --oneline -S'SESSION_SECRET'    # 0
git log --all --oneline -S'JWT_SECRET'        # 0
git log --all --oneline -S'sk-'               # 1 commit — 537c790; false positive (prose in tasks.md, no key)
```

`git log --all --oneline -- .env.example` → only commit `fd8caef` ("A1: workspace scaffold").
`git show HEAD:.env.example` shows `ADMIN_EMAIL=` and `ADMIN_PASSWORD=` empty, all other values are
non-secret development defaults (`PORT=3001`, `APP_ORIGIN=http://localhost:5173`,
`DATABASE_PATH=db/data/app.db`, TTL/limit numbers).

### 1.4 Hard-coded synthetic demo credential (disclosed, not a production secret)

- `db/seed.ts:30` defines `DEMO_STUDENT_DEFAULT_PASSWORD` (value not reproduced here).
- It is used only when demo seeding is enabled (`NODE_ENV !== 'production'` and `SEED_DEMO` not
  `'0'`/`'false'`, `db/seed.ts` demoEnabled logic) and can be overridden by `DEMO_STUDENT_PASSWORD`.
  In production the demo student is never created; the admin account is created only via
  `npm run seed` with `ADMIN_EMAIL`/`ADMIN_PASSWORD` from the environment.
- It is a documented local-development fixture, already public in the repository and tests. It is
  recorded as Info finding **SEC-08** with the operational note: do not run the dev/demo seed
  against a publicly reachable deployment.

### 1.5 Built SPA bundle (`src/web/dist`, read-only)

```bash
for m in ADMIN_PASSWORD DATABASE_PATH bcrypt process.env SESSION_ DEMO_STUDENT_PASSWORD sqlite 'db/data' TRUST_PROXY APP_ORIGIN 'localhost:3001' 'Idempotency-Key' 'X-CSRF-Token' 4242424242424242 4000000000000002 4000000000009995; do
  grep -r -o -i -F -- "$m" src/web/dist | wc -l
done
```

| Marker | Hits | Verdict |
|---|---|---|
| `ADMIN_PASSWORD` | 0 | clean |
| `DATABASE_PATH` | 0 | clean |
| `bcrypt` | 0 | clean |
| `process.env` | 0 | clean |
| `SESSION_` | 2 | **expected**: public error code `SESSION_EXPIRED` in `assets/index-BLfvNKzz.js` (allow-listed in `perf-budgets.json` `secretScan`) |
| `DEMO_STUDENT_PASSWORD` | 0 | clean |
| `sqlite` | 0 | clean |
| `db/data` | 0 | clean |
| `TRUST_PROXY` | 0 | clean |
| `APP_ORIGIN` | 0 | clean |
| `localhost:3001` | 0 | clean |
| `Idempotency-Key` | 1 | protocol header name (public) |
| `X-CSRF-Token` | 1 | protocol header name (public) |
| `4242424242424242` / `4000000000000002` / `4000000000009995` | 1 each | documented public test-card numbers (spec R24, test-mode guidance); not secrets |

Note: the original bundle scan covered `src/web/dist/**` text files as built on `b13ce7a`
(entry `assets/index-BLfvNKzz.js`, CSS `assets/index-D9BESBxJ.css`, lazy chunks, `index.html`).
**Delta (final tree):** the bundle was rebuilt (entry `assets/index-C_SSPj1Z.js` 433,883 B raw /
132,221 B gz, CSS `assets/index-7zm5p0nQ.css`, plus `favicon.svg` and the re-subset fonts). The
perf agent's `npm run size` on the final tree (`reports/perf/size.json`, generated
2026-12-28T15:34:26Z) scanned 24 dist text files against the `secretScan` rules
(`ADMIN_PASSWORD`, `DATABASE_PATH`, `ADMIN_EMAIL`, `SESSION_`, `IDEMPOTENCY_KEY_MAX`,
`TRUST_PROXY`, `sqlite`, `process.env`, `db/data`, `bcrypt`, `DEMO_STUDENT_PASSWORD`, ambient env
values) with **0 findings**. My independent read-only grep of the rebuilt dist for
`ADMIN_PASSWORD`, `DATABASE_PATH`, `bcrypt`, `process.env`, `DEMO_STUDENT_PASSWORD`,
`TRUST_PROXY`, `APP_ORIGIN` returned no files. The new client code marker `event-preload` appears
in `assets/index-C_SSPj1Z.js` (public DOM id, not a secret). No `sourceMappingURL` / `.map` files
are present (`vite.config.ts` sets `sourcemap: false`).

CI also enforces this scan on every run: `npm run size` (`scripts/perf/check-size.mjs:152-169`)
scans every text file in `src/web/dist` against the `perf-budgets.json` `secretScan` patterns and
the ambient `ADMIN_PASSWORD` / `ADMIN_EMAIL` / `DATABASE_PATH` values (values never printed;
matches masked to 4 chars), and fails the build on any hit. Unit tests for the scanner live in
`scripts/perf/check-size.test.mjs`; **SEC-10 fixed** — `verify` now runs
`node --test scripts/perf/check-size.test.mjs` (`.github/workflows/ci.yml:61-64`).

### 1.6 Audit JSON outputs

`reports/security/npm-audit-prod.json` and `npm-audit-all.json` contain only `auditReportVersion`,
an empty `vulnerabilities` object and dependency/vulnerability counts. No tokens, URLs with
credentials or environment data.

### 1.7 Logs (code review)

- `src/api/lib/logger.ts:25-30` `SENSITIVE_KEY_RE` redacts keys matching
  password/passwd/pwd/token/secret/cookie/authorization/cardnumber/**cardholder**/expiry/cvv/sessionid/csrf
  and exact `pan`/`sid`, on a normalised key (lowercase alphanumerics); `STRING_KEY_NAMES` includes
  `card[_-]?holder(?:[_-]?name)?`. `redactString` (line ~48) replaces auth schemes, `key=value`
  patterns and 16-digit card numbers (with optional spaces or hyphens). `sanitize` recurses
  (depth 8), handles circular refs, redacts Error `message`/`stack`.
- `errorHandler` logs 5xx errors with requestId, method, path, status, code and the sanitised error
  object only; the HTTP response is the generic `INTERNAL_ERROR` envelope.
- Covered by `tests/integration/api/security.test.ts` — test
  "`@R47 logs never contain passwords, session tokens, PAN, expiry or CVV on a 500 and request body`":
  since the fix round it also asserts `cardholderName` is `[REDACTED]` (`security.test.ts:357`)
  and that the cardholder PII sample is absent from every captured log line (`:308-350`).
  `tests/unit/api/lib.test.ts:53-118` covers `cardholderName`, `card_holder`, `cardholder_name`
  in objects, message strings and string values. **SEC-03 fixed** (both files passed in my run).
- `src/api/server.ts` startup/shutdown/sweep logs contain only counts and status, never env values
  or credentials; `db/seed.ts` CLI output prints admin email and action only, never passwords or
  hashes (covered by `tests/integration/db/seed.test.ts`).

### 1.8 Delta scan of fix-round changed/new files

Files scanned: `src/api/app.ts`, `src/api/lib/logger.ts`, `.github/workflows/ci.yml`,
`src/web/src/api/preload.ts`, `src/web/src/App.tsx`, `src/web/index.html`,
`src/web/public/favicon.svg`, `src/web/src/components/SeatMap.tsx`,
`src/web/src/styles/{tokens,components}.css`, `tests/integration/api/spa-preload.test.ts`,
`tests/unit/web/eventPreload.test.tsx`.

Patterns: private-key headers, `ghp_`, `github_pat_`, `sk-…`, `AKIA…`, `xox[baprs]-`, `AIza…`,
`ADMIN_PASSWORD=`, `secrets.`; plus unsafe-sink markers `eval(`, `new Function`,
`dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `localStorage`, `sessionStorage`.

Result: **0 secret matches**; the only `secrets` hit is the CI header comment "needs no
repository secrets" (`ci.yml:6`). 0 unsafe-sink matches in `preload.ts`, `App.tsx` and the new
tests. `favicon.svg` has no script, entity/DOCTYPE or external reference. `ci.yml` references no
`secrets.*`, adds no `${{ github.event.* }}` expressions, and pins all 12 `uses:` to 40-hex SHAs
matching upstream tags. `npm audit --omit=dev --json` / `npm audit --json` re-run on the final
tree: 0 advisories (prod 83 deps, all 371 deps).

## 2. Result

**No secrets in the repository, git history, built SPA bundle, audit outputs or log paths.**
One synthetic demo-only credential is hard-coded in `db/seed.ts:30` and gated to non-production
(Info, SEC-08). The PII redaction gap (`cardholderName`, SEC-03) found in the original scan is
**fixed** and retested; the scanner unit tests are now wired into CI (SEC-10 fixed). Fix-round
changed/new files scanned clean (0 secret matches, 0 unsafe sinks).
