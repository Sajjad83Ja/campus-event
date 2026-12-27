# Gate packet — G2 Design approved (UX+architecture)

- Date: 2026-12-27 (UTC) · Lane: critical · Spec: `specs/001/`
- Prepared by: orchestrator (from ux-ui-designer + web-architect output)

## Decision needed (one question)
Approve the UX/UI design direction («رویداد کالج», art direction «کاشی و پوستر», tokens, flows, prototypes) **and** the architecture (`design.md` + `api/openapi.yaml` 23 operations frozen + ADRs 0001–0006 + threat model) so Stage 4 planning can start?

## What changed (files)
**Stage 2 — UX/UI (`ux-ui-designer`)**
- `docs/ux/reference-board.md` — 7 references (evand, tiwall, cinematicket, sharif.edu, Eventbrite, DICE, Stripe Checkout pattern), font decision, 12-item "what we reject" anti-AI-slop list.
- `docs/ux/art-direction.md` — identity «کاشی و پوستر» (tile glaze & playbill): paper `#EEF1EC`, lapis `#1B3A6B/#12294C` flat field, saffron `#F2B01E` single accent, turquoise success, pomegranate error; Lalezar (display) + Vazirmatn (body/UI), both OFL 1.1 self-hosted woff2; playbill block + perforated ticket motif; no hero dead space, no uniform card grid, no emoji, no 3D.
- `docs/ux/design-tokens.md` + `docs/ux/tokens.json` — CSS custom properties, spacing, radii, shadows, focus ring (2px ink + 2px saffron halo), RTL logical conventions, Persian digits/Jalali/Toman rules.
- `docs/ux/flows/01-browse-to-ticket.md`, `02-auth.md`, `03-admin.md`; `docs/ux/screen-states.md` (loading/empty/partial/error/success/401/403/offline/404 per screen).
- `prototypes/` — 7 clickable RTL prototypes: `index.html`, `event.html` (keyboard seat map), `hold-checkout.html` (countdown), `gateway.html` (4 outcomes), `tickets.html`, `auth.html`, `admin.html` + `assets/styles.css`, `assets/app.js`, fonts.
- `docs/ux/screens/` — 20 PNGs: 14 required (desktop 1280×900 + mobile 375×812 for each page) + 6 state captures (gateway success/declined/timeout/cancelled, auth-errors, hold-expired).
- `docs/ux/critique-round-1.md`, `critique-round-2.md`, `prototype-notes.md` — two critique-fix rounds done.

**Stage 3 — Architecture (`web-architect`)**
- `specs/001/design.md` (554 lines) — architecture overview, directory layout, full SQLite DDL, atomic claim transaction, state→SQL transitions, invariant SQL for I1–I5, auth/session/CSRF/rate-limit design, simulated gateway + idempotency, error catalogue in Persian, security headers, frontend architecture, NFR plan, env vars.
- `api/openapi.yaml` — OpenAPI 3.1.0, 23 operations, every operation with `x-authz`, YAML lint passed.
- `docs/adr/0001`–`0006` — stack/layout; `node:sqlite` + concurrency/no-double-booking; session auth/CSRF/rate limiting; simulated payment + idempotency; Jalali/RTL formatting; frontend state/styling.
- `specs/001/threat-model.md` (STRIDE + abuse cases + residual risks + Stage 6 verification list).
- `specs/001/permission-matrix.md` (23 operations × Guest / Student-owner / Student-other / Admin).
- `specs/001/test-strategy.md` (traceability for all Must + concurrency ≥100 parallel claims/seat + rate-limit + time-control tests).

## Evidence (tests/screenshots/reports)
- 20 prototype screenshots in `docs/ux/screens/`; orchestrator reviewed index/event/gateway desktop + index mobile: Persian glyphs render with Lalezar/Vazirmatn, RTL layout correct, seat map shows available/held/sold/selected with legend, gateway is a distinct surface with LTR card inputs and Persian-digit amount.
- Prototype functional checks by the designer (scripted Playwright, zero page errors): keyboard seat navigation (arrows/Enter, aria-pressed/label, aria-disabled on sold), 6-seat cap message, hold navigation, all four gateway outcomes, search empty state.
- Critique rounds: round 1 found a `[hidden]` override bug (phantom alert boxes), seat map below the fold, mobile filter eating first screen, mobile admin table collapse, mobile nav loss → all fixed; round 2 caught/fixed 3 regressions; remaining items are polish notes for build (countdown weight 700, admin create on its own route).
- Architecture checks: `api/openapi.yaml` — 1817 lines, 0 tabs, `openapi: 3.1.0` and `paths:` at col 0, 23 operationIds, 23 `x-authz`, yamllint successful.

## Risks / open questions
- **Architect runs:** first two attempts stalled in research and wrote nothing; recorded in run log as fallback, fresh write-first retry succeeded (outputs verified on disk + lint).
- **Unverified items carried to Stage 5/6:** SQLite partial unique index `CREATE UNIQUE INDEX ... WHERE active=1` on the bundled `node:sqlite` SQLite (backstop only; primary guarantee is the conditional `UPDATE` in `BEGIN IMMEDIATE`); WAL + `busy_timeout` under 100+ concurrent claims on Windows; exact `DatabaseSync` API surface (`changes`, PRAGMA reads) in Node 24.21; bcryptjs cost-12 timing; `Intl fa-IR-u-ca-persian` data in target browsers (runtime probe + jalaali-js fallback); jalaali-js leap-year tests.
- **Not verified in UX:** real screen-reader pass (NVDA/VoiceOver) — Stage 6 per NFR; only keyboard + aria programmatically checked. Loading skeletons, 403 and 404 pages are specified as CSS classes/states, no standalone prototype HTML.
- **Design choices needing your eye at G2:** (1) product name «رویداد کالج»; (2) the playbill-block visual identity and Lalezar display + Vazirmatn body pairing; (3) stack decisions: `node:sqlite` `DatabaseSync` (Node 24 built-in) instead of better-sqlite3; `bcryptjs` cost 12; CSRF = Origin/Referer check + double-submit cookie/header; React Router v7 + TanStack Query v5 + plain CSS with logical properties (no CSS framework); self-hosted fonts; (4) timeout test-card rule (deadline `min(now+PAYMENT_TIMEOUT_SECONDS, hold.expires_at)`; tests set `PAYMENT_TIMEOUT_SECONDS=1`); (5) `GET /api/events/{id}` returns 404 for drafts/cancelled for non-admins; (6) register with unknown fields (role/isAdmin) is rejected 400 (stricter than "ignored").
- Deploy is still a separate G6 + explicit human decision; nothing deployed.

## Recommendation
Approve G2. Try the prototypes on your phone (`prototypes/index.html` → «دیدن جزئیات و انتخاب صندلی» → pick seats → gateway with the test cards), then approve the art direction and the frozen API contract.

## Human decision: approve / request changes / reject — name, date
APPROVED — Sajjad (via AskUserQuestion), 2026-12-27. UX art direction + frozen api/openapi.yaml + design.md approved.
