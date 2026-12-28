// Playwright global teardown: stop both temp servers, run the data invariants (I1–I5) against
// each E2E database, write reports/e2e/invariants.json, delete the temp databases, and fail the
// run (throw) when any invariant row was reported.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { removeTempDatabase } from '../../scripts/perf/server.mjs';
import {
  DEFAULT_PORT,
  SHORT_PORT,
  STATE_FILE,
  readStateOrNull,
  type E2eState,
} from './support/state';

const REPO_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const REPORTS_DIR = join(REPO_ROOT, 'reports', 'e2e');
const INVARIANTS_SQL_PATH = join(REPO_ROOT, 'db', 'invariants.sql');

const delay = (ms: number): Promise<void> => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

interface InvariantViolation {
  invariant: string;
  check_name: string;
  ref_id: string | null;
  detail: string | null;
}

interface ProfileInvariantResult {
  profile: 'default' | 'short';
  database: string;
  clean: boolean;
  violationCount: number;
  violations: InvariantViolation[];
}

interface InvariantReport {
  generatedAt: string;
  source: string;
  allClean: boolean;
  totalViolations: number;
  databases: ProfileInvariantResult[];
}

function killPid(pid: number | null | undefined): void {
  if (!pid) return;
  try {
    process.kill(pid);
  } catch {
    // Already gone.
  }
}

async function isPortListening(port: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 800);
  try {
    const response = await fetch(`http://localhost:${port}/api/health`, { signal: controller.signal });
    await response.text().catch(() => undefined);
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForPortFree(port: number, timeoutMs = 6000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortListening(port))) return;
    await delay(150);
  }
}

/**
 * Triggers the app's lazy hold-expiry path (GET /api/events runs expireDueHoldsInTx) so the
 * invariant check reflects the app's own "after lazy expiry / sweep ran" contract (I5).
 */
async function settleLazyExpiry(baseUrl: string): Promise<void> {
  try {
    const response = await fetch(`${baseUrl}/api/events?pageSize=1`, { signal: AbortSignal.timeout(3000) });
    await response.text().catch(() => undefined);
  } catch {
    // Server may already be unreachable; the invariant check will report what it finds.
  }
}

function checkInvariants(databasePath: string): InvariantViolation[] {
  const sql = readFileSync(INVARIANTS_SQL_PATH, 'utf8');
  const db = new DatabaseSync(databasePath);
  try {
    const rows = db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      invariant: String(row.invariant),
      check_name: String(row.check_name),
      ref_id: row.ref_id === null || row.ref_id === undefined ? null : String(row.ref_id),
      detail: row.detail === null || row.detail === undefined ? null : String(row.detail),
    }));
  } finally {
    db.close();
  }
}

export default async function globalTeardown(): Promise<void> {
  const state: E2eState | null = readStateOrNull();
  if (!state) return;

  // 1. Let lazy expiry settle any due holds, then stop both servers.
  await settleLazyExpiry(state.defaultBaseUrl);
  await settleLazyExpiry(state.shortBaseUrl);

  killPid(state.pids.default);
  killPid(state.pids.short);
  await waitForPortFree(DEFAULT_PORT);
  await waitForPortFree(SHORT_PORT);

  // 2–3. Run invariants against both databases before deleting them, write the evidence file,
  // and always remove the temp databases + state file (no credentials left behind) — even if
  // the invariant check itself throws.
  let report: InvariantReport | null = null;
  try {
    const results: ProfileInvariantResult[] = [];
    for (const [profile, databasePath] of [
      ['default', state.defaultDatabasePath],
      ['short', state.shortDatabasePath],
    ] as const) {
      try {
        const violations = checkInvariants(databasePath);
        results.push({
          profile,
          database: `${profile}.sqlite`,
          clean: violations.length === 0,
          violationCount: violations.length,
          violations,
        });
      } catch (error) {
        results.push({
          profile,
          database: `${profile}.sqlite`,
          clean: false,
          violationCount: -1,
          violations: [
            {
              invariant: 'ERROR',
              check_name: 'invariants_check_failed',
              ref_id: null,
              detail: error instanceof Error ? error.message : String(error),
            },
          ],
        });
      }
    }

    report = {
      generatedAt: new Date().toISOString(),
      source: 'db/invariants.sql (I1–I5)',
      allClean: results.every((result) => result.clean),
      totalViolations: results.reduce((sum, result) => sum + Math.max(result.violationCount, 0), 0),
      databases: results,
    };
    mkdirSync(REPORTS_DIR, { recursive: true });
    writeFileSync(join(REPORTS_DIR, 'invariants.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(
      `[e2e] invariants: ${report.allClean ? 'clean' : 'VIOLATIONS FOUND'} (${report.totalViolations} row(s))`,
    );
  } finally {
    // Remove temp databases and the state file (no credentials left behind).
    removeTempDatabase(state.defaultDatabasePath);
    removeTempDatabase(state.shortDatabasePath);
    rmSync(STATE_FILE, { force: true });
  }

  // 4. A dirty database must fail the run — only after invariants.json is on disk and the temp
  // databases/state file have been removed above.
  if (report !== null && !report.allClean) {
    throw new Error(
      `E2E invariants violated: ${report.totalViolations} row(s) — see reports/e2e/invariants.json`,
    );
  }
}
