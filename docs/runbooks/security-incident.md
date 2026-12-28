# Runbook — suspected security incident

## Alert meaning

No automated alert exists; this runbook is triggered by a suspicion or a report. Use it for:

- A secret, password, token, cookie, card number or admin credential may have leaked (into a
  chat, a log, a screenshot, a commit, the SPA bundle).
- Signs of auth bypass: access to `/api/admin/*` or another user's order/ticket, sessions that
  survive logout, a role change nobody made.
- XSS or CSRF suspicion (a script ran, a state-changing request succeeded from another origin,
  a user reports unexpected actions).
- Exposed admin account, credential stuffing with a success, a public copy of `.env` or the
  database file, or an unexpected entry in the database.
- `npm run size` (dist secret scan) fails, or the leak scan finds a hit.

Context: one admin account, no MFA (`security-review.md` §6 item 2). CSRF is double-submit
cookie plus `Origin` check against `APP_ORIGIN`; failures are 403 `CSRF_FAILED` and **not
logged**. Security headers are set on every response (CSP, `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on
`/api`; `Strict-Transport-Security` only when `NODE_ENV=production`). The last full scan is
`reports/security/leak-scan.md` (clean at verify time). It is a git-history and working-tree
scan run by the release/CI side: `git ls-files` for sensitive files, `git grep` for secret
patterns, `git log --all -S` pickaxe, dist bundle grep, `npm audit` JSON. The on-call SRE does
not run git; ask the owner or CI to re-run that scan when a leak is suspected.

## First checks (commands)

Run from `<repo>` or anywhere. Do not paste secrets, tokens, cookies or PII into chat or the
incident record — record names, paths and timestamps only.

```bash
# 1. Security headers and cookies on the live service (any host). Look for the headers below.
curl -sS -D - -o /dev/null https://<domain>/api/health
curl -sS -D - -o /dev/null https://<domain>/ | grep -i -E 'content-security-policy|x-frame|x-content-type|referrer-policy|permissions-policy|strict-transport'
# Expect on /api: CSP, nosniff, DENY, strict-origin-when-cross-origin, permissions-policy, cache-control: no-store, HSTS in production.
# Expect Set-Cookie for sid: HttpOnly, SameSite=Lax, Secure; csrf: not HttpOnly.

# 2. Log redaction: any non-zero count below is a leak to handle as an incident
grep -c '\[REDACTED\]' <log-file>
grep -E -c '"password"|"token"|"cookie"|"authorization"|"sessionId"|"cardNumber"|"csrf"' <log-file>
grep -E '"msg":"(failed to start server|expiry sweep failed|request failed)"' <log-file> | tail -n 5

# 3. Scan the built SPA bundle for secret markers (read-only; names only in the pattern)
grep -r -l -i -E 'ADMIN_PASSWORD|DATABASE_PATH|password=|BEGIN [A-Z ]*PRIVATE KEY|Bearer [A-Za-z0-9]' src/web/dist 2>/dev/null | head -n 20
# Note: the build itself runs a stricter scan against the perf-budgets.json secretScan rules
# (`npm run size`; findings are masked to 4 characters; it also scans the ambient env values).

# 4. Read-only DB probes: roles, session spread, recent admin-ish rows
node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA busy_timeout=5000');console.log('users',db.prepare('SELECT role, COUNT(*) n FROM users GROUP BY role').all());console.log('sessions',db.prepare('SELECT COUNT(*) n, MIN(created_at) first, MAX(created_at) last, MAX(last_seen_at) last_seen FROM sessions').get());console.log('attempts',db.prepare('SELECT kind, COUNT(*) n FROM login_attempts GROUP BY kind').all());console.log('refunds',db.prepare(\"SELECT COUNT(*) n FROM orders WHERE status='refunded'\").get());db.close();" <DATABASE_PATH>

# 5. Confirm the config state (names only; never print values)
cut -d= -f1 .env | grep -v '^#' | sort
ls -l <data-dir>/
```

What to look for:

- Missing headers or `sid` without `HttpOnly`/`Secure`: a proxy stripping headers or a config
  regression; treat as exposure and follow mitigation.
- `grep` hits for credential-like names in the log file: the logger redacts deny-listed keys;
  a hit means an unexpected field name or a free-text value. Copy the line to a private place,
  do not paste it, and escalate. If a value is live (a password, a session token, the admin
  password), rotate it first.
- More than one `admin` in `users`, sessions created in bulk, sessions with `expires_at` far
  in the future: possible compromise.
- The only admin is created by the seed CLI from `ADMIN_EMAIL` / `ADMIN_PASSWORD`; there is no
  admin self-sign-up. A second admin row is a red flag.
- Demo seed data on a public deployment is a known hazard (`SEED_DEMO=0` is required;
  `security-review.md` §8). Check for the demo student account if the deployment is public.

## Mitigation

**Every destructive or secret-touching action needs the human owner's explicit approval**; do
not do them yourself on a live system: stopping the service, rotating credentials, deleting
sessions or rows, restoring a snapshot, changing env or proxy config, git history rewriting.

1. **Secret leaked or suspected:** rotate it first. The admin password is rotated by the admin
   running `npm run seed` again with the same `ADMIN_EMAIL` and a new `ADMIN_PASSWORD` in the
   environment (the seed says `updated` in its `seed: admin <email> (<action>)` line; never
   run the demo seed against a public deployment, `SEED_DEMO=0`). Proxy or TLS keys go by the
   hosting procedure. Do not write the new value in chat, tickets or logs. Then:
   - admin password rotated → also invalidate all sessions (next point);
   - session/token leaked → delete the affected `sessions` rows, or all of them (logs everyone
     out) — the table stores only `sha256(token)`; there is no server-side secret to rotate.
2. **Auth bypass / XSS / CSRF suspected:** stop the service at the proxy or with the service
   manager (owner approval), keep the logs and a snapshot for evidence, and roll back per
   `docs/release/rollback-plan.md` §4 if a release is implicated. Do not "fix" data by hand.
3. **Admin account misuse:** rotate the admin password, invalidate sessions, take a snapshot
   for the record, review `orders`/`tickets`/`events` for unexpected changes. Any repair is
   designed by the app owner and reviewed (the writer never approves their own change).
4. **Leaked database file or backup:** treat all user emails, password hashes (bcrypt cost
   12), session ids and tickets as exposed; rotate sessions; inform the owner so they can
   decide on user notification. The file holds no card data (only `last4`).
5. **False alarm from the redaction scan:** still record it; adjust the logger deny-list only
   through normal review (it is product code).
6. **After containment:** restore service, verify with `curl https://<domain>/api/health`,
   `GET /api/events`, the headers above, and `DATABASE_PATH=<DATABASE_PATH> npm run invariants`.

## Escalation

- Security owner and human owner: immediately for any confirmed leak, bypass, or admin
  compromise. This runbook does not authorise destructive action.
- Hosting/proxy owner: TLS, DNS, access logs, firewall blocks, header stripping.
- If user data is involved, the human owner decides notification.
- Preserve evidence (logs, snapshot, timestamps) before changing anything.

## Post-incident follow-ups

- Timeline in UTC: what was detected, how, actions, containment, rotation time, who approved.
  No secrets in the record.
- Follow-ups: turn the `leak-scan.md` method into a CI step that fails on hits; schedule
  `npm audit --omit=dev` and header/cookie checks against the deployed URL; add an alert on
  admin-role or session count changes (`alerts-to-add.md`); revisit the accepted residuals in
  `docs/security/security-review.md` §6 (single admin without MFA, no generic write rate limit,
  deny-list redaction); add logging of 403 `CSRF_FAILED` counts without sensitive values.
