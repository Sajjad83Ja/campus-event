// Shared auth types (design §6, openapi.yaml `User` / `AuthResponse`).
import type { UserRole } from '@shared/constants';

/** Public user profile returned by the API. Never contains `password_hash`. */
export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

/** Resolved authentication context attached to `res.locals` by the session middleware. */
export interface AuthContext {
  user: PublicUser;
  sessionId: string;
}

/** Why an incoming request has no authenticated context (drives 401 code selection). */
export type AuthFailure = 'unauthenticated' | 'expired';
