# ADR-0001: Stack and repository layout

Status: accepted at G2 (approved 2026-12-27)

## Context
The human fixed the stack in the intake: React (Vite) SPA, Express REST API, SQLite database, TypeScript on both sides. The site is a Persian RTL campus event ticket booking system (spec 001) with three roles (Guest, Student, Admin), a seat-hold/checkout/payment flow, a simulated card gateway, and a hard requirement that the API contract is frozen before implementation (`api-contract-first` skill, AGENTS.md). Node v24.21 is installed on Windows 11; native module builds on Windows are a known source of setup friction. The MVP targets ~10k accounts, ~50 concurrent users, a few hundred seats per event, single-node deployment (hosting decision deferred to G6).

## Options considered
1. **Single repository, two apps (`src/api`, `src/web`) + `src/shared` + contract-first `api/openapi.yaml`** — one `package.json` workspace-free repo, Express serves the built SPA in production, Vite dev proxy in development. Shared pure TS (enums, error codes, validation rules, formatting) in `src/shared`.
2. **Separate frontend and backend repositories** — more moving parts, duplicated contract types, no shared validation rules; overkill for a single-campus MVP.
3. **Full-stack framework (Next.js / Remix) with server-side rendering** — would co-locate UI and data access, but the human fixed Express + separate SPA; SSR is not needed for a small authenticated booking app and complicates the cookie/CSRF story.
4. **Monorepo tooling (pnpm workspaces / Turborepo)** — useful at scale, but adds configuration and install complexity for two small apps on one machine.

## Decision
- Choose option 1. One repository with:
  - `api/openapi.yaml` (OpenAPI 3.1.0) as the frozen API contract (23 operations); `x-authz` on every operation documents the server-side policy.
  - `src/api/` — Express 5 + TypeScript API; services own SQL; middleware chain: security headers → JSON parse → Origin/CSRF → session → rate limit → zod validate.
  - `src/web/` — React 19 + Vite + TypeScript SPA, React Router, TanStack Query, plain CSS with logical properties.
  - `src/shared/` — pure TS used by both sides: enums (roles, statuses, error codes), validation schemas (zod), formatting helpers. The web app never imports `src/api`; only `src/shared` is common.
  - `db/schema.sql` + `db/seed.ts` (admin seed, demo data), SQLite file under `db/data/` (gitignored).
  - `docs/adr/`, `specs/001/`, `docs/ux/` (stage 2 tokens/flows), `tests/e2e/` (Playwright), `tests/perf/`.
- API listens on `:3001`; Vite dev server on `:5173` proxies `/api` to `:3001`. In production (`NODE_ENV=production`) Express serves `src/web/dist` and falls back to `index.html` for non-`/api` GETs, so cookies are same-origin (no CORS, no cross-site cookie issues).
- No CORS middleware: the SPA and API share an origin in both dev (proxy) and prod. Cross-origin state-changing requests are rejected by the CSRF/Origin check.
- Tests: Vitest + Supertest for API/unit/integration, Playwright + axe-core for E2E and accessibility, `tsc --noEmit` for types, `vite build` size check.
- Contract change policy: `api/openapi.yaml` is frozen after G2; changes need architect + coordinator gate and a version note in the file (`x-contract-version`, `x-frozen`).

## Consequences
- Positive: one install, one type system, shared enums/error codes prevent drift between API and UI; same-origin cookies simplify auth and CSRF; contract is reviewable before code; production serving is one process.
- Negative: single `package.json` mixes API and web dev dependencies; Vite proxy and Express static serving must agree on paths; a future split would need workspace extraction (deferred).
- Neutral: SSR is out of scope; SEO for a login-gated campus site is not a goal. Deployment topology (boxd.sh) remains a G6 decision and is not implied by this ADR.
