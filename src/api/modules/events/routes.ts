// Events router: GET /api/events and GET /api/events/{id} (api/openapi.yaml; design §11; R10–R14).
// Both routes are public. Every read runs lazy hold expiry inside a BEGIN IMMEDIATE transaction
// first (`withLazyExpiry`) so availability and seat statuses never reflect expired holds (R13).
import { Router } from 'express';
import {
  VALIDATION_MESSAGES,
  eventsListQuerySchema,
  idParamSchema,
  type EventsListQuery,
  type IdParam,
} from '@shared/schemas';
import type { Config } from '../../config';
import type { Db } from '../../db/connection';
import { systemClock, toIso, type Clock } from '../../lib/time';
import { notFound, unprocessable } from '../../middleware/errors';
import { getValid, validate } from '../../middleware/validate';
import { withLazyExpiry } from '../expiry/lazy';
import { parseTehranDayBounds, type TehranDayBounds } from './jalali';
import { getEventDetail, listEvents } from './service';

interface ResolvedDateBounds {
  from?: TehranDayBounds;
  to?: TehranDayBounds;
}

/**
 * The shared `dateFilterSchema` only checks the YYYY/MM/DD shape. Re-validate real Jalali
 * (month lengths + leap years) and Gregorian dates here; impossible dates -> 422 with Persian fields.
 */
function resolveDateBounds(query: EventsListQuery): ResolvedDateBounds {
  const fields: Record<string, string> = {};
  const bounds: ResolvedDateBounds = {};

  if (query.from !== undefined) {
    const parsed = parseTehranDayBounds(query.from);
    if (parsed === null) fields.from = VALIDATION_MESSAGES.dateFilter;
    else bounds.from = parsed;
  }
  if (query.to !== undefined) {
    const parsed = parseTehranDayBounds(query.to);
    if (parsed === null) fields.to = VALIDATION_MESSAGES.dateFilter;
    else bounds.to = parsed;
  }

  if (Object.keys(fields).length > 0) {
    throw unprocessable('VALIDATION_FAILED', { fields });
  }
  return bounds;
}

export function createEventsRouter(db: Db, _cfg: Config, now: Clock = systemClock): Router {
  const router = Router();

  // Public list: published, non-cancelled, not ended; ordered by start_at (tie-break id).
  // `from`/`to` become Asia/Tehran day bounds compared inclusively with start_at; from > to
  // naturally yields an empty 200 list.
  router.get('/', validate({ query: eventsListQuerySchema }), (_req, res) => {
    const query = getValid<EventsListQuery>(res, 'query');
    const bounds = resolveDateBounds(query);
    const nowIso = toIso(now());
    const result = withLazyExpiry(db, nowIso, () =>
      listEvents(db, {
        now: nowIso,
        q: query.q,
        fromIso: bounds.from?.startIso,
        toIso: bounds.to?.endIso,
        page: query.page,
        pageSize: query.pageSize,
      }),
    );
    res.status(200).json(result);
  });

  // Public detail: published only; draft, cancelled and unknown ids all return 404 NOT_FOUND.
  router.get('/:id', validate({ params: idParamSchema }), (_req, res) => {
    const { id } = getValid<IdParam>(res, 'params');
    const nowIso = toIso(now());
    const detail = withLazyExpiry(db, nowIso, () => getEventDetail(db, id));
    if (detail === null) throw notFound('NOT_FOUND');
    res.status(200).json(detail);
  });

  return router;
}
