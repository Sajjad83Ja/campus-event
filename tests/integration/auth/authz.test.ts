// Integration tests for the deny-by-default authorization helpers (R46; permission-matrix.md).
// Covers requireAuth, requireRole('admin'), requireOwnerOrAdmin and the service-level
// assertOwnerOrAdmin / getAuth / getAuthUser helpers with every caller role:
// guest, student-owner, student-other and admin (plus 404 for unknown resources).
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ERROR_MESSAGES } from '@shared/error-codes';
import { hashPassword } from '../../../src/api/auth/passwords';
import type { PublicUser } from '../../../src/api/auth/types';
import {
  assertAuth,
  assertOwnerOrAdmin,
  getAuth,
  getAuthUser,
  requireAuth,
  requireOwnerOrAdmin,
  requireRole,
} from '../../../src/api/authz';
import { toIso } from '../../../src/api/lib/time';
import type { Request } from 'express';
import {
  cookieHeader,
  createAuthTestContext,
  getMe,
  loginViaApi,
  registerViaApi,
  setCookieValue,
  START_MS,
  type AuthTestContext,
} from './helpers';

const PERSIAN_RE = /[\u0600-\u06FF]/;
const HOUR_MS = 3_600_000;

function ownerParam(req: Request): string | null {
  const raw: unknown = req.params.ownerId;
  if (typeof raw !== 'string' || raw === 'missing') return null;
  return raw;
}

const contexts: AuthTestContext[] = [];

