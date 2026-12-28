# Runbook — auth and rate-limit abuse

## Alert meaning

No automated alert exists for this yet (see `alerts-to-add.md`). Use this runbook when:

- Users report HTTP 429 on `/api/auth/login` or `/api/auth/register`, with body
  `{"error":{"code":"RATE_LIMITED",...}}`, a `Retry-After` header and
  `details.retryAfterSeconds`. Users see the login form refuse even a correct password while
  their email is locked.
- The reverse-proxy access log shows a burst of `POST /api/auth/login` from one IP or against
  many emails (credential stuffing), or a burst of `/api/auth/register` from one IP.
- Users are logged out unexpectedly (`401` `SESSION_EXPIRED` or `UNAUTHENTICATED`), or a
  session works from a machine it should not.

**The app does not log 4xx.** 401, 403 and 429 responses leave no line in the application log.
The only evidence is: the HTTP response itself, the reverse-proxy access log, and the
`login_attempts` table. No account lockout alert exists.

How the limits work (`src/api/modules/auth/service.ts:131-148`,
`src/api/middleware/rate-limit.ts:40-78`):

- Login order: IP limit → email lockout → record `login_ip` → password check.
- **Email lockout:** `LOGIN_MAX_FAILS` (default 5) rows of kind `login_fail` for the email
  within `LOGIN_WINDOW_MINUTES` (default 15) → 429 `RATE_LIMITED`. Checked **before** the
  password, so a correct password is refused while locked. A successful login clears the
  email's `login_fail` rows. Unknown emails are counted the same way (uniform).
- **IP limit:** `IP_MAX_AUTH_PER_WINDOW` (default 20) rows of kind `login_ip` + `register_ip`
  for the client IP within the window → 429 `RATE_LIMITED`. Successful and failed attempts
  both count; requests rejected by the limit do not.
- Wrong password and unknown email both return 401 `INVALID_CREDENTIALS`.
- `TRUST_PROXY` decides what the client IP is (`src/api/config.ts:93-104`): unset/`false`/`0`
  uses the socket address; a hop count (e.g. `1`) or `true` trusts `X-Forwarded-For`. Behind a
  reverse proxy, leaving it unset makes every user share the proxy's IP (one user's 20 attempts
  lock out everyone); setting it higher or to `true` lets clients forge the IP and bypass the
  limit. Use an exact hop count only (`security-review.md` §8).
- Sessions are opaque random tokens in the `sid` HttpOnly cookie; the DB stores only
  `sha256(token)` as `sessions.id`. Absolute expiry `SESSION_ABSOLUTE_HOURS` (default 12), idle
  expiry `SESSION_IDLE_HOURS` (default 2, must not exceed absolute). Expired sessions get 401
  `SESSION_EXPIRED`; logout deletes the row.
- Session cookies are `Secure` when `NODE_ENV=production`; they only work over HTTPS.

## First checks (commands)

Run from `<repo>` on the server. Probes are read-only. `<DATABASE_PATH>` is the deployed value.

