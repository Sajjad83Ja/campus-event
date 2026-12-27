// Campus Event — seed script (R37, design §6 "Seeded admin").
//
//   npm run seed
//
// Reads ADMIN_EMAIL and ADMIN_PASSWORD from the environment (a local .env is loaded
// when present; real env vars win). Refuses missing/invalid email or a weak password
// with exit code 1. Upserts exactly one admin (role 'admin', bcryptjs cost 12) by
// normalized email; re-running is idempotent. NEVER prints the password or the hash.
//
// Local development only (skipped when NODE_ENV=production or SEED_DEMO=0/false):
// also ensures a demo student and three published demo events with their seats,
// using deterministic UUIDs so re-runs add nothing. Existing demo rows are left
// untouched (bookings made in local dev survive a re-seed).
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { DEFAULT_DATABASE_PATH } from '@shared/constants';
import { emailSchema, passwordSchema } from '@shared/schemas';
import { openDatabase, REPO_ROOT, resolveDatabasePath, tx, type Db } from '../src/api/db/connection';
import { applySchema } from '../src/api/db/schema';

/** bcrypt cost for stored password hashes (design §6, ADR 0003). */
export const BCRYPT_COST = 12;

export const ADMIN_NAME = 'مدیر سامانه';
export const DEMO_STUDENT_EMAIL = 'student@campus.local';
export const DEMO_STUDENT_NAME = 'دانشجوی نمونه';
/** Synthetic password for the local-dev demo student; never printed. */
const DEMO_STUDENT_DEFAULT_PASSWORD = 'Student1234';

/** Placeholder-style passwords the seed refuses even if they satisfy the length rule. */
const PLACEHOLDER_PASSWORDS = new Set([
  'password1',
  'password123',
  'password1234',
  'admin123',
  'admin1234',
  'changeme',
  'changeme1',
  'changeme123',
  'welcome1',
  'welcome123',
  'qwerty123',
  'letmein123',
  'abc12345',
  '12345678a',
]);

/** Expected, user-facing seed failure (safe to print: never contains the password). */
export class SeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedError';
  }
}

export interface AdminCredentials {
  /** Normalized (trimmed, lowercased) email. */
  email: string;
  password: string;
}

export interface SeedDatabaseInput {
  adminEmail: string;
  adminPassword: string;
  /** Seed the local-dev demo student/events (false in production). */
  demo: boolean;
  demoStudentPassword?: string;
  now?: Date;
}

export interface SeedResult {
  admin: { id: string; email: string; action: 'created' | 'unchanged' | 'password_updated' };
  demo: {
    enabled: boolean;
    student: { id: string; email: string; action: 'created' | 'unchanged' } | null;
    eventsAdded: number;
    seatsAdded: number;
  };
  counts: { users: number; admins: number; events: number; seats: number };
}

/** Normalizes an email the same way registration does (trim + lowercase). */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * Validates ADMIN_EMAIL / ADMIN_PASSWORD (design §6, R37):
 * email must match the registration rule; password must satisfy the shared
 * registration password rule (8–128 chars, at least one letter and one digit)
 * and must not be a known placeholder. Error messages never include the password.
 */
export function validateAdminCredentials(env: Record<string, string | undefined>): AdminCredentials {
  const rawEmail = env.ADMIN_EMAIL;
  if (rawEmail === undefined || rawEmail.trim() === '') {
    throw new SeedError('ADMIN_EMAIL is missing — set it in the environment or in .env');
  }
  const emailResult = emailSchema.safeParse(rawEmail);
  if (!emailResult.success) {
    throw new SeedError('ADMIN_EMAIL is not a valid email address');
  }

  const rawPassword = env.ADMIN_PASSWORD;
  if (rawPassword === undefined || rawPassword === '') {
    throw new SeedError('ADMIN_PASSWORD is missing — set it in the environment or in .env');
  }
  const passwordResult = passwordSchema.safeParse(rawPassword);
  if (!passwordResult.success) {
    throw new SeedError(
      'ADMIN_PASSWORD is weak — it must be 8–128 characters and contain at least one letter and one digit',
    );
  }
  if (PLACEHOLDER_PASSWORDS.has(rawPassword.toLowerCase())) {
    throw new SeedError('ADMIN_PASSWORD is a known placeholder — choose a non-placeholder password');
  }
  return { email: emailResult.data, password: passwordResult.data };
}

