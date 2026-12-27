// Auth service: register, login, logout business logic (design §6; R1–R7, R9, R37).
// All DB access is parameterized; passwords are hashed with bcryptjs and never logged/returned.
import type { LoginInput, RegisterInput } from '@shared/schemas';
import type { Config } from '../../config';
import { tx, type Db } from '../../db/connection';
import { DEFAULT_BCRYPT_ROUNDS, dummyVerify, hashPassword, verifyPassword } from '../../auth/passwords';
import { createSession, deleteSessionById } from '../../auth/sessions';
import type { PublicUser } from '../../auth/types';
import { generateCsrfToken } from '../../lib/csrf-token';
import { newId } from '../../lib/ids';
import { toIso, type Clock } from '../../lib/time';
import { unauthorized } from '../../middleware/errors';
import {
  checkAuthIpRate,
  checkLoginEmailRate,
  clearLoginFails,
  recordAuthIp,
  recordLoginFail,
} from '../../middleware/rate-limit';

export interface AuthServiceOptions {
  /** bcrypt cost for new password hashes; defaults to 12 (tests may lower it). */
  bcryptRounds?: number;
}

export interface AuthSessionResult {
  user: PublicUser;
  /** Raw session token for the `sid` cookie (DB stores sha256 of it). Never log. */
  sessionToken: string;
  /** Fresh double-submit token for the `csrf` cookie. Never log. */
  csrfToken: string;
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: string;
  created_at: string;
}

interface UserAuthRow extends UserRow {
  password_hash: string;
}

function toRole(value: string): PublicUser['role'] {
  if (value === 'admin' || value === 'student') return value;
  throw new Error(`Unexpected user role in database: ${value}`);
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: toRole(row.role),
    createdAt: row.created_at,
  };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function findUserForLogin(db: Db, email: string): UserAuthRow | undefined {
  return db.get<UserAuthRow>(
    'SELECT id, name, email, role, password_hash, created_at FROM users WHERE email = ?',
    email,
  );
}

/**
 * Registers a student account and starts a session (R1–R3).
 * Order: IP rate limit -> record register_ip -> hash password -> insert user (role hard-coded
 * 'student') + session in one transaction. Duplicate email (COLLATE NOCASE UNIQUE) surfaces as
 * DbError EMAIL_TAKEN -> 409 via the error handler.
 */
export function registerUser(
  db: Db,
  cfg: Config,
  input: RegisterInput,
  ip: string,
  now: Clock,
  options: AuthServiceOptions = {},
): AuthSessionResult {
  checkAuthIpRate(db, cfg, ip, now);
  recordAuthIp(db, ip, 'register_ip', now);

  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  const rounds = options.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;
  const passwordHash = hashPassword(input.password, rounds);
  const userId = newId();
  const createdAt = toIso(now());

  const sessionToken = tx(db, () => {
    db.run(
      "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'student', ?)",
      userId,
      name,
      email,
      passwordHash,
      createdAt,
    );
    return createSession(db, userId, cfg, now);
  });

  return {
    user: { id: userId, name, email, role: 'student', createdAt },
    sessionToken,
    csrfToken: generateCsrfToken(),
  };
}

/**
 * Authenticates with email + password and starts a fresh session (R4, R5, R7).
 * Order: IP rate limit -> email lockout (BEFORE password verification, so the correct password is
 * also rejected while locked) -> record login_ip -> look up user -> dummy compare for unknown
 * emails -> verify password -> clear email failures + create a new session token.
 * Unknown email and wrong password both throw the identical 401 INVALID_CREDENTIALS.
 */
export function loginUser(
  db: Db,
  cfg: Config,
  input: LoginInput,
  ip: string,
  now: Clock,
): AuthSessionResult {
  const email = normalizeEmail(input.email);

  checkAuthIpRate(db, cfg, ip, now);
  checkLoginEmailRate(db, cfg, email, now);
  recordAuthIp(db, ip, 'login_ip', now);

  const row = findUserForLogin(db, email);
  if (!row) {
    dummyVerify(input.password);
    recordLoginFail(db, email, ip, now);
    throw unauthorized('INVALID_CREDENTIALS');
  }

  if (!verifyPassword(input.password, row.password_hash)) {
    recordLoginFail(db, email, ip, now);
    throw unauthorized('INVALID_CREDENTIALS');
  }

  const sessionToken = tx(db, () => {
    clearLoginFails(db, email);
    return createSession(db, row.id, cfg, now);
  });

  return {
    user: toPublicUser(row),
    sessionToken,
    csrfToken: generateCsrfToken(),
  };
}

/** Deletes the server-side session row for a logout (R6). */
export function logoutSession(db: Db, sessionId: string): void {
  deleteSessionById(db, sessionId);
}
