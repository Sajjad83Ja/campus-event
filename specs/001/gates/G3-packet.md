# Gate packet — G3 Plan approved

- Date: 2026-12-27 (UTC) · Lane: critical · Spec: `specs/001/tasks.md`
- Prepared by: orchestrator (from planner output)

## Decision needed (one question)
Approve the task board `specs/001/tasks.md` (18 tasks: A=4 foundations, B=9 parallel in two lanes, C=5 integration/verification; risk tags; R1–R61 traceability; estimates) so Stage 5 build can start?

## What changed (files)
- `specs/001/tasks.md` (174 lines) — the orchestrator-parsed 8-column board (`| ID | Task | Owner | Group | Files | Depends | Risk | State |`), per-task cards with goal / files / Done-when / tests (`@R<n>`), requirement→task traceability table for R1–R61 (R59–R61 = Could, no task), estimate & sequencing (critical path, two parallel lanes), definition of done.

## Evidence (tests/screenshots/reports)
- `orchestrator/board.py counts` parsed the table: `todo: 18, in_progress: 0, in_review: 0, changes_requested: 0, merged: 0, blocked: 0`.
- `orchestrator/board.py ready` reports the only initially ready task: **A1** (api-engineer, workspace scaffold + shared contracts).
- Planner self-check: every row has 8 cells, no `|` inside cells, all Depends IDs exist, dependency graph acyclic.
- Early env verification (orchestrator, in-memory `node:sqlite`, Node 24.21): `DatabaseSync` works, SQLite 3.53.4, partial unique index `CREATE UNIQUE INDEX … WHERE` is enforced, `run().changes` present, PRAGMA reads OK — three design UNVERIFIED items resolved ahead of build.

## Risks / open questions
- **Critical-risk tasks** (human review on every PR per lane rule): A2 (schema), A4 (auth), B2 (holds/concurrency), B3 (payments), B4 (tickets/admin, roles), B8 (checkout/gateway UI), B9 (admin UI), C1 (E2E), C3 (integration wiring).
- **Max 2 active agents:** two lanes run in parallel — backend (A1→A2→A3→A4→B1→B2→B3→B4→C3) and frontend (B5→B6→B7→B8→B9). B8 waits for B3; B9 waits for B4 (live payment/admin APIs). Lane switch has a small handoff idle time when the other lane catches up.
- **Frontend tasks use stub-free real API** against the frozen `api/openapi.yaml`; type definitions in `src/web/src/api/types.gen.ts` are hand-maintained in B5 and checked by `tsc`.
- **Scope unchanged:** no task for Could requirements R59–R61; no deploy task (deploy remains a separate G6 + explicit human decision).
- **Stage 5 execution:** Agent Team with max 2 teammates (frontend side + backend side) sharing the board; each task on its own branch, tests attached, `code-reviewer` approves before the orchestrator merges (writer never approves own work). If teams fail, fall back to sequential subagents and record it honestly.
- **Environment note:** `npm install` will fetch dependencies from the registry at build time (React, Vite, Express, zod, bcryptjs, TanStack Query, vitest, supertest, Playwright, axe-core); no secrets involved.

## Recommendation
Approve G3 as written. The plan keeps risk-tagged, single-owner tasks small enough for one agent turn, builds backend and frontend in parallel on disjoint files, and puts the concurrency/idempotency proofs (B2, B3) on the critical path before any UI depends on them.

## Human decision: approve / request changes / reject — name, date
APPROVED — Sajjad (via AskUserQuestion), 2026-12-27.
