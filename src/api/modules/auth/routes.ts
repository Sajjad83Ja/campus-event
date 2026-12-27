// Auth router: POST /register, POST /login, POST /logout, GET /me (api/openapi.yaml, design §6).
// Mounted at `/api/auth` by api-engineer (B1). Cookie flags come from lib/cookies.ts:
//   sid  -> HttpOnly; SameSite=Lax; Path=/; Secure in production; Max-Age = SESSION_ABSOLUTE_HOURS*3600
//   csrf -> not HttpOnly; SameSite=Lax; Path=/; Secure in production; rotated at login/register
// Response bodies follow the frozen contract: AuthResponse = { user: { id, name, email, role, createdAt } };
// logout returns 200 { ok: true }. The CSRF token lives in the cookie only (no body field).
import { Router } from 'express';
import { CSRF_COOKIE_NAME } from '@shared/constants';
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from '@shared/schemas';
import { assertAuth, getAuth, requireAuth } from '../../authz';
import type { Config } from '../../config';
import type { Db } from '../../db/connection';
import { clearCsrfCookie, clearSessionCookie, parseCookies, setCsrfCookie, setSessionCookie } from '../../lib/cookies';
import { generateCsrfToken } from '../../lib/csrf-token';
import { systemClock, type Clock } from '../../lib/time';
import { clientIp } from '../../middleware/rate-limit';
import { getValid, validate } from '../../middleware/validate';
import { loginUser, logoutSession, registerUser } from './service';

export interface AuthRouterOptions {
  /** bcrypt cost for new hashes; defaults to 12. Tests may pass 4 for speed. */
  bcryptRounds?: number;
}

export function createAuthRouter(
  db: Db,
  cfg: Config,
  now: Clock = systemClock,
  options: AuthRouterOptions = {},
): Router {
  const router = Router();
  const serviceOptions = { bcryptRounds: options.bcryptRounds };

  // Public: always creates a student account (role hard-coded); behaves as public even when a
  // session cookie is present (permission-matrix.md note). 201 with the user profile.
  router.post('/register', validate({ body: registerSchema }), (req, res) => {
    const input = getValid<RegisterInput>(res, 'body');
    const result = registerUser(db, cfg, input, clientIp(req), now, serviceOptions);
    setSessionCookie(res, result.sessionToken, cfg);
    setCsrfCookie(res, result.csrfToken, cfg);
    res.status(201).json({ user: result.user });
  });

  // Public. Already-authenticated callers get 200 with the current user and no new session.
  router.post('/login', validate({ body: loginSchema }), (req, res) => {
    const input = getValid<LoginInput>(res, 'body');
    const current = getAuth(res);
    if (current) {
      res.status(200).json({ user: current.user });
      return;
    }
    const result = loginUser(db, cfg, input, clientIp(req), now);
    setSessionCookie(res, result.sessionToken, cfg);
    setCsrfCookie(res, result.csrfToken, cfg);
    res.status(200).json({ user: result.user });
  });

  // Requires auth (401 for guests per permission-matrix row 4) and CSRF (enforced by the global
  // CSRF middleware before routing; logout is not exempt). Deletes the row and clears both cookies.
  router.post('/logout', requireAuth, (_req, res) => {
    const auth = assertAuth(res);
    logoutSession(db, auth.sessionId);
    clearSessionCookie(res, cfg);
    clearCsrfCookie(res, cfg);
    res.status(200).json({ ok: true });
  });

  // Requires auth; 401 UNAUTHENTICATED / SESSION_EXPIRED. Re-issues the csrf cookie if missing.
  router.get('/me', requireAuth, (req, res) => {
    const auth = assertAuth(res);
    const existingCsrf = parseCookies(req.headers.cookie)[CSRF_COOKIE_NAME];
    if (!existingCsrf) setCsrfCookie(res, generateCsrfToken(), cfg);
    res.status(200).json({ user: auth.user });
  });

  return router;
}
