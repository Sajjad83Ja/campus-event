// URL <-> API params for the admin list pages (R38–R41): ?page=, ?status=, ?eventId=.
// Invalid filter values are ignored (never sent to the API) and flagged so the page can
// normalise the URL with a replace navigation.
import {
  EVENT_STATUSES,
  ORDER_STATUSES,
  PAGINATION_DEFAULT_PAGE_SIZE,
  PAGINATION_MAX_PAGE_SIZE,
  UUID_V4_REGEX,
} from '@shared/constants';
import type { EventStatus, OrderStatus } from '@shared/constants';
import { normalizeDigits } from '../../lib/format';

export const ADMIN_PAGE_SIZE = PAGINATION_DEFAULT_PAGE_SIZE;
/** No single-event GET exists: the edit page searches the admin list in pages of this size. */
export const ADMIN_LOOKUP_PAGE_SIZE = PAGINATION_MAX_PAGE_SIZE;

// Event ids are v4 UUIDs everywhere in the contract (same pattern the server validates), so
// anything that is not a v4 UUID is dropped client-side instead of reaching the API as a 422.
export function isEventIdParam(value: string): boolean {
  return UUID_V4_REGEX.test(value);
}

export function isEventStatus(value: string): value is EventStatus {
  return (EVENT_STATUSES as readonly string[]).includes(value);
}

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

/** Positive integer ?page= (Persian/Latin digits accepted); defaults to 1. */
export function readAdminPage(params: URLSearchParams): number {
  const raw = normalizeDigits(params.get('page') ?? '').trim();
  if (!/^\d+$/.test(raw)) return 1;
  const page = Number(raw);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

export interface AdminEventsUrlState {
  page: number;
  status: EventStatus | '';
  /** True when `?status=` is present but not one of the three event statuses. */
  invalidStatus: boolean;
}

export function readAdminEventsUrlState(params: URLSearchParams): AdminEventsUrlState {
  const rawStatus = (params.get('status') ?? '').trim();
  const valid = isEventStatus(rawStatus);
  return {
    page: readAdminPage(params),
    status: valid ? rawStatus : '',
    invalidStatus: rawStatus !== '' && !valid,
  };
}

export interface AdminReservationsUrlState {
  page: number;
  eventId: string;
  status: OrderStatus | '';
  invalidEventId: boolean;
  invalidStatus: boolean;
}

export function readAdminReservationsUrlState(params: URLSearchParams): AdminReservationsUrlState {
  const rawEventId = (params.get('eventId') ?? '').trim();
  const eventValid = rawEventId !== '' && isEventIdParam(rawEventId);
  const rawStatus = (params.get('status') ?? '').trim();
  const statusValid = isOrderStatus(rawStatus);
  return {
    page: readAdminPage(params),
    eventId: eventValid ? rawEventId : '',
    status: statusValid ? rawStatus : '',
    invalidEventId: rawEventId !== '' && !eventValid,
    invalidStatus: rawStatus !== '' && !statusValid,
  };
}

export function hasReservationFilters(
  state: Pick<AdminReservationsUrlState, 'eventId' | 'status'>,
): boolean {
  return Boolean(state.eventId || state.status);
}