function newContext(): AuthTestContext {
  const ctx = createAuthTestContext({
    extraMount: (api) => {
      api.get('/probe/auth', requireAuth, (_req, res) => {
        const auth = assertAuth(res);
        res.status(200).json({ userId: auth.user.id, sessionId: auth.sessionId });
      });
      api.get('/probe/me-user', requireAuth, (_req, res) => {
        res.status(200).json({ user: getAuthUser(res), hasAuth: getAuth(res) !== null });
      });
      api.get('/probe/admin', requireAuth, requireRole('admin'), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      api.get('/probe/admin-inline', requireRole('admin'), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      api.get('/probe/deny-all', requireAuth, requireRole(), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      api.get('/probe/owned/:ownerId', requireAuth, requireOwnerOrAdmin(ownerParam), (_req, res) => {
        res.status(200).json({ ok: true });
      });
      api.get(
        '/probe/hold/:ownerId',
        requireAuth,
        requireOwnerOrAdmin(ownerParam, { notFoundCode: 'HOLD_NOT_FOUND' }),
        (_req, res) => {
          res.status(200).json({ ok: true });
        },
      );
      api.get(
        '/probe/owned-no-admin/:ownerId',
        requireAuth,
        requireOwnerOrAdmin((req) => ownerParam(req) ?? '', { allowAdmin: false }),
        (_req, res) => {
          res.status(200).json({ ok: true });
        },
      );
    },
  });
  contexts.push(ctx);
  return ctx;
}

afterEach(() => {
  while (contexts.length > 0) contexts.pop()?.cleanup();
});

interface Actors {
  studentA: Awaited<ReturnType<typeof registerViaApi>>;
  studentB: Awaited<ReturnType<typeof registerViaApi>>;
  adminId: string;
  adminSid: string;
}

async function createActors(ctx: AuthTestContext): Promise<Actors> {
  const studentA = await registerViaApi(ctx.app);
  const studentB = await registerViaApi(ctx.app);
  const adminId = randomUUID();
  ctx.db.run(
    "INSERT INTO users (id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    adminId,
    'مدیر سامانه',
    'admin@campus.edu',
    hashPassword('AdminPass1', 4),
    toIso(START_MS),
  );
  const login = await loginViaApi(ctx.app, 'admin@campus.edu', 'AdminPass1');
  expect(login.status).toBe(200);
  const adminSid = setCookieValue(login, 'sid');
  if (!adminSid) throw new Error('admin sid missing');
  return { studentA, studentB, adminId, adminSid };
}

function get(app: AuthTestContext['app'], path: string, sid: string | null) {
  const req = request(app).get(path);
  return sid === null ? req : req.set('Cookie', cookieHeader({ sid }));
}

describe('authorization helpers @R46', () => {
  it('@R46 requireAuth: guest -> 401 UNAUTHENTICATED, expired -> 401 SESSION_EXPIRED, any role -> 200', async () => {
    const ctx = newContext();
    const { studentA, adminSid } = await createActors(ctx);

    const guest = await get(ctx.app, '/api/probe/auth', null);
    expect(guest.status).toBe(401);
    expect(guest.body).toEqual({
      error: { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED },
    });

    const student = await get(ctx.app, '/api/probe/auth', studentA.sid);
    expect(student.status).toBe(200);
    expect((student.body as { userId: string }).userId).toBe(studentA.user.id);

    const admin = await get(ctx.app, '/api/probe/auth', adminSid);
    expect(admin.status).toBe(200);

    // Session-level getAuth/getAuthUser helpers expose the resolved user in handlers.
    const meUser = await get(ctx.app, '/api/probe/me-user', studentA.sid);
    expect(meUser.status).toBe(200);
    expect(meUser.body).toEqual({ user: studentA.user, hasAuth: true });

    // Expired session -> 401 SESSION_EXPIRED on a protected route.
    ctx.clock.advance(2 * HOUR_MS + 1);
    const expired = await get(ctx.app, '/api/probe/auth', studentA.sid);
    expect(expired.status).toBe(401);
    expect(expired.body).toEqual({
      error: { code: 'SESSION_EXPIRED', message: ERROR_MESSAGES.SESSION_EXPIRED },
    });
  });

  it('@R46 requireRole(admin): guest 401, student 403 FORBIDDEN, admin 200; empty role list denies everyone', async () => {
    const ctx = newContext();
    const { studentA, adminSid } = await createActors(ctx);

    const guest = await get(ctx.app, '/api/probe/admin', null);
    expect(guest.status).toBe(401);
    expect((guest.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');

    for (const path of ['/api/probe/admin', '/api/probe/admin-inline']) {
      const student = await get(ctx.app, path, studentA.sid);
      expect(student.status, path).toBe(403);
      expect(student.body, path).toEqual({
        error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN },
      });
      expect(ERROR_MESSAGES.FORBIDDEN).toMatch(PERSIAN_RE);

      const admin = await get(ctx.app, path, adminSid);
      expect(admin.status, path).toBe(200);
      expect(admin.body, path).toEqual({ ok: true });
    }

    // Deny-by-default: requireRole() with no roles never allows access.
    const denied = await get(ctx.app, '/api/probe/deny-all', adminSid);
    expect(denied.status).toBe(403);
    expect((denied.body as { error: { code: string } }).error.code).toBe('FORBIDDEN');
  });

  it('@R46 @R21 owner-or-admin: guest 401, owner 200, other student 403, admin 200, unknown id 404', async () => {
    const ctx = newContext();
    const { studentA, studentB, adminId, adminSid } = await createActors(ctx);
    const ownerId = studentA.user.id;

    const guest = await get(ctx.app, `/api/probe/owned/${ownerId}`, null);
    expect(guest.status).toBe(401);

    const owner = await get(ctx.app, `/api/probe/owned/${ownerId}`, studentA.sid);
    expect(owner.status).toBe(200);

    // Existing resource owned by another student -> 403 FORBIDDEN (not 404).
    const other = await get(ctx.app, `/api/probe/owned/${ownerId}`, studentB.sid);
    expect(other.status).toBe(403);
    expect(other.body).toEqual({
      error: { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN },
    });

    // Admin bypasses ownership.
    const admin = await get(ctx.app, `/api/probe/owned/${ownerId}`, adminSid);
    expect(admin.status).toBe(200);
    expect(adminId).not.toBe(ownerId);

    // Unknown resource id -> 404 (NOT_FOUND default; HOLD_NOT_FOUND when configured), for any role.
    for (const sid of [studentA.sid, studentB.sid, adminSid]) {
      const unknown = await get(ctx.app, '/api/probe/owned/missing', sid);
      expect(unknown.status).toBe(404);
      expect(unknown.body).toEqual({
        error: { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND },
      });
    }
    const holdMissing = await get(ctx.app, '/api/probe/hold/missing', studentB.sid);
    expect(holdMissing.status).toBe(404);
    expect(holdMissing.body).toEqual({
      error: { code: 'HOLD_NOT_FOUND', message: ERROR_MESSAGES.HOLD_NOT_FOUND },
    });
    const holdOther = await get(ctx.app, `/api/probe/hold/${ownerId}`, studentB.sid);
    expect(holdOther.status).toBe(403);
    const holdAdmin = await get(ctx.app, `/api/probe/hold/${ownerId}`, adminSid);
    expect(holdAdmin.status).toBe(200);

    // allowAdmin: false denies admins who are not the owner.
    const adminDenied = await get(ctx.app, `/api/probe/owned-no-admin/${ownerId}`, adminSid);
    expect(adminDenied.status).toBe(403);
    const ownerAllowed = await get(ctx.app, `/api/probe/owned-no-admin/${ownerId}`, studentA.sid);
    expect(ownerAllowed.status).toBe(200);
  });

  it('@R46 assertOwnerOrAdmin is usable directly inside services with the same 404/403 rules', () => {
    const owner: PublicUser = {
      id: 'user-owner',
      name: 'سارا محمدی',
      email: 'sara@campus.edu',
      role: 'student',
      createdAt: toIso(START_MS),
    };
    const other: PublicUser = { ...owner, id: 'user-other', email: 'ali@campus.edu', name: 'علی کریمی' };
    const admin: PublicUser = { ...owner, id: 'user-admin', email: 'admin@campus.edu', role: 'admin' };

    expect(() => assertOwnerOrAdmin(owner, owner.id)).not.toThrow();
    expect(() => assertOwnerOrAdmin(admin, owner.id)).not.toThrow();
    expect(() => assertOwnerOrAdmin(owner, owner.id, { allowAdmin: false })).not.toThrow();
    expect(() => assertOwnerOrAdmin(admin, owner.id, { allowAdmin: false })).toThrow();

    const forbiddenError = (() => {
      try {
        assertOwnerOrAdmin(other, owner.id);
        return null;
      } catch (err) {
        return err as { code?: string; status?: number };
      }
    })();
    expect(forbiddenError?.code).toBe('FORBIDDEN');
    expect(forbiddenError?.status).toBe(403);

    const missingError = (() => {
      try {
        assertOwnerOrAdmin(other, null, { notFoundCode: 'HOLD_NOT_FOUND' });
        return null;
      } catch (err) {
        return err as { code?: string; status?: number };
      }
    })();
    expect(missingError?.code).toBe('HOLD_NOT_FOUND');
    expect(missingError?.status).toBe(404);
  });

  it('@R46 /api/auth/me returns the profile for student and admin, and 401 for guests', async () => {
    const ctx = newContext();
    const { studentA, adminSid } = await createActors(ctx);

    const asStudent = await getMe(ctx.app, studentA.sid);
    expect(asStudent.status).toBe(200);
    expect((asStudent.body as { user: PublicUser }).user).toEqual(studentA.user);
    expect((asStudent.body as { user: PublicUser }).user.role).toBe('student');

    const asAdmin = await getMe(ctx.app, adminSid);
    expect(asAdmin.status).toBe(200);
    expect((asAdmin.body as { user: PublicUser }).user.role).toBe('admin');

    const guest = await getMe(ctx.app, null);
    expect(guest.status).toBe(401);
    expect((guest.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
  });
});
