// Server-side opaque session store on the `sessions` table (design §6, ADR 0003; R5, R6, R9).
// The raw token lives only in the `sid` cookie; the DB stores sha256(token) as sessions.id.
// Absolute expiry: now > expires_at. Idle expiry: now - last_seen_at > SESSION_IDLE_HOURS.
// last_seen_at is touched at most once per 60 s to limit write amplification.
import { SESSION_TOUCH_INTERVAL_SECONDS, type UserRole } from '@shared/constants';
import type { Config } from '../config';
import type { Db } from '../db/connection';
import { generateToken, sha256Hex } from '../lib/ids';
import { parseIso, toIso, type Clock } from '../lib/time';
import type { PublicUser } from './types';

export type SessionConfig = Pick<Config, 'sessionAbsoluteMs' | 'sessionIdleMs'>;

const TOUCH_INTERVAL_MS = SESSION_TOUCH_INTERVAL_SECONDS * 1_000;

interface SessionRow {
  session_id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  user_role: string;
  user_created_at: string;
  last_seen_at: string;
  expires_at: string;
}

export type SessionLookup =
  | { status: 'valid'; sessionId: string; user: PublicUser }
  | { status: 'expired' }
  | { status: 'missing' };

function toUserRole(value: string): UserRole {
  if (value === 'admin' || value === 'student') return value;
  throw new Error(`Unexpected user role in database: ${value}`);
}

/**
 * Creates a fresh session row for `userId` and returns the raw opaque token (32 random bytes,
 * base64url = 256 bits). The DB stores only sha256(token) as `sessions.id`.
 */
export function createSession(db: Db, userId: string, cfg: SessionConfig, now: Clock): string {
  const token = generateToken(32);
  const sessionId = sha256Hex(token);
  const t = now();
  const createdAt = toIso(t);
  const expiresAt = toIso(t + cfg.sessionAbsoluteMs);
  db.run(
    'INSERT INTO sessions (id, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)',
    sessionId,
    userId,
    createdAt,
    createdAt,
    expiresAt,
  );
  return token;
}

/**
 * Resolves a raw cookie token to its session and user.
 * - unknown/empty token -> `{ status: 'missing' }` (no DB write)
 * - absolute (`now > expires_at`) or idle (`now - last_seen_at > idle`) expiry -> deletes the row
 *   and returns `{ status: 'expired' }`
 * - otherwise touches `last_seen_at` when at least 60 s have passed since the last touch and
 *   returns `{ status: 'valid', sessionId, user }`
 */
export function findSession(db: Db, rawToken: string, cfg: SessionConfig, now: Clock): SessionLookup {
  if (!rawToken) return { status: 'missing' };
  const sessionId = sha256Hex(rawToken);
  const row = db.get<SessionRow>(
    `SELECT s.id AS session_id, s.last_seen_at, s.expires_at,
            u.id AS user_id, u.name AS user_name, u.email AS user_email,
            u.role AS user_role, u.created_at AS user_created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`,
    sessionId,
  );
  if (!row) return { status: 'missing' };

  const t = now();
  const expiresMs = parseIso(row.expires_at);
  const lastSeenMs = parseIso(row.last_seen_at);
  if (t > expiresMs || t - lastSeenMs > cfg.sessionIdleMs) {
    db.run('DELETE FROM sessions WHERE id = ?', sessionId);
    return { status: 'expired' };
  }
  if (t - lastSeenMs >= TOUCH_INTERVAL_MS) {
    db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', toIso(t), sessionId);
  }
  return {
    status: 'valid',
    sessionId,
    user: {
      id: row.user_id,
      name: row.user_name,
      email: row.user_email,
      role: toUserRole(row.user_role),
      createdAt: row.user_created_at,
    },
  };
}

/** Deletes a session by its stored id (sha256 of the raw token). */
export function deleteSessionById(db: Db, sessionId: string): void {
  db.run('DELETE FROM sessions WHERE id = ?', sessionId);
}

/** Deletes the session identified by a raw cookie token (no-op for empty/unknown tokens). */
export function deleteSession(db: Db, rawToken: string): void {
  if (!rawToken) return;
  deleteSessionById(db, sha256Hex(rawToken));
}

/** Deletes every session for a user (e.g. on account removal). Returns the number of rows deleted. */
export function deleteUserSessions(db: Db, userId: string): number {
  return db.run('DELETE FROM sessions WHERE user_id = ?', userId).changes;
}
