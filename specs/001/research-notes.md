# Research notes — Spec 001 (Campus Event, Persian RTL ticket booking)

Bounded research. Date accessed for all sources: 2026-12-27.
Route: WebSearch/WebFetch fallback (no Playwright MCP tools available in this session).
Budget: max 3 searches, 6 sources, 12 tool calls.
Used: 2 searches (both returned empty result sets), 6 sources opened, 9 research calls total
(1 403 blocked + 1 retry route via GitHub counted as the same source).

## Scope
- Persian/Jalali date libraries (jalaali-js, Intl `fa-IR-u-ca-persian`)
- RTL web conventions
- Seat-hold / double-booking prevention patterns
- WCAG 2.2 RTL notes

## Findings

### 1. Intl.DateTimeFormat — Persian calendar + Persian digits
Source: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat
Date accessed: 2026-12-27

- `new Intl.DateTimeFormat("fa-IR-u-ca-persian-nu-arabext", { dateStyle, timeZone })` selects the
  Persian calendar and extended Arabic-Indic (Persian) digits via Unicode locale extensions; the
  equivalent is `{ calendar: "persian", numberingSystem: "arabext" }` in options.
- `resolvedOptions().calendar` / `.numberingSystem` can be checked at runtime.
- Caveat: actual support depends on the engine's ICU/CLDR data; limited-ICU Node builds may
  silently fall back to Gregorian / Latin digits. Verify with `resolvedOptions()`, do not assume.
- Implication for spec: UI formatting must use `Asia/Tehran` timezone for display of UTC-stored
  timestamps; server must not rely on Intl persian calendar for storage (ISO-8601 UTC in DB).

### 2. WCAG 2.2 Quick Reference (Level AA criteria relevant to this app)
Source: https://www.w3.org/WAI/WCAG22/quickref/
Date accessed: 2026-12-27

- Keyboard / focus: 2.1.1 Keyboard (A), 2.1.2 No Keyboard Trap (A), 2.4.7 Focus Visible (AA),
  2.4.11 Focus Not Obscured Minimum (AA), 2.5.8 Target Size Minimum (AA).
- Forms: 3.3.1 Error Identification (A), 3.3.2 Labels or Instructions (A), 3.3.3 Error Suggestion
  (AA), 3.3.7 Redundant Entry (AA), 3.3.8 Accessible Authentication Minimum (AA) — no cognitive
  function test (CAPTCHA/puzzle) for login; password managers/paste must be allowed.
- Structure: 1.3.1 Info and Relationships (A), 1.3.2 Meaningful Sequence (A), 2.5.3 Label in Name (A),
  4.1.2 Name, Role, Value (A).
- Visual: 1.4.3 Contrast Minimum (AA), 1.4.11 Non-text Contrast (AA), 1.4.10 Reflow (AA),
  1.4.12 Text Spacing (AA).
- New in 2.2: 3.2.6 Consistent Help, 3.3.7 Redundant Entry, 3.3.8 Accessible Authentication.
- Implication: seat picker must be fully keyboard-operable with visible focus and >=24x24 CSS px
  targets (2.5.8); login must permit paste and password managers (3.3.8); do not re-ask for data
  already entered within a flow (3.3.7, e.g. checkout re-using held seats).

### 3. SQLite ON CONFLICT / UNIQUE constraint semantics
Source: https://www.sqlite.org/lang_conflict.html
Date accessed: 2026-12-27

- UNIQUE / PRIMARY KEY / NOT NULL constraints can declare `ON CONFLICT` algorithms; default ABORT.
- `INSERT OR IGNORE` skips violating rows; `OR REPLACE` deletes conflicting rows then inserts
  (dangerous for seat inventory — must NOT be used for seat claims).
- ABORT is statement-atomic (rolls back only the current statement, keeps the transaction);
  ROLLBACK aborts the whole transaction.
- Implication: model "one active claim per seat" as a UNIQUE constraint (e.g. UNIQUE(event_id,
  seat_id) on an active-claims table, or UNIQUE on seat_id where status IN ('held','sold') via
  partial unique index) and claim with a single atomic INSERT/UPDATE ... WHERE status='available'
  that checks changes affected == 1; never INSERT OR REPLACE. Because ABORT does not roll back
  prior statements, the claim transaction must roll back explicitly on failure.

### BLOCKED
- https://www.npmjs.com/package/jalaali-js — HTTP 403 Forbidden via WebFetch. Retry not attempted
  (route blocked). jalaali-js details below come from its GitHub repo instead.

### 4. jalaali-js (GitHub repo README)
Source: https://github.com/jalaali/jalaali-js
Date accessed: 2026-12-27

- Functions: `toJalaali`, `toGregorian`, `isValidJalaaliDate`, `isLeapJalaaliYear`,
  `jalaaliMonthLength`, `jalCal`, `jalCalShort`, plus Julian-day helpers (`j2d`, `d2j`, `g2d`,
  `d2g`), `jalaaliToDateObject`, `jalaaliWeek`.
