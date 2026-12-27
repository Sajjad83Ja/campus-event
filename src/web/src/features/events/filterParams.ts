// URL <-> API filter translation for the discovery page (R10, R11, R14, R50, R51).
//
// URL holds canonical filter values (Jalali YYYY/MM/DD for date inputs, ISO YYYY-MM-DD when a
// shared link used ISO). The API receives ISO dates converted via lib/jalali (jalaliToGregorian
// through parseDateFilter), because the server treats `from`/`to` as Asia/Tehran day bounds.
import { MAX_SEARCH_QUERY_LENGTH, PAGINATION_DEFAULT_PAGE_SIZE } from '@shared/constants';

import type { EventsListParams } from '../../api/types.gen';
import { normalizeDigits, normalizeDateFilter } from '../../lib/format';
import { parseDateFilter } from '../../lib/jalali';

export const EVENTS_PAGE_SIZE = PAGINATION_DEFAULT_PAGE_SIZE;
export const MAX_QUERY_LENGTH = MAX_SEARCH_QUERY_LENGTH;

export interface EventsUrlState {
  q: string;
  /** Canonical filter string (Jalali `YYYY/MM/DD` or ISO `YYYY-MM-DD`), '' when absent/invalid. */
  from: string;
  to: string;
  page: number;
}

export interface EventFilterInput {
  q: string;
  from: string;
  to: string;
}

export interface FilterFieldErrors {
  q?: string;
  from?: string;
  to?: string;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Canonical filter string (Jalali or ISO) -> ISO date `YYYY-MM-DD` for the API; null if invalid. */
export function filterDateToIsoDate(raw: string): string | null {
  const canonical = normalizeDateFilter(raw);
  if (!canonical) return null;
  const parsed = parseDateFilter(canonical);
  if (!parsed) return null;
  return `${parsed.gy}-${pad2(parsed.gm)}-${pad2(parsed.gd)}`;
}

/** Reads q / from / to / page from the URL; invalid dates or page values are ignored. */
export function readEventsUrlState(searchParams: URLSearchParams): EventsUrlState {
  const q = (searchParams.get('q') ?? '').trim();
  const from = normalizeDateFilter(searchParams.get('from') ?? '') ?? '';
  const to = normalizeDateFilter(searchParams.get('to') ?? '') ?? '';
  const pageRaw = normalizeDigits(searchParams.get('page') ?? '').trim();
  const pageNumber = /^\d+$/.test(pageRaw) ? Number(pageRaw) : 1;
  const page = Number.isFinite(pageNumber) && pageNumber >= 1 ? Math.trunc(pageNumber) : 1;
  return { q, from, to, page };
}

/** Builds the typed GET /api/events params (ISO dates, default page size 20). */
export function buildEventsListParams(state: EventsUrlState): EventsListParams {
  const params: EventsListParams = { page: state.page, pageSize: EVENTS_PAGE_SIZE };
  if (state.q) params.q = state.q;
  const fromIso = state.from ? filterDateToIsoDate(state.from) : null;
  const toIso = state.to ? filterDateToIsoDate(state.to) : null;
  if (fromIso) params.from = fromIso;
  if (toIso) params.to = toIso;
  return params;
}

export function hasActiveFilters(state: Pick<EventsUrlState, 'q' | 'from' | 'to'>): boolean {
  return Boolean(state.q || state.from || state.to);
}

/** Validates one date input (Persian/Latin digits accepted). Empty is valid. */
export function validateDateInput(
  value: string,
  label: 'from' | 'to',
): { canonical: string; error?: string } {
  const raw = normalizeDigits(value).trim();
  if (!raw) return { canonical: '' };
  const canonical = normalizeDateFilter(raw);
  if (!canonical) {
    return {
      canonical: '',
      error:
        label === 'from'
          ? 'تاریخ شروع معتبر نیست؛ آن را مانند ۱۴۰۵/۱۰/۱۲ وارد کنید.'
          : 'تاریخ پایان معتبر نیست؛ آن را مانند ۱۴۰۵/۱۰/۱۲ وارد کنید.',
    };
  }
  return { canonical };
}

/** Validates the whole filter form (search length, date format, from <= to). */
export function validateFilterInput(values: EventFilterInput): {
  q: string;
  from: string;
  to: string;
  errors: FilterFieldErrors;
} {
  const errors: FilterFieldErrors = {};
  const q = values.q.trim();
  if (q.length > MAX_QUERY_LENGTH) {
    errors.q = 'عبارت جستجو حداکثر ۱۲۰ نویسه است.';
  }

  const fromResult = validateDateInput(values.from, 'from');
  const toResult = validateDateInput(values.to, 'to');
  if (fromResult.error) errors.from = fromResult.error;
  if (toResult.error) errors.to = toResult.error;

  if (!errors.from && !errors.to && fromResult.canonical && toResult.canonical) {
    const fromIso = filterDateToIsoDate(fromResult.canonical);
    const toIso = filterDateToIsoDate(toResult.canonical);
    if (fromIso && toIso && fromIso > toIso) {
      errors.to = 'تاریخ پایان نباید پیش از تاریخ شروع باشد.';
    }
  }

  return { q, from: fromResult.canonical, to: toResult.canonical, errors };
}

/** Builds the URL search params for a validated filter submission (page resets to 1). */
export function buildFilterSearchParams(validated: { q: string; from: string; to: string }): URLSearchParams {
  const next = new URLSearchParams();
  if (validated.q) next.set('q', validated.q);
  if (validated.from) next.set('from', validated.from);
  if (validated.to) next.set('to', validated.to);
  return next;
}