/** Deterministic UUID v4-shaped id derived from a label (for idempotent demo rows). */
export function deterministicUuid(label: string): string {
  const bytes = Buffer.from(createHash('sha256').update(`campus-event-demo:${label}`).digest().subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40; // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function hashPassword(password: string): string {
  return bcrypt.hashSync(password, BCRYPT_COST);
}

function passwordMatches(password: string, storedHash: string): boolean {
  try {
    return bcrypt.compareSync(password, storedHash);
  } catch {
    return false;
  }
}

interface DemoEventDef {
  key: string;
  title: string;
  description: string;
  venue: string;
  priceToman: number;
  rows: number;
  seatsPerRow: number;
  daysFromNow: number;
  startHourUtc: number;
  startMinuteUtc: number;
  durationMinutes: number;
}

// Synthetic local-dev content (Persian, user-facing). Times are relative to the run day
// so the events are always in the future on a fresh database.
const DEMO_EVENTS: readonly DemoEventDef[] = [
  {
    key: 'ai-conference',
    title: 'همایش هوش مصنوعی و آینده آموزش',
    description: 'نشست سالانه دانشجویان و استادان درباره کاربردهای هوش مصنوعی در آموزش، پژوهش و زندگی دانشگاهی.',
    venue: 'سالن اصلی دانشگاه',
    priceToman: 120000,
    rows: 5,
    seatsPerRow: 8,
    daysFromNow: 3,
    startHourUtc: 15,
    startMinuteUtc: 30,
    durationMinutes: 150,
  },
  {
    key: 'ui-workshop',
    title: 'کارگاه طراحی رابط کاربری',
    description: 'کارگاه عملی طراحی رابط و تجربه کاربری برای دانشجویان علاقه‌مند به ساخت محصول.',
    venue: 'دانشکده مهندسی، اتاق ۲۰۴',
    priceToman: 85000,
    rows: 4,
    seatsPerRow: 10,
    daysFromNow: 10,
    startHourUtc: 12,
    startMinuteUtc: 0,
    durationMinutes: 180,
  },
  {
    key: 'poetry-night',
    title: 'شب شعر و موسیقی دانشگاه',
    description: 'برنامه فرهنگی دانشجویی با شعرخوانی و اجرای موسیقی زنده.',
    venue: 'آمفی‌تئاتر مرکزی',
    priceToman: 0,
    rows: 6,
    seatsPerRow: 10,
    daysFromNow: 21,
    startHourUtc: 16,
    startMinuteUtc: 0,
    durationMinutes: 120,
  },
];

interface ResolvedDemoEvent extends Omit<DemoEventDef, 'daysFromNow' | 'startHourUtc' | 'startMinuteUtc' | 'durationMinutes'> {
  startAt: string;
  endAt: string;
}

function buildDemoEvents(now: Date): ResolvedDemoEvent[] {
  return DEMO_EVENTS.map((def) => {
    const start = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + def.daysFromNow, def.startHourUtc, def.startMinuteUtc, 0, 0),
    );
    const end = new Date(start.getTime() + def.durationMinutes * 60_000);
    return {
      key: def.key,
      title: def.title,
      description: def.description,
      venue: def.venue,
      priceToman: def.priceToman,
      rows: def.rows,
      seatsPerRow: def.seatsPerRow,
      startAt: start.toISOString(),
      endAt: end.toISOString(),
    };
  });
}

/**
 * Seeds the admin (idempotent upsert by normalized email) and, when `input.demo` is true,
 * the local-dev demo student + published demo events with seats. Runs in one transaction.
 * Throws SeedError (never containing the password) when the email already belongs to a
 * non-admin account — the seed never promotes an existing user (R37).
 */
