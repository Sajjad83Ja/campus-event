// Orders + simulated payments router (api/openapi.yaml /api/orders*; design §7; R24–R33, R35).
// Mounted at `/api/orders` in app.ts (B4):
//   GET  /                        listOrders (own orders, newest first, paginated)
//   GET  /:id                     getOrder (owner or admin)
//   POST /:id/payment-attempts    createPaymentAttempt (owner or admin)
//   POST /:id/payment-confirm     confirmPayment (requires Idempotency-Key; owner or admin)
//   POST /:id/payment-cancel      cancelPayment (owner or admin)
// CSRF (Origin + X-CSRF-Token) is enforced by the base chain before routing; requireAuth runs
// before validation so guests get 401 before any 400/422. Card fields are validated in memory
// only and never logged.
import { Router } from 'express';
import {
  createPaymentAttemptSchema,
  idParamSchema,
  idempotencyKeySchema,
  paginationQuerySchema,
  paymentConfirmSchema,
  type IdParam,
  type PaginationQuery,
  type PaymentAttemptCreateInput,
  type PaymentConfirmInput,
} from '@shared/schemas';
import { assertAuth, requireAuth } from '../../authz';
import type { Config } from '../../config';
import type { Db } from '../../db/connection';
import { systemClock, type Clock } from '../../lib/time';
import { getValid, parseOrThrow, validate } from '../../middleware/validate';
import { cancelPayment, confirmPayment, createPaymentAttempt } from '../payments/service';
import { getOrder, listOrders } from './service';

export function createOrdersRouter(db: Db, cfg: Config, now: Clock = systemClock): Router {
  const router = Router();

  // 200 paginated own orders (newest first). 401/422.
  router.get('/', requireAuth, validate({ query: paginationQuerySchema }), (_req, res) => {
    const auth = assertAuth(res);
    const query = getValid<PaginationQuery>(res, 'query');
    res.status(200).json(listOrders(db, auth.user.id, query.page, query.pageSize, now()));
  });

  // 200 Order with seats + tickets (owner or admin). 401/403/404/422.
  router.get('/:id', requireAuth, validate({ params: idParamSchema }), (_req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    res.status(200).json(getOrder(db, now(), id, auth.user));
  });

  // 201 PaymentAttempt. 400 (unknown fields) / 401 / 403 / 404 / 409 / 422 (card field errors).
  router.post('/:id/payment-attempts', requireAuth, validate({ params: idParamSchema }), (req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    // Expiry is "not in the past" relative to the injected clock (design §7, R24).
    const input = parseOrThrow<PaymentAttemptCreateInput>(
      createPaymentAttemptSchema(() => new Date(now())),
      req.body,
      'body',
    );
    res.status(201).json(createPaymentAttempt(db, cfg, now(), id, auth.user, input));
  });

  // 200/409 PaymentConfirmResponse or stored replay. Idempotency-Key required (400 if missing/invalid).
  router.post('/:id/payment-confirm', requireAuth, validate({ params: idParamSchema }), (req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    const idempotencyKey = parseOrThrow(idempotencyKeySchema, req.get('Idempotency-Key'), 'idempotencyKey', 400);
    const body = parseOrThrow<PaymentConfirmInput>(paymentConfirmSchema, req.body, 'body');
    const result = confirmPayment(db, now(), id, auth.user, idempotencyKey, body);
    res.status(result.status).type('application/json').send(result.body);
  });

  // 200 cancelled (idempotent) / 409 ORDER_NOT_PAYABLE. 401/403/404/422.
  router.post('/:id/payment-cancel', requireAuth, validate({ params: idParamSchema }), (_req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    res.status(200).json(cancelPayment(db, now(), id, auth.user));
  });

  return router;
}
