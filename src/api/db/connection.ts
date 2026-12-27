// SQLite adapter over Node's built-in `node:sqlite` (`DatabaseSync`) — ADR 0002, design §3/§4.
//
// Exports used by services, middleware and scripts:
//   openDatabase(path)      open a connection (creates the parent dir, sets per-connection PRAGMAs)
//   getDb(path?) / closeDb  process-wide singleton accessor (tests should use openDatabase + temp files)
//   tx(db, fn)              BEGIN IMMEDIATE -> fn() -> COMMIT, ROLLBACK on throw (nested calls use SAVEPOINT)
//   mapSqliteError(err)     SQLite / domain errors -> typed DbError (code from src/shared/error-codes.ts)
//   resolveDatabasePath(p)  resolve a DATABASE_PATH value relative to the repo root
//
// Parameterized statements only (`?` placeholders). Never use INSERT OR REPLACE.
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import { DEFAULT_DATABASE_PATH } from '@shared/constants';
import { ERROR_MESSAGES, ERROR_STATUS, type ErrorCode } from '@shared/error-codes';

/** Repository root, derived from this file's location (never from `process.cwd()`). */
export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Value accepted as a bound `?` parameter. */
export type SqlValue = SQLInputValue;
/** Row returned by `get`/`all` (null-prototype object keyed by column name). */
export type Row = Record<string, SQLOutputValue>;

export interface RunResult {
  /** Number of rows inserted/updated/deleted. */
  changes: number;
  lastInsertRowid: number;
}

export interface Statement {
  run(...params: SqlValue[]): RunResult;
  get<T = Row>(...params: SqlValue[]): T | undefined;
  all<T = Row>(...params: SqlValue[]): T[];
}

/**
 * Minimal typed database handle used by every API service (A3–B4).
 * All methods are synchronous and throw typed errors mapped by `mapSqliteError`.
 */
export interface Db {
  /** File path or `:memory:` this connection was opened with. */
  readonly path: string;
  readonly isOpen: boolean;
  /** True while a `tx()` transaction is active on this connection. */
  readonly inTransaction: boolean;
  /** Execute one or more SQL statements (DDL, PRAGMAs, BEGIN/COMMIT). No parameters. */
  exec(sql: string): void;
  prepare(sql: string): Statement;
  run(sql: string, ...params: SqlValue[]): RunResult;
  get<T = Row>(sql: string, ...params: SqlValue[]): T | undefined;
  all<T = Row>(sql: string, ...params: SqlValue[]): T[];
  close(): void;
}

/**
 * Typed application error produced by `mapSqliteError` (and safe to reuse by services).
 * `code`/`status`/`message` match the frozen error catalogue; `retryable` marks transient
 * failures (SQLITE_BUSY / SQLITE_LOCKED) that a caller may retry.
 */
export class DbError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: ErrorCode, options: { retryable?: boolean; cause?: unknown } = {}) {
    super(ERROR_MESSAGES[code], options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'DbError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.retryable = options.retryable ?? false;
  }
}

export function isDbError(value: unknown): value is DbError {
  return value instanceof DbError;
}

// SQLite result codes (https://www.sqlite.org/rescode.html).
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_CONSTRAINT = 19;
const SQLITE_CONSTRAINT_PRIMARYKEY = 1555;
const SQLITE_CONSTRAINT_UNIQUE = 2067;

interface SqliteErrorLike extends Error {
  code: 'ERR_SQLITE_ERROR';
  errcode: number;
  errstr?: string;
}

function isSqliteError(err: unknown): err is SqliteErrorLike {
  return (
    err instanceof Error &&
    (err as { code?: unknown }).code === 'ERR_SQLITE_ERROR' &&
    typeof (err as { errcode?: unknown }).errcode === 'number'
  );
}

