# SQL Injection Scan — Stage 6 (verify)

- Date: 2026-12-28 (UTC)
- Reviewer: security-engineer (static review only; no servers, no DB writes, no test runs)
- Scope: every SQL-bearing file under `src/api/**` and `db/**` (non-test): driver wrapper,
  schema/invariant loaders, seed, and all module services.
- Driver: `node:sqlite` `DatabaseSync` (`src/api/db/connection.ts`). No ORM, no query builder.

## 1. Commands run

```bash
# A. Any interpolation inside a SQL-bearing line
grep -rn -E '\$\{' src/api db/seed.ts --include=*.ts | grep -iE 'SELECT |INSERT |UPDATE |DELETE |prepare\(|\.exec\(|SAVEPOINT|RELEASE |ROLLBACK|BEGIN|COMMIT' | grep -v '\.test\.'

# B. Count of prepare/exec call sites
grep -rn -E '\.(prepare|exec)\(' src/api db --include=*.ts | grep -v '\.test\.' | wc -l   # → 25

# C. String concatenation with + on SQL lines
grep -rn -E "['\"\`]\s*\+\s*[a-zA-Z_]|=\s*['\"]\s*\+" src/api db/seed.ts --include=*.ts | grep -v '\.test\.' | grep -iE 'SELECT|INSERT|UPDATE|DELETE|WHERE|FROM|IN \(|ORDER BY|LIMIT'

# D. Non-literal argument to prepare/exec (to catch variables/regex)
grep -rn -E '\.(prepare|exec)\(\s*[^`'"'"']' src/api db --include=*.ts | grep -v '\.test\.'

# E. Construction of dynamic WHERE fragments / placeholders
grep -n -E 'whereSql|where\.push\(|placeholders' src/api/modules/admin/service.ts src/api/modules/events/service.ts src/api/modules/holds/service.ts src/api/modules/payments/service.ts
```

## 2. Results of the scans

- **A — interpolations on SQL lines (9 hits, all safe):**

| Location | Interpolated value | Safety |
|---|---|---|
| `src/api/db/connection.ts:258-269` | `` `ce_sp_${state.depth}` `` used in `SAVEPOINT` / `RELEASE` / `ROLLBACK TO` | `state.depth` is an internal integer counter in the `tx()` wrapper; never user input |
| `src/api/modules/admin/service.ts:213,473` | `${whereSql}` | Built only from constant clause strings (`'e.status = ?'`, `'o.event_id = ?'`, `'o.status = ?'`) joined with `AND`; values bound via `?` (lines 208-209, 463-468) |
| `src/api/modules/events/service.ts:128,142` | `${whereSql}` | Built only from constant clause strings (lines 114-123: `instr(lower(e.title), lower(?))`, `e.start_at >= ?`, `e.start_at <= ?`) joined with `AND`; values bound via `?` |
| `src/api/modules/holds/service.ts:266` | `${placeholders}` | `seatIds.map(() => '?').join(', ')` (line 213) — only `?` characters; bounded to 1..`MAX_SEATS_PER_HOLD` (≤6) by zod |
| `src/api/modules/payments/service.ts:443` | `${placeholders}` | `seatIds.map(() => '?').join(', ')` (line 440) — only `?` characters |

- **C — concatenation on SQL lines: no matches.**
- **D — non-literal prepare/exec arguments:** 9 hits, all either the driver wrapper passing its
  `sql` parameter to `node:sqlite` (`connection.ts:201,208,214,217,220`), the static schema loader
  (`schema.ts:46` → `db.exec(loadSchemaSql())` where `loadSchemaSql()` reads the repository file
  `db/schema.sql` via `readFileSync`, `schema.ts:35`), or regex `.exec()` calls that are not SQL
  (`app.ts:114` Accept-Encoding parsing, `events/jalali.ts:157,167` date parsing).
- **E — dynamic fragment construction:** as listed above; no user value is ever concatenated into
  SQL text. Every user-supplied value is passed as a positional `?` parameter.
- `src/api/db/invariants.ts:32` reads the static `db/invariants.sql` file and runs it via the
  wrapper (`db.all`); no interpolation.
- `db/seed.ts`: 1 prepare call site; all values bound via `?` (deterministic UUIDs and seed
  constants are parameters, not interpolated text).
- `instr(lower(e.title), lower(?))` is used for the search filter instead of `LIKE`, so `%` and `_`
  in user input are literal characters (no wildcard injection; see `events/service.ts:114`).

## 3. Call-site inventory (25 `prepare`/`exec` matches)

| File | Matches | Nature |
|---|---|---|
| `src/api/db/connection.ts` | 16 | Driver wrapper: `raw.exec(sql)`, `raw.prepare(sql)`, `db.prepare(sql).run/get/all(...params)`, SAVEPOINT statements, and PRAGMA/init statements. This is the single choke point through which all module SQL passes. |
| `src/api/db/schema.ts` | 1 | `db.exec(loadSchemaSql())` — static `db/schema.sql` file. |
| `src/api/modules/admin/service.ts` | 2 | `whereSql`-templated SELECTs (constants + `?`). |
| `src/api/modules/holds/service.ts` | 1 | `placeholders`-templated SELECT/UPDATE (only `?`). |
| `src/api/modules/payments/service.ts` | 1 | `placeholders`-templated SELECT/UPDATE (only `?`). |
| `db/seed.ts` | 1 | Parameterised seed statements. |
| `src/api/app.ts` | 1 | `RegExp.exec` — not SQL. |
| `src/api/modules/events/jalali.ts` | 2 | `RegExp.exec` — not SQL. |

All other module data access goes through the `Db` wrapper's `run/get/all(sql, ...params)` methods
(`connection.ts:214-220`), which always call `db.prepare(sql)` and bind `...params`; statement text
is a string literal at each call site (constant SELECT lists `ADMIN_EVENT_SELECT`
`admin/service.ts:121`, `TICKET_SELECT` `tickets/service.ts:37`; static `WHERE`/`ORDER BY`/`LIMIT ? OFFSET ?`
clauses). A full read of `holds/service.ts`, `orders/service.ts`, `payments/service.ts`,
`tickets/service.ts`, `events/service.ts`, `admin/service.ts`, `expiry/lazy.ts`, `expiry/sweep.ts`,
`payments/timeout.ts`, `auth/service.ts`, `auth/sessions.ts`, and `rate-limit.ts` found no
user-controlled identifier, column name, sort direction, table name or LIMIT/OFFSET value
interpolated into SQL. Sorting is not user-selectable; `page`/`pageSize` are validated integers
bound as `?`.

## 4. Verdict

**No SQL injection sink found.** All 25 `prepare`/`exec` call sites are either the parameterised
driver wrapper, static SQL files, constant SQL with `?` placeholders, or non-SQL regex calls.
The design rule "every value is a `?` parameter; only constant fragments and `?` lists are
interpolated" holds across the reviewed code. Tests asserting the parameterised behaviour are the
module integration suites run by test-engineer this stage (`tests/integration/api/events.test.ts`
search/filter cases, `admin.test.ts` filters, `holds.test.ts` / `payments.test.ts` seat lists).
