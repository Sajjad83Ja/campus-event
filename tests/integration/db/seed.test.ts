// Seed script tests (R37, design §6 "Seeded admin").
// Note: R37 also says no API endpoint creates an admin or promotes a student. Those
// API-level assertions live in the auth/admin suites (A4, B4); here we prove the seed is
// the only creator of the admin row and that it refuses to promote an existing student.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BCRYPT_COST,
  DEMO_STUDENT_EMAIL,
  runSeedCli,
  seedDatabase,
  SeedError,
} from '../../../db/seed';
import { openDatabase, type Db } from '../../../src/api/db/connection';
import { checkInvariants } from '../../../src/api/db/invariants';
import { applySchema } from '../../../src/api/db/schema';
import { FIXED_NOW, insertUser, tempDirPath } from './helpers';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const SEED_SCRIPT = join(REPO_ROOT, 'db', 'seed.ts');
const TSX_CLI = join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

const ADMIN_EMAIL_INPUT = '  Admin@Campus.Local  ';
const ADMIN_EMAIL_NORMALIZED = 'admin@campus.local';
const STRONG_PASSWORD = 'StrongPass9x';
const SECOND_PASSWORD = 'AnotherPass7y';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

function newDbPath(): string {
  const dir = tempDirPath();
  cleanups.push(dir.cleanup);
  return dir.path;
}

function openForInspect(path: string): Db {
  const db = openDatabase(path);
  cleanups.push(() => db.close());
  return db;
}

interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
  output: string;
}

function runSeed(
  env: Record<string, string | undefined>,
  dbPath: string,
  now: Date = new Date(FIXED_NOW),
): CliRun {
  const out: string[] = [];
  const err: string[] = [];
  const code = runSeedCli({
    env: {
      ADMIN_EMAIL: ADMIN_EMAIL_INPUT,
      ADMIN_PASSWORD: STRONG_PASSWORD,
      SEED_DEMO: '0', // most tests only need the admin; demo tests override this
      ...env,
    },
    databasePath: dbPath,
    now,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });
  const stdout = out.join('\n');
  const stderr = err.join('\n');
  return { code, stdout, stderr, output: `${stdout}\n${stderr}` };
}

interface AdminRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: string;
  created_at: string;
}

function adminRows(db: Db): AdminRow[] {
  return db.all<AdminRow>("SELECT id, name, email, password_hash, role, created_at FROM users WHERE role = 'admin'");
}