function mapConstraintError(errcode: number, message: string): ErrorCode {
  const isUnique =
    errcode === SQLITE_CONSTRAINT_UNIQUE ||
    errcode === SQLITE_CONSTRAINT_PRIMARYKEY ||
    errcode === SQLITE_CONSTRAINT ||
    message.startsWith('UNIQUE constraint failed');
  if (!isUnique) return 'INTERNAL_ERROR'; // CHECK, NOT NULL, FOREIGN KEY -> application bug
  // SQLite reports the constrained columns, e.g. "UNIQUE constraint failed: users.email".
  if (message.includes('users.email')) return 'EMAIL_TAKEN';
  if (message.includes('hold_seats.event_id')) return 'SEAT_UNAVAILABLE'; // ux_active_claim backstop (I1)
  if (message.includes('tickets.seat_id')) return 'SEAT_UNAVAILABLE'; // tickets UNIQUE(seat_id) (I4)
  if (message.includes('seats.event_id')) return 'SEAT_IN_USE'; // duplicate seat label/number on edit
  return 'INTERNAL_ERROR';
}

/**
 * Maps a thrown value to a typed error from the shared catalogue.
 * - `DbError` (already mapped) and non-SQLite errors (e.g. domain `apiError`s) are returned unchanged.
 * - SQLITE_BUSY / SQLITE_LOCKED -> DbError('INTERNAL_ERROR', retryable: true).
 * - UNIQUE violations -> EMAIL_TAKEN / SEAT_UNAVAILABLE / SEAT_IN_USE where the constraint is known,
 *   otherwise INTERNAL_ERROR; CHECK / NOT NULL / FOREIGN KEY and everything else -> INTERNAL_ERROR.
 * The original SQLite error is preserved as `cause`.
 */
export function mapSqliteError(err: unknown): unknown {
  if (err instanceof DbError) return err;
  if (!isSqliteError(err)) return err;

  const errcode = err.errcode;
  const primary = errcode & 0xff;

  if (primary === SQLITE_BUSY || primary === SQLITE_LOCKED) {
    return new DbError('INTERNAL_ERROR', { retryable: true, cause: err });
  }
  if (primary === SQLITE_CONSTRAINT) {
    return new DbError(mapConstraintError(errcode, err.message), { cause: err });
  }
  return new DbError('INTERNAL_ERROR', { cause: err });
}

function wrapStatement(raw: ReturnType<DatabaseSync['prepare']>): Statement {
  const toRunResult = (result: { changes: number | bigint; lastInsertRowid: number | bigint }): RunResult => ({
    changes: Number(result.changes),
    lastInsertRowid: Number(result.lastInsertRowid),
  });
  return {
    run(...params: SqlValue[]): RunResult {
      try {
        return toRunResult(raw.run(...params));
      } catch (err) {
        throw mapSqliteError(err);
      }
    },
    get<T = Row>(...params: SqlValue[]): T | undefined {
      try {
        return raw.get(...params) as T | undefined;
      } catch (err) {
        throw mapSqliteError(err);
      }
    },
    all<T = Row>(...params: SqlValue[]): T[] {
      try {
        return raw.all(...params) as T[];
      } catch (err) {
        throw mapSqliteError(err);
      }
    },
  };
}

/**
 * Opens a SQLite connection. For file databases the parent directory is created if missing.
 * Per-connection PRAGMAs (design §3/§13): busy_timeout = 5000, journal_mode = WAL
 * (harmless no-op on `:memory:`), synchronous = NORMAL, foreign_keys = ON.
 */
export function openDatabase(path: string): Db {
  if (path !== ':memory:' && !path.startsWith('file:')) {
    mkdirSync(dirname(resolve(path)), { recursive: true });
  }
  const raw = new DatabaseSync(path);
  try {
    raw.exec('PRAGMA busy_timeout = 5000');
    raw.exec('PRAGMA journal_mode = WAL');
    raw.exec('PRAGMA synchronous = NORMAL');
    raw.exec('PRAGMA foreign_keys = ON');
  } catch (err) {
    raw.close();
    throw mapSqliteError(err);
  }

  let open = true;
  const db: Db = {
    path,
    get isOpen() {
      return open;
    },
    get inTransaction() {
      return (txStates.get(db)?.depth ?? 0) > 0;
    },
    exec(sql: string): void {
      try {
        raw.exec(sql);
      } catch (err) {
        throw mapSqliteError(err);
      }
    },
    prepare(sql: string): Statement {
      try {
        return wrapStatement(raw.prepare(sql));
      } catch (err) {
        throw mapSqliteError(err);
      }
    },
    run(sql: string, ...params: SqlValue[]): RunResult {
      return db.prepare(sql).run(...params);
    },
    get<T = Row>(sql: string, ...params: SqlValue[]): T | undefined {
      return db.prepare(sql).get<T>(...params);
    },
    all<T = Row>(sql: string, ...params: SqlValue[]): T[] {
      return db.prepare(sql).all<T>(...params);
    },
    close(): void {
      if (!open) return;
      open = false;
      txStates.delete(db);
      raw.close();
    },
  };
  txStates.set(db, { depth: 0 });
  return db;
}

