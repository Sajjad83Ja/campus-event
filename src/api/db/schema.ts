// Applies db/schema.sql (design §3 DDL) to a connection. The SQL file is resolved
// relative to the repository root (via this module's location), never the cwd.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REPO_ROOT, type Db } from './connection';

/** Bumped when db/schema.sql changes shape; exposed for health/diagnostics. */
export const SCHEMA_VERSION = 1;

/** Tables created by db/schema.sql, in dependency order. */
export const SCHEMA_TABLES = [
  'users',
  'sessions',
  'login_attempts',
  'events',
  'seats',
  'holds',
  'hold_seats',
  'orders',
  'payment_attempts',
  'idempotency_keys',
  'tickets',
] as const;

export type SchemaTable = (typeof SCHEMA_TABLES)[number];

/** Absolute path of db/schema.sql. */
export const SCHEMA_PATH = resolve(REPO_ROOT, 'db', 'schema.sql');

let cachedSchemaSql: string | null = null;

/** Reads db/schema.sql from disk (cached after the first read). */
export function loadSchemaSql(): string {
  if (cachedSchemaSql === null) {
    cachedSchemaSql = readFileSync(SCHEMA_PATH, 'utf8');
  }
  return cachedSchemaSql;
}

/**
 * Executes db/schema.sql against `db`. Every statement uses IF NOT EXISTS, so
 * applying it twice is safe. Must not be called inside a transaction
 * (PRAGMA journal_mode = WAL cannot change inside one).
 */
export function applySchema(db: Db): void {
  db.exec(loadSchemaSql());
}

/** Lists the user tables currently present in the database (sorted). */
export function listTables(db: Db): string[] {
  const rows = db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  return rows.map((row) => row.name);
}

/** True when every table from db/schema.sql exists in the database. */
export function hasSchema(db: Db): boolean {
  const present = new Set(listTables(db));
  return SCHEMA_TABLES.every((table) => present.has(table));
}
