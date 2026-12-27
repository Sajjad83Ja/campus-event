// Holds router: POST /api/holds, GET/DELETE /api/holds/{id}, POST /api/holds/{id}/checkout
// (api/openapi.yaml; design §4.1, §5.2, §5.5; R15–R23). Mounted at `/api/holds` in app.ts.
//
// Middleware order per route: requireAuth -> validate -> handler. CSRF (Origin + X-CSRF-Token)
// is enforced by the base chain before routing, so mutating requests fail with 403 CSRF_FAILED
// before auth is evaluated. Errors are thrown as AppError and rendered by the error handler.
import { Router } from 'express';
import { createHoldSchema, idParamSchema, type HoldCreateInput, type IdParam } from '@shared/schemas';
import { assertAuth, requireAuth } from '../../authz';
import type { Config } from '../../config';
import type { Db } from '../../db/connection';
import { systemClock, type Clock } from '../../lib/time';
import { getValid, validate } from '../../middleware/validate';
import { checkoutHold, createHold, getHold, releaseHold } from './service';

export function createHoldsRouter(db: Db, cfg: Config, now: Clock = systemClock): Router {
  const router = Router();
  const holdCreateBody = createHoldSchema(cfg.maxSeatsPerHold);

  // 201 Hold. 401/403(CSRF)/404/409/422/429 per openapi.
  router.post('/', requireAuth, validate({ body: holdCreateBody }), (_req, res) => {
    const auth = assertAuth(res);
    const input = getValid<HoldCreateInput>(res, 'body');
    res.status(201).json(createHold(db, cfg, now(), auth.user.id, input));
  });

  // 200 Hold (owner or admin). 401/403/404 HOLD_NOT_FOUND.
  router.get('/:id', requireAuth, validate({ params: idParamSchema }), (_req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    res.status(200).json(getHold(db, now(), id, auth.user));
  });

  // 200 Hold after release (idempotent; owner or admin). CSRF via base chain.
  router.delete('/:id', requireAuth, validate({ params: idParamSchema }), (_req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    res.status(200).json(releaseHold(db, now(), id, auth.user));
  });

  // 201 CheckoutResponse when the order is created, 200 when the hold already has an order.
  router.post('/:id/checkout', requireAuth, validate({ params: idParamSchema }), (_req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    const result = checkoutHold(db, cfg, now(), id, auth.user);
    res.status(result.created ? 201 : 200).json(result.body);
  });

  return router;
}