- Dual ESM + CommonJS build, TypeScript types, zero runtime dependencies, MIT license.
- Install: `npm install jalaali-js`.
- Implication: a small, zero-dependency fallback exists if `Intl` Persian calendar support is
  missing in a runtime (see finding 1 caveat). Either way the DB stores ISO-8601 UTC and only
  the presentation layer converts to Jalali (Asia/Tehran).

### 5. W3C i18n — HTML `dir` attribute and RTL conventions
Source: https://www.w3.org/International/questions/qa-html-dir
Date accessed: 2026-12-27

- Put `dir="rtl"` on `<html>` for a predominantly RTL page: sets base direction, right-aligns
  blocks, makes tables run right-to-left, form input starts on the right, overflow adapts.
- Direction inherits from the nearest ancestor with `dir`; default LTR when none.
- `dir="auto"` picks direction from the first strong character (useful for user-generated text
  and inputs); neutral-only content such as `123-456` gets LTR arrangement regardless.
- Use CSS logical properties (`start`/`end` for margin, padding, border, float, grid placement)
  rather than physical left/right; avoid HTML `left`/`right` attributes and needless
  `text-align` overrides.
- `lang` and `dir` are independent — a language tag does not imply direction; declare both.
- Inference (not stated verbatim): card-number / expiry inputs showing Latin digits should
  carry `dir="ltr"` locally so digits and slashes render in the expected order.

### 6. Stripe API — idempotent requests (payment idempotency pattern)
Source: https://docs.stripe.com/api/idempotent_requests
Date accessed: 2026-12-27

- Client sends an `Idempotency-Key` header on POST requests; server stores status + body of the
  first request for that key and returns the saved response on retries (including 500s).
- Client-generated keys: V4 UUID or other high-entropy random string, max 255 chars; never use
  sensitive data (email, personal identifiers) as a key.
- Reusing a key with different parameters is rejected as an error; keys are removed after at
  least 24 hours; keys are not sent on GET/DELETE (already idempotent).
- Results are stored only after endpoint execution begins; validation failures are not stored.
- Implication for spec: `POST /orders/:id/payment-confirm` takes an `Idempotency-Key` (UUID),
  key→response stored ≥24h, same key + different payload → 422, repeat confirm on a terminal
  order returns the same result and never creates a second ticket/sold seat.

## Synthesis — what research changed in spec.md

| Finding | Spec effect |
|---|---|
| Intl persian calendar ICU caveat (1, 4) | R51: verify `resolvedOptions()`; `jalaali-js` as fallback; DB stays ISO-8601 UTC |
| WCAG 2.2 AA list (2) | R52/R53/R54 and NFR Accessibility: focus visible 2.4.7, target 24px 2.5.8, errors 3.3.1/3.3.3, paste/password managers 3.3.8, reflow 1.4.10 |
| SQLite ON CONFLICT semantics (3) | R16: claim via conditional write / INSERT OR IGNORE, never OR REPLACE; explicit rollback on failed claim |
| RTL conventions (5) | R49, R24, R57: `dir="rtl"` on `<html>`, logical CSS properties, `dir="ltr"` on Latin-digit card inputs |
| Idempotency pattern (6) | R25: Idempotency-Key UUID on confirmation, same-key/different-payload → 422, retention ≥24h |
| jalaali-js API (4) | R51 / architecture-stage option for date conversion helpers |

## UNVERIFIED / blocked (do not treat as sourced)

- **Seat-hold / double-booking vendor pattern**: WebSearch returned no results (2 queries, 0
  hits) and no ticketing-vendor source was opened. The hold/TTL/double-booking design in
  spec.md is derived from SQLite constraint docs (source 3) plus reasoning. UNVERIFIED against
  industry sources.
- **SQLite partial unique index** (`CREATE UNIQUE INDEX ... ON holds(seat_id) WHERE
  status='active'`): not fetched this session. UNVERIFIED here (believed supported; confirm in
  stage 3 design before relying on it).
- **SQLite WAL mode / busy_timeout under ~50 concurrent writers**: not researched. UNVERIFIED;
  must be measured in stage 6 concurrency test.
- **jalaali-js leap-year algorithm details**: README API names only; algorithm not read.
- **WCAG 2.2 RTL-specific notes**: the quickref (source 2) has no RTL-specific guidance; RTL
  rules come from W3C i18n (source 5). Quickref fetch returned only the first ~100k of ~207k
  characters, so later sections were not read.
- **npmjs.com page for jalaali-js**: BLOCKED (HTTP 403). Retried via GitHub instead.
- **WebSearch tool**: returned empty result sets for both queries (environment limitation), so
  all findings come from direct WebFetch of primary sources.