export function seedDatabase(db: Db, input: SeedDatabaseInput): SeedResult {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const adminEmail = normalizeEmail(input.adminEmail);

  const existingAdmin = db.get<{ id: string; role: string; password_hash: string }>(
    'SELECT id, role, password_hash FROM users WHERE email = ?',
    adminEmail,
  );

  let adminId: string;
  let adminAction: SeedResult['admin']['action'];
  let adminHash: string | null = null;
  if (!existingAdmin) {
    adminId = randomUUID();
    adminAction = 'created';
    adminHash = hashPassword(input.adminPassword);
  } else if (existingAdmin.role !== 'admin') {
    throw new SeedError(
      'ADMIN_EMAIL already belongs to a non-admin account — refusing to promote it; use a different ADMIN_EMAIL',
    );
  } else if (passwordMatches(input.adminPassword, existingAdmin.password_hash)) {
    adminId = existingAdmin.id;
    adminAction = 'unchanged';
  } else {
    adminId = existingAdmin.id;
    adminAction = 'password_updated';
    adminHash = hashPassword(input.adminPassword);
  }

  // Demo student plan (computed before the transaction so hashing does not hold the write lock).
  let studentPlan: { id: string; email: string; action: 'created' | 'unchanged'; hash: string | null } | null = null;
  if (input.demo) {
    const existingStudent = db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', DEMO_STUDENT_EMAIL);
    if (existingStudent) {
      studentPlan = { id: existingStudent.id, email: DEMO_STUDENT_EMAIL, action: 'unchanged', hash: null };
    } else {
      const demoPassword = input.demoStudentPassword ?? DEMO_STUDENT_DEFAULT_PASSWORD;
      if (!passwordSchema.safeParse(demoPassword).success) {
        throw new SeedError('DEMO_STUDENT_PASSWORD is weak — it must be 8–128 characters with a letter and a digit');
      }
      studentPlan = {
        id: deterministicUuid('user:demo-student'),
        email: DEMO_STUDENT_EMAIL,
        action: 'created',
        hash: hashPassword(demoPassword),
      };
    }
  }

  const demoEvents = input.demo ? buildDemoEvents(now) : [];

  return tx(db, () => {
    // --- Admin (R37) ---
    if (adminAction === 'created' && adminHash !== null) {
      db.run(
        'INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        adminId,
        ADMIN_NAME,
        adminEmail,
        adminHash,
        'admin',
        nowIso,
      );
    } else if (adminAction === 'password_updated' && adminHash !== null) {
      db.run(
        "UPDATE users SET password_hash = ? WHERE id = ? AND role = 'admin'",
        adminHash,
        adminId,
      );
    }

    // --- Demo student (local dev only) ---
    if (studentPlan && studentPlan.action === 'created' && studentPlan.hash !== null) {
      db.run(
        'INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        studentPlan.id,
        DEMO_STUDENT_NAME,
        studentPlan.email,
        studentPlan.hash,
        'student',
        nowIso,
      );
    }

    // --- Demo events + seats (local dev only), deterministic ids, insert-if-missing ---
    let eventsAdded = 0;
    let seatsAdded = 0;
    const insertSeat = db.prepare(
      'INSERT INTO seats (id, event_id, row_label, seat_number, label, status) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const def of demoEvents) {
      const eventId = deterministicUuid(`event:${def.key}`);
      const existing = db.get<{ id: string }>('SELECT id FROM events WHERE id = ?', eventId);
      if (existing) continue;
      db.run(
        `INSERT INTO events (id, title, description, venue, start_at, end_at, price_toman, status, rows, seats_per_row, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'published', ?, ?, ?, ?)`,
        eventId,
        def.title,
        def.description,
        def.venue,
        def.startAt,
        def.endAt,
        def.priceToman,
        def.rows,
        def.seatsPerRow,
        nowIso,
        nowIso,
      );
      eventsAdded += 1;
      for (let r = 0; r < def.rows; r += 1) {
        const rowLabel = String.fromCharCode(65 + r);
        for (let n = 1; n <= def.seatsPerRow; n += 1) {
          const label = `${rowLabel}-${n}`;
          insertSeat.run(deterministicUuid(`seat:${def.key}:${label}`), eventId, rowLabel, n, label, 'available');
          seatsAdded += 1;
        }
      }
    }

    const count = (sql: string): number => db.get<{ n: number }>(sql)?.n ?? 0;
    const counts = {
      users: count('SELECT COUNT(*) AS n FROM users'),
      admins: count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),
      events: count('SELECT COUNT(*) AS n FROM events'),
      seats: count('SELECT COUNT(*) AS n FROM seats'),
    };

    return {
      admin: { id: adminId, email: adminEmail, action: adminAction },
      demo: {
        enabled: input.demo,
        student: studentPlan ? { id: studentPlan.id, email: studentPlan.email, action: studentPlan.action } : null,
        eventsAdded,
        seatsAdded,
      },
      counts,
    };
  });
}

