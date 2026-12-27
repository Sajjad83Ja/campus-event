// Tickets router: GET /api/tickets and GET /api/tickets/{id} (api/openapi.yaml; R34–R36).
// Mounted at `/api/tickets` in app.ts. Both routes require a session (`requireAuth`), then
// validation (pagination query / UUID path param), then the service enforces ownership.
import { Router } from 'express';
import {
  idParamSchema,
  paginationQuerySchema,
  type IdParam,
  type PaginationQuery,
} from '@shared/schemas';
import { assertAuth, requireAuth } from '../../authz';
import type { Config } from '../../config';
import type { Db } from '../../db/connection';
import { systemClock, type Clock } from '../../lib/time';
import { getValid, validate } from '../../middleware/validate';
import { getTicket, listTickets } from './service';

// `now` is part of the standard router factory signature (app.ts passes the injected clock);
// ticket reads are pure projections and do not need the clock.
export function createTicketsRouter(db: Db, _cfg: Config, _now: Clock = systemClock): Router {
  const router = Router();

  // 200 paginated own tickets (paid + refunded, newest first). 401/422 (400 unknown query keys).
  router.get('/', requireAuth, validate({ query: paginationQuerySchema }), (_req, res) => {
    const auth = assertAuth(res);
    const query = getValid<PaginationQuery>(res, 'query');
    res.status(200).json(listTickets(db, auth.user.id, query.page, query.pageSize));
  });

  // 200 Ticket (owner or admin). 401/403/404/422.
  router.get('/:id', requireAuth, validate({ params: idParamSchema }), (_req, res) => {
    const auth = assertAuth(res);
    const { id } = getValid<IdParam>(res, 'params');
    res.status(200).json(getTicket(db, id, auth.user));
  });

  return router;
}
