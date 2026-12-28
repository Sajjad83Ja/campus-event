# Security Headers & Cookies — Stage 6 (verify), delta update on the final fix-round tree

- Date: 2026-12-28 (UTC). Original report on `b13ce7a`; this revision reflects the fix-round
  changes: SEC-01 `Vary` placement (`src/api/app.ts`), the new server-inlined `#event-preload`
  HTML response for `GET/HEAD /events/<uuid>`, and `public/favicon.svg` + `<link rel="icon">`.
- Reviewer: security-engineer (code review + targeted Vitest run + ephemeral raw-HTTP probe of
  the real app on an in-memory DB; no server left running, no product files changed).
- Source of truth: `src/api/middleware/security-headers.ts`, `src/api/app.ts`,
  `src/api/middleware/csrf.ts`, `src/api/lib/cookies.ts`, `src/api/auth/sessions.ts`,
  `src/api/modules/auth/routes.ts`, `src/api/middleware/errors.ts`.

## 1. Response header matrix (code level, final tree)

`securityHeaders(cfg)` is mounted in `buildBaseChain` before the request-id, compression, body
parser, session, rate-limit, route and SPA middleware (`src/api/app.ts:448`), so every response —
API JSON, SPA HTML/assets, injected preload HTML, 4xx, 5xx — passes through it. Headers are set
with `res.setHeader`, which persists on 304 responses.

| Header | Value | Where | Notes |
|---|---|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` | `security-headers.ts` `CSP_POLICY` | Unchanged in the fix round. No `unsafe-inline`, no `unsafe-eval`; fonts self-hosted; `index.html` has no inline executable script; the preload block is `<script type="application/json">` (non-executable data block) so CSP stays strict |
| `X-Content-Type-Options` | `nosniff` | `security-headers.ts` | all responses |
| `X-Frame-Options` | `DENY` | `security-headers.ts` | plus CSP `frame-ancestors 'none'` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | `security-headers.ts` | matches R48 |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` | `security-headers.ts` | |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | `security-headers.ts`, only when `cfg.isProduction` | absent in dev/test |
| `Cache-Control` | `no-store` for paths `/api` or `/api/*` | `security-headers.ts` | API responses not cacheable; SPA assets get their own cache policy from `mountSpa` (hashed assets `public, max-age=31536000, immutable`; `index.html` and the injected event HTML `no-cache`) |
| `X-Powered-By` | removed (`app.disable('x-powered-by')` and header removal) | `app.ts` / `security-headers.ts` | |
| `Vary` | `Accept-Encoding` on every compressible-MIME response (including ones that stay identity: 206, Range, pre-encoded, no-transform, HEAD, small body) **and on every 304**; **not** on non-compressible types (images, fonts) | `app.ts:174-188` `decide()` | **SEC-01 fixed**: 304 branch calls `res.vary('Accept-Encoding')` before returning; compressible check calls `res.vary` before the 206/pre-encoded/Range/no-transform/HEAD/size bail-outs |
| `ETag` | Express weak ETag on uncompressed bytes (for the injected HTML: computed on the injected body via `res.send`) | Express default + custom compression | Shared across identity/compressed variants; `Vary` now disambiguates caches; changes when event content changes (`spa-preload.test.ts:269`) |

### 1.1 Response-class coverage

