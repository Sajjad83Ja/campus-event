// Session resolution middleware (design §6, ADR 0003; R5, R9).
// Reads the `sid` cookie and resolves it against the sessions table, attaching the result to
// `res.locals` via authz's setAuth/setAuthFailure. It NEVER rejects by itself (public routes stay
// public); `requireAuth` / `requireRole` / `requireOwnerOrAdmin` enforce authentication.
// The database is queried only when the `sid` cookie is present.
import type { RequestHandler } from 'express';
import { SESSION_COOKIE_NAME } from '@shared/constants';
import { setAuth, setAuthFailure } from '../authz';
import { findSession, type SessionConfig } from '../auth/sessions';
import type { Db } from '../db/connection';
import { parseCookies } from '../lib/cookies';
import type { Clock } from '../lib/time';

export function createSessionMiddleware(db: Db, cfg: SessionConfig, now: Clock): RequestHandler {
  return (req, res, next) => {
    const sid = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
    if (!sid) {
      setAuth(res, null);
      setAuthFailure(res, 'unauthenticated');
      next();
      return;
    }
    try {
      const lookup = findSession(db, sid, cfg, now);
      if (lookup.status === 'valid') {
        setAuth(res, { user: lookup.user, sessionId: lookup.sessionId });
        setAuthFailure(res, null);
      } else if (lookup.status === 'expired') {
        setAuth(res, null);
        setAuthFailure(res, 'expired');
      } else {
        setAuth(res, null);
        setAuthFailure(res, 'unauthenticated');
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
