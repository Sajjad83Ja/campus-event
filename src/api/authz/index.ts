// Deny-by-default authorization helpers (specs/001/permission-matrix.md, ADR 0003; R21, R35, R46).
//
// Policy model (mirrors `x-authz` in api/openapi.yaml):
//   public            -> no middleware; the session middleware still populates `res.locals` if a cookie exists
//   self              -> requireAuth (any authenticated role)
//   admin             -> requireAuth -> requireRole('admin')
//   owner-or-admin    -> requireAuth -> load resource (404 if missing) -> requireOwnerOrAdmin(getOwnerId)
//
// 404-vs-403 for IDOR (permission-matrix.md): unknown resource ids return 404 (NOT_FOUND /
// HOLD_NOT_FOUND) regardless of role, but unauthenticated callers get 401 first; existing resources
// owned by another student return 403 FORBIDDEN. Admin may access student-owned resources.
//
// The resolved auth context is attached to `res.locals` by the session middleware; read it in
// handlers/services with `getAuth(res)` / `getAuthUser(res)` / `assertAuth(res)`.
import type { Request, RequestHandler, Response } from 'express';
import type { UserRole } from '@shared/constants';
import type { ErrorCode } from '@shared/error-codes';
import type { AuthContext, AuthFailure, PublicUser } from '../auth/types';
import { forbidden, notFound, unauthorized } from '../middleware/errors';

export type { AuthContext, AuthFailure, PublicUser } from '../auth/types';

const LOCALS_AUTH = 'auth';
const LOCALS_AUTH_FAILURE = 'authFailure';

/** Stores (or clears) the resolved auth context on `res.locals`. Used by the session middleware. */
export function setAuth(res: Response, auth: AuthContext | null): void {
  res.locals[LOCALS_AUTH] = auth;
}

/** Records why no auth context was attached ('unauthenticated' | 'expired' | null). */
export function setAuthFailure(res: Response, failure: AuthFailure | null): void {
  res.locals[LOCALS_AUTH_FAILURE] = failure;
}

/** Returns the authenticated context or null. Never throws. */
export function getAuth(res: Response): AuthContext | null {
  const value: unknown = res.locals[LOCALS_AUTH];
  if (
    value !== null &&
    typeof value === 'object' &&
    'user' in value &&
    'sessionId' in value &&
    typeof (value as { sessionId?: unknown }).sessionId === 'string'
  ) {
    return value as AuthContext;
  }
  return null;
}

/** Returns the authenticated user profile or null. Never throws. */
export function getAuthUser(res: Response): PublicUser | null {
  return getAuth(res)?.user ?? null;
}

function readAuthFailure(res: Response): AuthFailure | null {
  const value: unknown = res.locals[LOCALS_AUTH_FAILURE];
  return value === 'expired' || value === 'unauthenticated' ? value : null;
}

/** Builds the 401 error for the current request: SESSION_EXPIRED if the cookie was expired, else UNAUTHENTICATED. */
function unauthenticatedError(res: Response): Error {
  return readAuthFailure(res) === 'expired'
    ? unauthorized('SESSION_EXPIRED')
    : unauthorized('UNAUTHENTICATED');
}

/**
 * Returns the auth context or throws 401 (UNAUTHENTICATED / SESSION_EXPIRED).
 * Usable inside handlers and services (pass the Express response).
 */
export function assertAuth(res: Response): AuthContext {
  const auth = getAuth(res);
  if (!auth) throw unauthenticatedError(res);
  return auth;
}

/** Middleware: requires any authenticated session (roles: student or admin). */
export const requireAuth: RequestHandler = (_req, res, next) => {
  if (!getAuth(res)) {
    next(unauthenticatedError(res));
    return;
  }
  next();
};

/**
 * Middleware: requires one of `roles`. Deny-by-default: calling it with no roles denies everyone.
 * Must run after the session middleware (or after `requireAuth`).
 */
export function requireRole(...roles: UserRole[]): RequestHandler {
  return (_req, res, next) => {
    const auth = getAuth(res);
    if (!auth) {
      next(unauthenticatedError(res));
      return;
    }
    if (roles.length === 0 || !roles.includes(auth.user.role)) {
      next(forbidden('FORBIDDEN'));
      return;
    }
    next();
  };
}

export interface OwnerOrAdminOptions {
  /** Admin bypasses ownership (default true per permission-matrix.md). */
  allowAdmin?: boolean;
  /** Error code used when the resource does not exist (default 'NOT_FOUND'; holds use 'HOLD_NOT_FOUND'). */
  notFoundCode?: ErrorCode;
}

/**
 * Service-level ownership check: throws 404 when the resource does not exist (ownerId null/undefined),
 * 403 when the caller is neither the owner nor (allowed) admin. Returns void when allowed.
 */
export function assertOwnerOrAdmin(
  user: PublicUser,
  ownerId: string | null | undefined,
  options: OwnerOrAdminOptions = {},
): void {
  if (ownerId === null || ownerId === undefined || ownerId === '') {
    throw notFound(options.notFoundCode ?? 'NOT_FOUND');
  }
  if (options.allowAdmin !== false && user.role === 'admin') return;
  if (ownerId === user.id) return;
  throw forbidden('FORBIDDEN');
}

/**
 * Middleware: requireAuth -> load resource via `getOwnerId` (return null/undefined if missing) ->
 * owner-or-admin check. Unknown ids -> 404; existing resources owned by another student -> 403.
 */
export function requireOwnerOrAdmin(
  getOwnerId: (req: Request, res: Response) => string | null | undefined,
  options: OwnerOrAdminOptions = {},
): RequestHandler {
  return (req, res, next) => {
    const auth = getAuth(res);
    if (!auth) {
      next(unauthenticatedError(res));
      return;
    }
    try {
      assertOwnerOrAdmin(auth.user, getOwnerId(req, res), options);
    } catch (err) {
      next(err);
      return;
    }
    next();
  };
}