| Response class | Security headers present? | Evidence |
|---|---|---|
| 200 API JSON | yes (CSP, nosniff, DENY, Referrer-Policy, Permissions-Policy, no-store; HSTS in prod) | `security.test.ts` "`@R48 headers on 200, 401, 404 and 500 responses; HSTS only in production`" via `expectSecurityHeaders` (`security.test.ts:61-84`) — assertion set unchanged in the fix round |
| 200 SPA HTML / static assets | yes (CSP, nosniff, DENY, Referrer-Policy, Permissions-Policy; HSTS in prod; no `no-store` on assets) | same test, plus "`@R48 serves index.html, static assets and API JSON on one origin with CSP and HSTS`" |
| **200/HEAD injected `/events/<uuid>` HTML (new)** | yes — CSP exact `CSP_POLICY`, nosniff, DENY, Referrer-Policy, Permissions-Policy, HSTS in prod, no `X-Powered-By`, `Cache-Control: no-cache`, `Vary: Accept-Encoding`, weak `ETag`, `Content-Type: text/html`, no `Set-Cookie` | `tests/integration/api/spa-preload.test.ts:139-188` (passed in my run); raw-HTTP probe on the real app (production cfg) confirmed the same headers, gzip encoding, and identical HEAD ETag/Content-Length |
| 401 / 403 / 404 / 409 / 422 / 429 | yes — middleware runs before routing; error envelope built by `errorHandler`/`notFoundHandler` after headers were set | `security.test.ts` (401/404), `health.test.ts`, `csrf.test.ts`, `permission-matrix.test.ts` |
| 500 | yes — `errorHandler` does not reset headers; body is generic `INTERNAL_ERROR` | `security.test.ts` 500 case, `health.test.ts` thrown-route 500 |
| 304 Not Modified (API/static/preloaded HTML) | yes; **`Vary: Accept-Encoding` now present** | `compression.test.ts:392,400` (gzip + identity 304 assert Vary) and `spa-preload.test.ts:269` (304 keeps ETag, `no-cache`, Vary, CSP); raw-HTTP probe: 304 keeps CSP, `no-cache`, `Vary` |
| 4xx/5xx from body parser (malformed JSON, >100 KB) | yes — `express.json` runs after `securityHeaders` | `errors.ts` `bodyParserFailure` → 400 `VALIDATION_FAILED`; `health.test.ts` malformed JSON |
| SPA fallback 404 / traversal | yes — JSON 404 via `notFoundHandler` | `security.test.ts` "`@R48 missing dist dir or disabled SPA never crashes…`"; `mountSpa` `dotfiles: 'ignore'`, malformed path → `next()` |
| Unknown / non-UUID / draft / cancelled `/events/<id>` | yes — plain shell via `sendFile` (same headers) | `spa-preload.test.ts:189`; probe: byte-identical shell, 200, no preload, no reflection |

### 1.2 Finding SEC-01 — FIXED on the final tree

- Original defect (on `b13ce7a`): `decide()` returned before `res.vary('Accept-Encoding')` for
  statuses 304/206 and for non-compressible types, and after `no-transform`/pre-encoded/Range
  checks, so those responses (and 304s) carried no `Vary`.
- Fix (`src/api/app.ts:174-188`): 304 → `res.vary('Accept-Encoding'); return false;`; after the
  2xx and compressible-MIME checks → `res.vary('Accept-Encoding')` before the `206`,
  `Content-Encoding`, `Range`, `no-transform`, `encoding === null`, `HEAD` and size bail-outs.
  Non-compressible MIME types (image/png, fonts, etc.) still return before `vary`.
- Retest evidence (final tree):
  - `tests/integration/api/compression.test.ts` — `:330` PNG has `vary` undefined; `:337`
    pre-encoded JSON has Vary; `:368` 206 has Vary; `:392`/`:400` 304 (gzip and identity) have Vary.
  - `tests/integration/api/spa-preload.test.ts:269` — conditional GET on injected HTML → 304 with
    `Vary`, `Cache-Control: no-cache`, ETag retained; ETag changes after an event edit.
  - My targeted run: `compression.test.ts` + `spa-preload.test.ts` passed (part of 5 files,
    58/58 tests).
  - Ephemeral raw-HTTP probe: 304 for injected HTML with gzip, identity and no `Accept-Encoding`
    all returned `Vary: Accept-Encoding`, `Cache-Control: no-cache`, CSP retained; 200 with no
    `Accept-Encoding` also had Vary; `/api` 404 had `no-store` + Vary; plain shell `no-cache` +
    Vary. (Node's undici `fetch()` sends `Cache-Control: no-cache`/`Pragma: no-cache` on
    conditional requests, which by RFC marks the request non-fresh and yields 200 — not a
    defect; raw HTTP and Supertest show 304.)
- Severity: Low (caching hygiene; no private data involved) → **closed**.

### 1.3 New response: injected event preload

`GET/HEAD /events/<uuid>` (published event) returns the SPA shell with
`<script type="application/json" id="event-preload" data-event-id="<uuid>">{escaped JSON}</script>`
injected before the first module script (`app.ts:333-371`, `:415-431`). Security-relevant
properties: headers come from the app-level `securityHeaders` middleware unchanged; no
`Set-Cookie`; no CSP change (non-executable `application/json` data block, `script-src 'self'`
unchanged); `Cache-Control: no-cache` set before `res.type('html').send(html)`; weak ETag computed
on the injected body; JSON escapes `<`, `>`, `&`, U+2028, U+2029 and the attribute escapes
`& < > "` (id is UUID-validated); load/inject failure falls back to the plain shell. Details and
probe results: `docs/security/security-review.md` §9.

## 2. Cookie matrix