```bash
# 1. Proxy access log: where are the 429s and 401s coming from? (last 15 minutes, adjust the log path/format)
grep -E 'POST /api/auth/(login|register)' <proxy-access-log> | tail -n 50

# 2. What the app log says around the same time — only 5xx and the sweep line appear
grep -E '"status":5|"msg":"expiry sweep"' <log-file> | tail -n 10

# 3. Read-only: recent failed logins by email, and auth traffic by IP
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log('by_kind',db.prepare('SELECT kind, COUNT(*) n FROM login_attempts GROUP BY kind').all());console.log('by_email',db.prepare(\"SELECT email, COUNT(*) n, MIN(created_at) first, MAX(created_at) last FROM login_attempts WHERE kind='login_fail' GROUP BY email ORDER BY n DESC LIMIT 20\").all());console.log('by_ip',db.prepare(\"SELECT ip, kind, COUNT(*) n, MIN(created_at) first, MAX(created_at) last FROM login_attempts WHERE kind IN ('login_ip','register_ip') GROUP BY ip, kind ORDER BY n DESC LIMIT 20\").all());console.log('sessions',db.prepare('SELECT COUNT(*) total, SUM(CASE WHEN expires_at <= strftime(\\'%Y-%m-%dT%H:%M:%fZ\\',\\'now\\') THEN 1 ELSE 0 END) past_expiry FROM sessions').get());db.close();" <DATABASE_PATH>

# 4. Which limits are configured? Print the names only, never values from .env in a ticket.
grep -E '^(LOGIN_MAX_FAILS|LOGIN_WINDOW_MINUTES|IP_MAX_AUTH_PER_WINDOW|TRUST_PROXY|SESSION_IDLE_HOURS|SESSION_ABSOLUTE_HOURS|APP_ORIGIN)=' .env | cut -d= -f1

# 5. What the client sees (safe: wrong password for a probe account; no real credential)
curl -sS -i -X POST https://<domain>/api/auth/login -H 'Content-Type: application/json' -d '{"email":"nobody@example.invalid","password":"not-a-real-password"}'
```

Read the output:

- One email with many `login_fail` rows from many IPs: targeted guessing/stuffing.
- Many emails, few tries each, from one or a few IPs: password spraying. The IP limit caps it
  at 20 per window per IP.
- Many `register_ip` rows from one IP: mass registration; bcrypt cost 12 makes each attempt
  ~250 ms of CPU, so a flood also means slow responses for everyone.
- `by_ip` shows a single IP for everyone: `TRUST_PROXY` is wrong (see above).
- Many sessions past `expires_at` still present: normal until the next request claims/removes
  them; there is no background session purge.

## Mitigation

Blocking at the reverse proxy or firewall, editing `.env` and any data change need the human
owner's explicit approval. Do not delete rows in `login_attempts` or `sessions` to "unlock"
someone unless the owner asks for it.

1. **Legitimate user locked out by their own typos:** there is no unlock button and a correct
   password is refused while locked. They wait until the oldest failure leaves the
   `LOGIN_WINDOW_MINUTES` window; the `Retry-After` header / `retryAfterSeconds` value tells
   how long. The sweep purges rows older than the window.
2. **Everyone behind the proxy locked out (single shared IP):** fix `TRUST_PROXY` to the exact
   hop count of the deployed proxy, restart the service (config is read once at startup), then
   tell users the remaining lockout time.
3. **Confirmed stuffing from an IP or range:** block it at the reverse proxy or firewall (out
   of the app's scope; no generic rate limiter on non-auth endpoints — accepted residual
   SEC-06). Record the IPs and counts as evidence before blocking.
4. **Compromised account suspected:** the human owner (or database admin) can invalidate that
   user's sessions — every row in `sessions` for the user; there is no admin UI for it and no
   bulk helper, so it is a data action with approval. Password change is not built in; the
   owner decides a data procedure.
5. **Global session rotation after a suspected token leak:** delete all rows in `sessions`
   (logs everyone out) — needs approval; see `security-incident.md`.
6. Max 2 attempts, then escalate.

## Escalation

- Security owner + human owner: sustained stuffing, successful logins from unknown IPs,
  privilege change, or any sign of bypass → `security-incident.md`.
- Hosting/proxy owner: blocking rules, TLS, `X-Forwarded-For` correctness.
- App owner: if limits themselves look wrong (e.g. lockout triggers too early).

## Post-incident follow-ups

- Timeline in UTC with counts by IP/email and the block or config change applied.
- Add the alerts from `alerts-to-add.md`: 429 rate on `/api/auth/*` from the proxy log; single
  IP across many accounts; 401 spike on `/api/auth/login`.
- Follow-up tasks: decide whether 401/429 should be logged (currently not; would need redaction
  of email/IP); an admin "unlock" path; the generic write rate limit (`security-review.md` §6
  item 5); review `TRUST_PROXY` in deployment docs.