const txStates = new WeakMap<Db, { depth: number }>();

function assertSynchronousResult(result: unknown): void {
  if (
    result !== null &&
    (typeof result === 'object' || typeof result === 'function') &&
    typeof (result as { then?: unknown }).then === 'function'
  ) {
    throw new TypeError('tx() callback must be synchronous: a DatabaseSync transaction cannot span awaits');
  }
}

/**
 * Runs `fn` inside a write transaction on `db` (single connection, synchronous handlers — design §4).
 * - Top level: `BEGIN IMMEDIATE` -> fn() -> `COMMIT`; any throw (or a Promise return) triggers
 *   `ROLLBACK` and the mapped error is rethrown.
 * - Nested call (db.inTransaction already true): wrapped in a SAVEPOINT so an inner failure only
 *   rolls back the inner work; the error is still rethrown to the caller.
 * The callback MUST be synchronous (DatabaseSync cannot await inside a transaction).
 */
export function tx<T>(db: Db, fn: () => T): T {
  const state = txStates.get(db);
  if (!state) throw new Error('tx(): db was not created by openDatabase()');

  if (state.depth > 0) {
    const savepoint = `ce_sp_${state.depth}`;
    db.exec(`SAVEPOINT ${savepoint}`);
    state.depth += 1;
    try {
      const result = fn();
      assertSynchronousResult(result);
      db.exec(`RELEASE ${savepoint}`);
      return result;
    } catch (err) {
      try {
        db.exec(`ROLLBACK TO ${savepoint}`);
        db.exec(`RELEASE ${savepoint}`);
      } catch {
        // SQLite may already have rolled the transaction back; the original error wins.
      }
      throw mapSqliteError(err);
    } finally {
      state.depth -= 1;
    }
  }

  db.exec('BEGIN IMMEDIATE');
  state.depth = 1;
  try {
    const result = fn();
    assertSynchronousResult(result);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // SQLite may already have rolled the transaction back; the original error wins.
    }
    throw mapSqliteError(err);
  } finally {
    state.depth = 0;
  }
}

/** Resolves a DATABASE_PATH value: `:memory:`/`file:` unchanged, absolute unchanged, else relative to the repo root. */
export function resolveDatabasePath(path?: string): string {
  const configured = path ?? process.env.DATABASE_PATH ?? DEFAULT_DATABASE_PATH;
  const value = configured.trim() === '' ? DEFAULT_DATABASE_PATH : configured;
  if (value === ':memory:' || value.startsWith('file:')) return value;
  return isAbsolute(value) ? value : resolve(REPO_ROOT, value);
}

let singleton: Db | null = null;
let singletonPath: string | null = null;

/**
 * Process-wide connection accessor for the API server. `databasePath` defaults to
 * `DATABASE_PATH` (resolved against the repo root) or `db/data/app.db`.
 * Throws if called again with a different path while the singleton is open.
 * Tests should NOT use this: open isolated temp files with `openDatabase(tempFile)`.
 */
export function getDb(databasePath?: string): Db {
  const resolved = resolveDatabasePath(databasePath);
  if (singleton && singleton.isOpen) {
    if (singletonPath !== resolved) {
      throw new Error('getDb(): a singleton connection is already open for a different database path');
    }
    return singleton;
  }
  singleton = openDatabase(resolved);
  singletonPath = resolved;
  return singleton;
}

/** Closes and clears the process-wide connection (no-op if none is open). */
export function closeDb(): void {
  if (singleton) {
    singleton.close();
    singleton = null;
    singletonPath = null;
  }
}