export interface SeedCliOptions {
  /** Environment to read; defaults to process.env (with .env loaded if present). */
  env?: Record<string, string | undefined>;
  /** Defaults to env.DATABASE_PATH (repo-root relative) or db/data/app.db. */
  databasePath?: string;
  now?: Date;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

/**
 * CLI implementation behind `npm run seed`. Returns the process exit code:
 * 0 = success, 1 = refused (missing/invalid credentials) or failure.
 * Output never contains the admin password, the demo password or any hash.
 */
export function runSeedCli(options: SeedCliOptions = {}): number {
  const out = options.stdout ?? ((line: string) => console.log(line));
  const err = options.stderr ?? ((line: string) => console.error(line));
  const env = options.env ?? process.env;

  if (!options.env) {
    try {
      process.loadEnvFile(resolve(REPO_ROOT, '.env'));
    } catch {
      // No .env file: environment variables only.
    }
  }

  let db: Db | null = null;
  try {
    const credentials = validateAdminCredentials(env);
    const databasePath = resolveDatabasePath(options.databasePath ?? env.DATABASE_PATH ?? DEFAULT_DATABASE_PATH);
    const demoEnabled = env.NODE_ENV !== 'production' && env.SEED_DEMO !== '0' && env.SEED_DEMO !== 'false';
    const demoStudentPassword =
      env.DEMO_STUDENT_PASSWORD !== undefined && env.DEMO_STUDENT_PASSWORD !== ''
        ? env.DEMO_STUDENT_PASSWORD
        : undefined;

    db = openDatabase(databasePath);
    applySchema(db);
    const result = seedDatabase(db, {
      adminEmail: credentials.email,
      adminPassword: credentials.password,
      demo: demoEnabled,
      demoStudentPassword,
      now: options.now ?? new Date(),
    });

    out(`seed: schema ready (${databasePath})`);
    out(`seed: admin ${result.admin.email} (${result.admin.action})`);
    if (result.demo.enabled) {
      out(`seed: demo events added=${result.demo.eventsAdded} seats added=${result.demo.seatsAdded}`);
      if (result.demo.student) {
        out(`seed: demo student ${result.demo.student.email} (${result.demo.student.action})`);
      }
    } else {
      out('seed: demo data skipped (NODE_ENV=production or SEED_DEMO=0)');
    }
    out(
      `seed: done — users=${result.counts.users} admins=${result.counts.admins} events=${result.counts.events} seats=${result.counts.seats}`,
    );
    return 0;
  } catch (e) {
    if (e instanceof SeedError) {
      err(`seed: error: ${e.message}`);
    } else {
      const detail = e instanceof Error ? e.message : 'unknown error';
      err(`seed: error: seeding failed (${detail})`);
    }
    return 1;
  } finally {
    db?.close();
  }
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const a = resolve(entry);
  const b = resolve(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  process.exitCode = runSeedCli();
}