describe('seed @R37', () => {
  it('@R37 creates exactly one admin with a bcrypt cost-12 hash and never prints the password or hash', () => {
    const dbPath = newDbPath();
    const run = runSeed({ SEED_DEMO: '1' }, dbPath);

    expect(run.code).toBe(0);
    expect(run.stdout).toContain(`seed: admin ${ADMIN_EMAIL_NORMALIZED} (created)`);
    expect(run.output).not.toContain(STRONG_PASSWORD);
    expect(run.output).not.toContain('Student1234'); // demo student password is never printed either
    expect(run.output).not.toContain('$2b$');

    const db = openForInspect(dbPath);
    const admins = adminRows(db);
    expect(admins).toHaveLength(1);
    const admin = admins[0];
    if (!admin) throw new Error('expected an admin row');
    expect(admin.email).toBe(ADMIN_EMAIL_NORMALIZED); // trimmed + lowercased
    expect(admin.role).toBe('admin');
    expect(admin.password_hash).not.toBe(STRONG_PASSWORD);
    expect(admin.password_hash).toMatch(/^\$2b\$12\$/);
    expect(bcrypt.getRounds(admin.password_hash)).toBe(BCRYPT_COST);
    expect(bcrypt.compareSync(STRONG_PASSWORD, admin.password_hash)).toBe(true);
    expect(bcrypt.compareSync('WrongPass1', admin.password_hash)).toBe(false);
    expect(admin.created_at).toBe(FIXED_NOW);

    // Demo data (local dev only): one student + three published events with seats, all available.
    const student = db.get<{ role: string; email: string }>('SELECT role, email FROM users WHERE email = ?', DEMO_STUDENT_EMAIL);
    expect(student?.role).toBe('student');
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n).toBe(2);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n).toBe(3);
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM events WHERE status = 'published'")?.n).toBe(3);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats')?.n).toBe(140);
    expect(db.get<{ n: number }>("SELECT COUNT(*) AS n FROM seats WHERE status <> 'available'")?.n).toBe(0);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events WHERE start_at > ?', FIXED_NOW)?.n).toBe(3);

    expect(checkInvariants(db)).toEqual([]);
  });

  it('@R37 re-running the seed is idempotent: same admin id and hash, no duplicate demo rows', () => {
    const dbPath = newDbPath();
    const first = runSeed({ SEED_DEMO: '1' }, dbPath);
    expect(first.code).toBe(0);

    const db = openForInspect(dbPath);
    const before = adminRows(db);
    expect(before).toHaveLength(1);
    const eventIdsBefore = db.all<{ id: string }>('SELECT id FROM events ORDER BY id').map((r) => r.id);

    const second = runSeed({ SEED_DEMO: '1' }, dbPath);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain(`seed: admin ${ADMIN_EMAIL_NORMALIZED} (unchanged)`);
    expect(second.stdout).toContain('demo events added=0 seats added=0');
    expect(second.output).not.toContain(STRONG_PASSWORD);

    const after = adminRows(db);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(before[0]?.id);
    expect(after[0]?.password_hash).toBe(before[0]?.password_hash);
    expect(after[0]?.created_at).toBe(before[0]?.created_at);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n).toBe(2);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n).toBe(3);
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats')?.n).toBe(140);
    expect(db.all<{ id: string }>('SELECT id FROM events ORDER BY id').map((r) => r.id)).toEqual(eventIdsBefore);
    expect(checkInvariants(db)).toEqual([]);
  });

  it('@R37 re-running with a changed password updates only the hash and keeps the same admin id', () => {
    const dbPath = newDbPath();
    expect(runSeed({}, dbPath).code).toBe(0);
    const db = openForInspect(dbPath);
    const original = adminRows(db)[0];
    if (!original) throw new Error('expected an admin row');

    const second = runSeed({ ADMIN_PASSWORD: SECOND_PASSWORD }, dbPath);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain('(password_updated)');
    expect(second.output).not.toContain(SECOND_PASSWORD);

    const updated = adminRows(db);
    expect(updated).toHaveLength(1);
    expect(updated[0]?.id).toBe(original.id);
    expect(updated[0]?.password_hash).not.toBe(original.password_hash);
    expect(bcrypt.compareSync(SECOND_PASSWORD, updated[0]?.password_hash ?? '')).toBe(true);
    expect(bcrypt.compareSync(STRONG_PASSWORD, updated[0]?.password_hash ?? '')).toBe(false);
  });

  it('@R37 refuses missing ADMIN_PASSWORD, missing ADMIN_EMAIL and invalid email (exit 1, no database created)', () => {
    const cases: Array<{ label: string; env: Record<string, string | undefined>; expectStderr: string }> = [
      {
        label: 'missing password',
        env: { ADMIN_PASSWORD: undefined },
        expectStderr: 'ADMIN_PASSWORD is missing',
      },
      {
        label: 'empty password',
        env: { ADMIN_PASSWORD: '' },
        expectStderr: 'ADMIN_PASSWORD is missing',
      },
      {
        label: 'missing email',
        env: { ADMIN_EMAIL: undefined },
        expectStderr: 'ADMIN_EMAIL is missing',
      },
      {
        label: 'invalid email',
        env: { ADMIN_EMAIL: 'not-an-email' },
        expectStderr: 'ADMIN_EMAIL is not a valid email address',
      },
    ];

    for (const c of cases) {
      const dbPath = newDbPath();
      const run = runSeed(c.env, dbPath);
      expect(run.code, c.label).toBe(1);
      expect(run.stderr, c.label).toContain(c.expectStderr);
      expect(run.output, c.label).not.toContain(STRONG_PASSWORD);
      expect(existsSync(dbPath), `${c.label}: no database file should be created`).toBe(false);
    }
  });

  it('@R37 refuses weak passwords (length, letter+digit, placeholder) with exit 1 and never echoes them', () => {
    const tooLong = `A1${'x'.repeat(127)}`; // 129 chars > PASSWORD_MAX
    const weakPasswords = ['Abc1234', 'Abcdefghij', '1234567890', 'password123', tooLong];

    for (const weak of weakPasswords) {
      const dbPath = newDbPath();
      const run = runSeed({ ADMIN_PASSWORD: weak }, dbPath);
      expect(run.code, `password of length ${weak.length} should be refused`).toBe(1);
      expect(run.stderr).toMatch(/ADMIN_PASSWORD is (weak|a known placeholder)/);
      expect(run.output).not.toContain(weak);
      expect(existsSync(dbPath)).toBe(false);
    }

    // Control: an 8-char password with a letter and a digit satisfies the registration rule.
    const okPath = newDbPath();
    const ok = runSeed({ ADMIN_PASSWORD: 'Campus12' }, okPath);
    expect(ok.code).toBe(0);
    expect(ok.output).not.toContain('Campus12');
  });

  it('@R37 refuses to promote an existing student whose email matches ADMIN_EMAIL', () => {
    const dbPath = newDbPath();
    const db = openForInspect(dbPath);
    applySchema(db);
    const existing = insertUser(db, {
      email: ADMIN_EMAIL_NORMALIZED,
      role: 'student',
      passwordHash: '$2b$12$studentfixturehashstudentfixturehashstudentfixturehashstu',
    });

    const run = runSeed({}, dbPath);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain('refusing to promote');
    expect(run.output).not.toContain(STRONG_PASSWORD);

    const row = db.get<{ role: string; password_hash: string }>(
      'SELECT role, password_hash FROM users WHERE id = ?',
      existing.id,
    );
    expect(row?.role).toBe('student');
    expect(row?.password_hash).toBe('$2b$12$studentfixturehashstudentfixturehashstudentfixturehashstu');
    expect(adminRows(db)).toHaveLength(0);
  });

  it('@R37 skips demo data in production or with SEED_DEMO=0', () => {
    for (const env of [{ NODE_ENV: 'production' }, { SEED_DEMO: '0' }, { SEED_DEMO: 'false' }] as const) {
      const dbPath = newDbPath();
      const run = runSeed(env, dbPath);
      expect(run.code, JSON.stringify(env)).toBe(0);
      expect(run.stdout).toContain('demo data skipped');
      const db = openForInspect(dbPath);
      expect(adminRows(db), JSON.stringify(env)).toHaveLength(1);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')?.n).toBe(1);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM events')?.n).toBe(0);
      expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM seats')?.n).toBe(0);
    }
  });

  it('@R37 seedDatabase() is idempotent and throws SeedError (not a password) on a non-admin email conflict', () => {
    const dbPath = newDbPath();
    const db = openForInspect(dbPath);
    applySchema(db);

    const first = seedDatabase(db, {
      adminEmail: ADMIN_EMAIL_INPUT,
      adminPassword: STRONG_PASSWORD,
      demo: false,
      now: new Date(FIXED_NOW),
    });
    expect(first.admin.action).toBe('created');
    expect(first.admin.email).toBe(ADMIN_EMAIL_NORMALIZED);
    expect(first.demo.enabled).toBe(false);

    const second = seedDatabase(db, {
      adminEmail: ADMIN_EMAIL_NORMALIZED,
      adminPassword: STRONG_PASSWORD,
      demo: false,
      now: new Date(FIXED_NOW),
    });
    expect(second.admin.action).toBe('unchanged');
    expect(second.admin.id).toBe(first.admin.id);

    insertUser(db, { email: 'student-owner@campus.test', role: 'student' });
    let caught: unknown;
    try {
      seedDatabase(db, {
        adminEmail: 'student-owner@campus.test',
        adminPassword: STRONG_PASSWORD,
        demo: false,
        now: new Date(FIXED_NOW),
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SeedError);
    expect(String((caught as Error).message)).not.toContain(STRONG_PASSWORD);
    expect(db.get<{ role: string }>('SELECT role FROM users WHERE email = ?', 'student-owner@campus.test')?.role).toBe(
      'student',
    );
  });

  it('@R37 spawned CLI exits 1 on a missing password and 0 on a valid run without leaking secrets', () => {
    expect(existsSync(SEED_SCRIPT)).toBe(true);
    expect(existsSync(TSX_CLI)).toBe(true);

    const baseEnv: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) baseEnv[key] = value;
    }

    // Missing password -> exit 1.
    const missingPath = newDbPath();
    const missing = spawnSync(
      process.execPath,
      [TSX_CLI, '--tsconfig', 'src/api/tsconfig.json', 'db/seed.ts'],
      {
        cwd: REPO_ROOT,
        env: {
          ...baseEnv,
          ADMIN_EMAIL: 'cli-admin@campus.local',
          ADMIN_PASSWORD: '',
          DATABASE_PATH: missingPath,
          NODE_ENV: 'test',
          SEED_DEMO: '0',
        },
        encoding: 'utf8',
        timeout: 60_000,
      },
    );
    expect(missing.status, `spawn stderr: ${missing.stderr}`).toBe(1);
    expect(missing.stderr).toContain('ADMIN_PASSWORD is missing');
    expect(`${missing.stdout}\n${missing.stderr}`).not.toContain('cli-admin');
    expect(existsSync(missingPath)).toBe(false);

    // Valid run -> exit 0, output has the summary but neither password nor hash.
    const validPath = newDbPath();
    const spawnPassword = 'SpawnSecret9z';
    const valid = spawnSync(
      process.execPath,
      [TSX_CLI, '--tsconfig', 'src/api/tsconfig.json', 'db/seed.ts'],
      {
        cwd: REPO_ROOT,
        env: {
          ...baseEnv,
          ADMIN_EMAIL: 'cli-admin@campus.local',
          ADMIN_PASSWORD: spawnPassword,
          DATABASE_PATH: validPath,
          NODE_ENV: 'test',
          SEED_DEMO: '0',
        },
        encoding: 'utf8',
        timeout: 60_000,
      },
    );
    expect(valid.status, `spawn stderr: ${valid.stderr}`).toBe(0);
    expect(valid.stdout).toContain('seed: admin cli-admin@campus.local (created)');
    const combined = `${valid.stdout}\n${valid.stderr}`;
    expect(combined).not.toContain(spawnPassword);
    expect(combined).not.toContain('$2b$');

    const db = openForInspect(validPath);
    const admins = adminRows(db);
    expect(admins).toHaveLength(1);
    expect(bcrypt.compareSync(spawnPassword, admins[0]?.password_hash ?? '')).toBe(true);
  });
});
