// Admin router (api/openapi.yaml /api/admin/*; design §5.6, §8; R38–R43). Mounted at `/api/admin`
// in app.ts:
//   GET   /events                  adminListEvents (all statuses, counts + simulated revenue)
//   POST  /events                  adminCreateEvent (201 AdminEventRow)
//   PATCH /events/:id              adminUpdateEvent (200 AdminEventRow)
//   POST  /events/:id/cancel       adminCancelEvent (200 AdminEventRow, idempotent)
//   GET   /reservations            adminListReservations (read-only, all orders)
// Every route: requireAuth -> requireRole('admin') -> validation -> service (401 guest, 403
// student). State-changing routes are covered by the base-chain CSRF middleware (Origin +
// X-CSRF-Token), which runs before routing so a bad Origin/token is 403 CSRF_FAILED even without
// a session.
import { Router } from 'express';
import {
  adminEventsListQuerySchema,
  adminReservationsQuerySchema,
  eventCreateSchema,
  eventUpdateSchema,
  idParamSchema,
  type AdminEventsListQuery,
  type AdminReservationsQuery,
  type EventCreateInput,
  type EventUpdateInput,
  type IdParam,
} from '@shared/schemas';
import { requireAuth, requireRole } from '../../authz';
import type { Config } from '../../config';
import type { Db } from '../../db/connection';
import { systemClock, type Clock } from '../../lib/time';
import { getValid, validate } from '../../middleware/validate';
import {
  cancelAdminEvent,
  createAdminEvent,
  listAdminEvents,
  listAdminReservations,
  updateAdminEvent,
} from './service';

export function createAdminRouter(db: Db, _cfg: Config, now: Clock = systemClock): Router {
  const router = Router();
  const adminOnly = [requireAuth, requireRole('admin')];

  // 200 paginated AdminEventRow. 401/403/422.
  router.get('/events', ...adminOnly, validate({ query: adminEventsListQuerySchema }), (_req, res) => {
    const query = getValid<AdminEventsListQuery>(res, 'query');
    res.status(200).json(
      listAdminEvents(db, now(), { status: query.status, page: query.page, pageSize: query.pageSize }),
    );
  });

  // 201 AdminEventRow. 400 (unknown keys) / 401 / 403(role or CSRF) / 422.
  router.post('/events', ...adminOnly, validate({ body: eventCreateSchema }), (_req, res) => {
    const input = getValid<EventCreateInput>(res, 'body');
    res.status(201).json(createAdminEvent(db, now(), input));
  });

  // 200 AdminEventRow. 400 / 401 / 403 / 404 / 409 EVENT_CANCELLED / 422.
  router.patch(
    '/events/:id',
    ...adminOnly,
    validate({ params: idParamSchema, body: eventUpdateSchema }),
    (_req, res) => {
      const { id } = getValid<IdParam>(res, 'params');
      const patch = getValid<EventUpdateInput>(res, 'body');
      res.status(200).json(updateAdminEvent(db, now(), id, patch));
    },
  );

  // 200 AdminEventRow (idempotent). 401 / 403 / 404.
  router.post('/events/:id/cancel', ...adminOnly, validate({ params: idParamSchema }), (_req, res) => {
    const { id } = getValid<IdParam>(res, 'params');
    res.status(200).json(cancelAdminEvent(db, now(), id));
  });

  // 200 paginated ReservationRow. 401 / 403 / 422.
  router.get(
    '/reservations',
    ...adminOnly,
    validate({ query: adminReservationsQuerySchema }),
    (_req, res) => {
      const query = getValid<AdminReservationsQuery>(res, 'query');
      res.status(200).json(
        listAdminReservations(db, now(), {
          eventId: query.eventId,
          status: query.status,
          page: query.page,
          pageSize: query.pageSize,
        }),
      );
    },
  );

  return router;
}