| Cookie | Set by | HttpOnly | SameSite | Secure | Path | Max-Age | Value |
|---|---|---|---|---|---|---|---|
| `sid` (session) | `POST /api/auth/register` (201), `POST /api/auth/login` (200), cleared by `POST /api/auth/logout` | **yes** | **Lax** | **yes when `NODE_ENV=production`**, else no | `/` | = absolute session lifetime (`SESSION_ABSOLUTE_HOURS`, default 12 h) | 32 random bytes base64url (256-bit opaque token); DB stores only `sha256(token)` as `sessions.id` |
| `csrf` | same responses as `sid`; also re-issued by `GET /api/auth/me` if missing; cleared on logout | no (must be readable by SPA JS) | Lax | yes in production | `/` | = absolute session lifetime | 32 random bytes base64url; rotated on every new login/register session |
| `Domain` attribute | never set | — | — | — | — | — | host-only cookie |

- `serializeCookie` (`src/api/lib/cookies.ts`) validates name/value characters, sets `Path=/`,
  `Max-Age`, `HttpOnly` (default true), `SameSite` (default Lax) and `Secure` when configured;
  `parseCookies` ignores prototype-polluting keys (`__proto__`, `constructor`, `prototype`).
- Session lifecycle (`src/api/auth/sessions.ts`): new row per login (no session fixation; a fresh
  random token is always generated server-side), idle expiry 2 h and absolute expiry 12 h enforced
  in `findSession` (row deleted on expiry → 401 `SESSION_EXPIRED`), `last_seen_at` touched at most
  once per 60 s; logout deletes the row (`deleteSessionById`) so the old cookie is immediately
  rejected.
- CSRF (`src/api/middleware/csrf.ts`): for every non-safe method except `POST /api/auth/login` and
  `POST /api/auth/register` (token-exempt but Origin-checked when Origin is present), requires
  `Origin` (or, if absent, `Referer`) equal to `APP_ORIGIN`, **and** `X-CSRF-Token` timing-safe
  equal to the `csrf` cookie. Requests with neither Origin nor Referer are rejected. Path
  normalization lowercases and strips trailing slashes so Express's case-insensitive/strict-off
  routing cannot bypass the exemption list. Unchanged in the fix round; the new preload HTML is
  GET/HEAD-only and sets no cookies.
- No CORS middleware is installed; no `Access-Control-Allow-Origin` header is emitted, so
  cross-origin scripts cannot read API responses. `credentials: 'same-origin'` in the SPA client;
  the SPA never stores the session token in `localStorage`/`sessionStorage` (new `preload.ts`
  uses only DOM text + JSON.parse; no storage, no eval/innerHTML).

## 3. Tests covering these controls

| Control | Test |
|---|---|
| Header set on 200/401/404/500, HSTS prod-only, no `x-powered-by`, no-store on API | `tests/integration/api/security.test.ts` (first test + `expectSecurityHeaders` helper — unchanged in the fix round; passed in my run) |
| SPA + API same-origin CSP/HSTS | `tests/integration/api/security.test.ts` ("serves index.html, static assets and API JSON on one origin with CSP and HSTS") |
| Injected `/events/<uuid>` HTML headers, CSP, Vary, ETag, 304 | `tests/integration/api/spa-preload.test.ts:139,269` (passed) |
| `Vary` on 304, 206, pre-encoded, absent on non-compressible | `tests/integration/api/compression.test.ts:330,337,368,392,400` (passed) |
| Cookie flags (HttpOnly, SameSite=Lax, Path=/, Secure in production) on `sid` and `csrf` | `tests/integration/auth/register.test.ts` (production Secure flag), `tests/unit/api/lib.test.ts` (cookie serialization/parsing) (passed) |
| New session token + rotated CSRF per login (no fixation) | `tests/integration/auth/login.test.ts` |
| Logout invalidates session and clears both cookies | `tests/integration/auth/login.test.ts` |
| Idle 2 h / absolute 12 h expiry, 60 s touch throttle, opaque token only | `tests/integration/auth/session.test.ts` |
| CSRF: Origin/Referer check, token check, login/register exemption + Origin rejection, enforced before auth | `tests/integration/auth/csrf.test.ts`, `tests/integration/api/security.test.ts` CSRF test, `tests/integration/api/permission-matrix.test.ts` (admin CSRF) |
| Client sends `X-CSRF-Token` only on non-GET and `credentials: same-origin` | `tests/unit/web/client.test.ts` |
| 304 + weak ETag across compressed/identity | `tests/integration/api/compression.test.ts` (now asserts `Vary` too) |
| Malformed JSON / body limit → 400 envelope | `tests/integration/api/health.test.ts` |

## 4. Verdict (final tree)

Headers and cookies match spec R48 and ADR 0003 by code review, targeted tests and probe. SEC-01
(`Vary` on 304 / compressible responses) is fixed and retested. The new injected event HTML
response keeps the full security-header set, sets no cookies, and uses `no-cache` + `Vary` +
body-derived weak ETag. No header or cookie security gaps found.
