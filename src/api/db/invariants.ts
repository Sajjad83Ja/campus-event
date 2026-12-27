// Data invariant checks I1–I5 (design §4.2). Reads db/invariants.sql (resolved relative
// to the repo root) and returns violating rows; empty array means the database is clean.
//
// CLI (`npm run invariants`): prints a summary and exits 1 on any violation, 0 when clean.
// A missing database file (or a file without the schema yet) is treated as clean (exit 0)
// with an explanatory line, so the command is safe to run before `npm run seed`.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase, REPO_ROOT, resolveDatabasePath, type Db } from './connection';
import { hasSchema } from './schema';

export interface InvariantViolation {
  /** 'I1' | 'I1b' | 'I2' | 'I3' | 'I4' | 'I5' */
  invariant: string;
  /** Which sub-check fired, e.g. 'duplicate_active_claim'. */
  check_name: string;
  /** Offending seat / event / hold / ticket id. */
  ref_id: string | null;
  /** Human-readable context (counts, statuses). */
  detail: string | null;
}

/** Absolute path of db/invariants.sql. */
export const INVARIANTS_SQL_PATH = resolve(REPO_ROOT, 'db', 'invariants.sql');

let cachedSql: string | null = null;

/** Reads db/invariants.sql from disk (cached after the first read). */
export function loadInvariantsSql(): string {
  if (cachedSql === null) {
    cachedSql = readFileSync(INVARIANTS_SQL_PATH, 'utf8');
  }
  return cachedSql;
}

/** Runs every invariant query and returns the violating rows ([] when clean). */
export function checkInvariants(db: Db): InvariantViolation[] {
  const rows = db.all<Record<string, unknown>>(loadInvariantsSql());
  return rows.map((row) => ({
    invariant: String(row.invariant),
    check_name: String(row.check_name),
    ref_id: row.ref_id === null || row.ref_id === undefined ? null : String(row.ref_id),
    detail: row.detail === null || row.detail === undefined ? null : String(row.detail),
  }));
}

export interface InvariantsCliOptions {
  /** Defaults to DATABASE_PATH (resolved against the repo root) or db/data/app.db. */
  databasePath?: string;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

/**
 * CLI implementation behind `npm run invariants`. Returns the process exit code:
 * 0 = clean (or no database/schema yet), 1 = at least one violation.
 */
export function runInvariantsCli(options: InvariantsCliOptions = {}): number {
  const out = options.stdout ?? ((line: string) => console.log(line));
  const err = options.stderr ?? ((line: string) => console.error(line));
  const databasePath = resolveDatabasePath(options.databasePath);

  if (databasePath !== ':memory:' && !databasePath.startsWith('file:') && !existsSync(databasePath)) {
    out(`invariants: no database at ${databasePath} yet — treating as clean (exit 0)`);
    return 0;
  }

  const db = openDatabase(databasePath);
  try {
    if (!hasSchema(db)) {
      out(`invariants: database at ${databasePath} has no schema yet — treating as clean (exit 0)`);
      return 0;
    }
    const violations = checkInvariants(db);
    if (violations.length === 0) {
      out('invariants: OK — 0 violations (I1–I5)');
      return 0;
    }
    err(`invariants: FAIL — ${violations.length} violation row(s) (I1–I5)`);
    for (const v of violations) {
      err(`  [${v.invariant}] ${v.check_name} ref=${v.ref_id ?? '-'} ${v.detail ?? ''}`.trimEnd());
    }
    return 1;
  } finally {
    db.close();
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const self = fileURLToPath(import.meta.url);
  const a = resolve(entry);
  const b = resolve(self);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  process.exitCode = runInvariantsCli();
}
