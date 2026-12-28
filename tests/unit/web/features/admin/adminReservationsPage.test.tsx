// @vitest-environment jsdom
// @R41 @R50 @R51 @R56 — admin reservations (/admin/reservations): read-only table (student
// name, LTR email, event title, seat labels from codes, Toman amount + refund in Persian digits,
// status badge label, Jalali created/paid timestamps), URL-driven event/status filters
// (?eventId=&status=&page=, invalid values ignored + cleaned, page reset on filter change),
// clear filters, empty state, pagination, loading / error + retry, and the static h1 on 404.
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminReservationsPage, {
  ADMIN_RESERVATIONS_TITLE,
} from '../../../../../src/web/src/features/admin/AdminReservationsPage';
import {
  ADMIN_CLEAR_FILTERS_LABEL,
  ADMIN_RESERVATIONS_EMPTY_FILTERED_TITLE,
  ADMIN_RESERVATIONS_EMPTY_TITLE,
  ADMIN_RESERVATIONS_READONLY_NOTE,
  reservationCountMessage,
} from '../../../../../src/web/src/features/admin/labels';
import {
  EVENT_ID_A,
  EVENT_ID_C,
  PINNED_NOW_ISO,
  callsTo,
  deferred,
  errorResponse,
  eventsResponse,
  firstOf,
  json,
  lastOf,
  makeAdminEvent,
  makeReservation,
  mockApi,
  pageOf,
  renderRoutes,
  reservationsResponse,
} from './_helpers';
import type { ReservationRow } from '../../../../../src/web/src/api/types.gen';

const ROUTES = [
  { path: '/', element: <div data-testid="home-stub" /> },
  { path: '/admin/events', element: <div data-testid="events-stub" /> },
  { path: '/admin/reservations', element: <AdminReservationsPage /> },
];

const EVENT_A = makeAdminEvent({ id: EVENT_ID_A, title: 'همایش سالانه هوش مصنوعی' });
const EVENT_C = makeAdminEvent({ id: EVENT_ID_C, title: 'شب شعر پاییزی' });

const PAID = makeReservation({
  orderId: 'o-1',
  eventId: EVENT_ID_A,
  eventTitle: 'همایش سالانه هوش مصنوعی',
  studentName: 'سارا محمدی',
  studentEmail: 'sara@uni.ac.ir',
  seatLabels: ['A-1', 'B-12'],
  totalToman: 240_000,
  status: 'paid',
  refundAmount: null,
  createdAt: '2026-12-20T09:15:00.000Z', // Sunday 29 Azar 1405, 12:45 Tehran
  paidAt: '2026-12-20T09:17:00.000Z', // 12:47 Tehran
});

const REFUNDED = makeReservation({
  orderId: 'o-2',
  eventId: EVENT_ID_C,
  eventTitle: 'شب شعر پاییزی',
  studentName: 'علی رضایی',
  studentEmail: 'ali.rezaei@uni.ac.ir',
  seatLabels: [],
  totalToman: 120_000,
  status: 'refunded',
  refundAmount: 120_000,
  createdAt: '2026-12-21T17:00:00.000Z',
  paidAt: null,
});

const PENDING = makeReservation({
  orderId: 'o-3',
  eventId: EVENT_ID_A,
  eventTitle: 'همایش سالانه هوش مصنوعی',
  studentName: 'مریم کاظمی',
  studentEmail: 'maryam@uni.ac.ir',
  seatLabels: ['A-3'],
  totalToman: 120_000,
  status: 'pending_payment',
  refundAmount: null,
  createdAt: '2026-12-22T06:30:00.000Z',
  paidAt: null,
});

function lastReservationsCall(fetchMock: ReturnType<typeof mockApi>): URL {
  const calls = callsTo(fetchMock, 'GET', '/api/admin/reservations');
  const last = calls[calls.length - 1];
  if (!last) throw new Error('expected at least one GET /api/admin/reservations call');
  return last.url;
}

beforeEach(() => {
  // Pin only Date so the shared FUTURE_* fixtures stay in the future whatever the real clock
  // says; real timers remain in place for waitFor.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(PINNED_NOW_ISO));
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('admin reservations — read-only table (@R41 @R50 @R51)', () => {
  it('renders student, LTR email, event, seat labels, amounts/refund, status and Jalali timestamps', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A, EVENT_C]));
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        return json(reservationsResponse([PAID, REFUNDED, PENDING]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/reservations']);

    expect(screen.getByRole('heading', { level: 1, name: ADMIN_RESERVATIONS_TITLE })).toBeInTheDocument();

    const table = await screen.findByRole('table', { name: 'فهرست رزروها' });
    expect(within(table).getAllByRole('row')).toHaveLength(4); // header + 3 orders

    // --- paid row ---
    const paidRow = within(table).getByRole('row', { name: /سارا محمدی/ });
    expect(within(paidRow).getByText('سارا محمدی')).toBeInTheDocument();
    const email = within(paidRow).getByText('sara@uni.ac.ir');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(within(paidRow).getByText('همایش سالانه هوش مصنوعی')).toBeInTheDocument();
    // 'A-1' → «ردیف ۱، صندلی ۱», 'B-12' → «ردیف ۲، صندلی ۱۲», joined with «، ».
    expect(
      within(paidRow).getByText('ردیف ۱، صندلی ۱، ردیف ۲، صندلی ۱۲'),
    ).toBeInTheDocument();
    expect(within(paidRow).getByText('۲۴۰٬۰۰۰ تومان')).toBeInTheDocument();
    expect(within(paidRow).queryByText(/بازپرداخت/)).not.toBeInTheDocument();
    expect(within(paidRow).getByText('پرداخت‌شده')).toBeInTheDocument();
    expect(within(paidRow).getByText('یکشنبه ۲۹ آذر ۱۴۰۵ — ۱۲:۴۵')).toBeInTheDocument();
    expect(within(paidRow).getByText('یکشنبه ۲۹ آذر ۱۴۰۵ — ۱۲:۴۷')).toBeInTheDocument();

    // Stacked-card labels for the mobile layout are present on the cells.
    const seatsCell = within(paidRow).getByText('ردیف ۱، صندلی ۱، ردیف ۲، صندلی ۱۲').closest('td');
    expect(seatsCell).toHaveAttribute('data-label', 'صندلی‌ها');
    const statusCell = within(paidRow).getByText('پرداخت‌شده').closest('td');
    expect(statusCell).toHaveAttribute('data-label', 'وضعیت');

    // --- refunded row: full refund amount + no paidAt «—» + empty seats «—» ---
    const refundedRow = within(table).getByRole('row', { name: /علی رضایی/ });
    expect(within(refundedRow).getByText('بازپرداخت‌شده')).toBeInTheDocument();
    expect(within(refundedRow).getByText('۱۲۰٬۰۰۰ تومان')).toBeInTheDocument();
    expect(within(refundedRow).getByText('بازپرداخت: ۱۲۰٬۰۰۰ تومان')).toBeInTheDocument();
    const refundedCells = within(refundedRow).getAllByRole('cell');
    // paid-at cell (last) shows the em dash placeholder, and the seats cell too (no seat codes).
    expect(refundedCells[refundedCells.length - 1]).toHaveTextContent('—');
    expect(within(refundedRow).getAllByText('—')).toHaveLength(2);

    // --- pending row: status label + «—» for paidAt ---
    const pendingRow = within(table).getByRole('row', { name: /مریم کاظمی/ });
    expect(within(pendingRow).getByText('در انتظار پرداخت')).toBeInTheDocument();
    expect(within(pendingRow).getByText('—')).toBeInTheDocument();

    // --- strictly read-only: no buttons, no links, no selects inside the table ---
    expect(within(table).queryAllByRole('button')).toHaveLength(0);
    expect(within(table).queryAllByRole('link')).toHaveLength(0);
    expect(within(table).queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByText(ADMIN_RESERVATIONS_READONLY_NOTE)).toBeInTheDocument();

    // Count live region in Persian digits.
    expect(screen.getByText(reservationCountMessage(3))).toBeInTheDocument();

    // Event filter options come from GET /api/admin/events (pageSize 50).
    const eventsCall = firstOf(callsTo(fetchMock, 'GET', '/api/admin/events'), 'events call');
    expect(eventsCall.url.searchParams.get('pageSize')).toBe('50');
    const eventSelect = screen.getByLabelText('فیلتر رویداد') as HTMLSelectElement;
    expect(Array.from(eventSelect.options).map((option) => option.textContent)).toEqual([
      'همه رویدادها',
      'همایش سالانه هوش مصنوعی',
      'شب شعر پاییزی',
    ]);
    const statusSelect = screen.getByLabelText('فیلتر وضعیت سفارش') as HTMLSelectElement;
    expect(Array.from(statusSelect.options).map((option) => option.textContent)).toEqual([
      'همه وضعیت‌ها',
      'در انتظار پرداخت',
      'پرداخت‌شده',
      'ناموفق',
      'لغوشده',
      'منقضی',
      'بازپرداخت‌شده',
    ]);

    // First request uses page 1 + pageSize 20 and no filters.
    const first = firstOf(callsTo(fetchMock, 'GET', '/api/admin/reservations'), 'reservations call').url;
    expect(first.searchParams.get('page')).toBe('1');
    expect(first.searchParams.get('pageSize')).toBe('20');
    expect(first.searchParams.has('eventId')).toBe(false);
    expect(first.searchParams.has('status')).toBe(false);
  });
});

describe('admin reservations — URL-driven filters + pagination (@R41 @R50)', () => {
  it('reads ?eventId=&status=&page= into the request and the selects', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A])); // EVENT_C is not in the lookup list
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        return json(reservationsResponse([REFUNDED], { page: 2, total: 21, totalPages: 2 }));
      }
      return undefined;
    });

    renderRoutes(ROUTES, [`/admin/reservations?eventId=${EVENT_ID_C}&status=refunded&page=2`]);

    await screen.findByRole('table', { name: 'فهرست رزروها' });
    const url = lastReservationsCall(fetchMock);
    expect(url.searchParams.get('eventId')).toBe(EVENT_ID_C);
    expect(url.searchParams.get('status')).toBe('refunded');
    expect(url.searchParams.get('page')).toBe('2');

    // The select keeps a usable option for an event outside the first 50.
    const eventSelect = screen.getByLabelText('فیلتر رویداد') as HTMLSelectElement;
    expect(eventSelect.value).toBe(EVENT_ID_C);
    expect(eventSelect.selectedOptions[0]).toHaveTextContent('رویداد انتخاب‌شده');
    expect(screen.getByLabelText('فیلتر وضعیت سفارش')).toHaveValue('refunded');
  });

  it('mirrors filter changes to the URL + query and resets the page to 1', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A, EVENT_C]));
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        const page = Number(url.searchParams.get('page') ?? '1');
        return json(reservationsResponse([PAID], { page, total: 41, totalPages: 3 }));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/reservations?page=2']);
    await screen.findByRole('table', { name: 'فهرست رزروها' });
    expect(lastReservationsCall(fetchMock).searchParams.get('page')).toBe('2');

    // Pick an event → ?eventId=…, page removed (reset to 1).
    fireEvent.change(screen.getByLabelText('فیلتر رویداد'), { target: { value: EVENT_ID_A } });
    await waitFor(() => {
      expect(router.state.location.search).toBe(`?eventId=${EVENT_ID_A}`);
    });
    await waitFor(() => {
      const url = lastReservationsCall(fetchMock);
      expect(url.searchParams.get('eventId')).toBe(EVENT_ID_A);
      expect(url.searchParams.get('page')).toBe('1');
      expect(url.searchParams.has('status')).toBe(false);
    });

    // Add a status → both params, still page 1 (not in URL).
    fireEvent.change(screen.getByLabelText('فیلتر وضعیت سفارش'), { target: { value: 'refunded' } });
    await waitFor(() => {
      expect(router.state.location.search).toBe(`?eventId=${EVENT_ID_A}&status=refunded`);
    });
    await waitFor(() => {
      const url = lastReservationsCall(fetchMock);
      expect(url.searchParams.get('eventId')).toBe(EVENT_ID_A);
      expect(url.searchParams.get('status')).toBe('refunded');
      expect(url.searchParams.get('page')).toBe('1');
    });

    // Clearing the event keeps the status.
    fireEvent.change(screen.getByLabelText('فیلتر رویداد'), { target: { value: '' } });
    await waitFor(() => {
      expect(router.state.location.search).toBe('?status=refunded');
    });
    await waitFor(() => {
      expect(lastReservationsCall(fetchMock).searchParams.has('eventId')).toBe(false);
    });
  });

  it('ignores and cleans invalid ?eventId= (non-UUID) and ?status= values without sending them', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A]));
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        return json(reservationsResponse([PAID], { page: 2, total: 21, totalPages: 2 }));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/reservations?eventId=not-a-uuid&status=bogus&page=2']);
    await screen.findByRole('table', { name: 'فهرست رزروها' });

    const url = lastReservationsCall(fetchMock);
    expect(url.searchParams.has('eventId')).toBe(false);
    expect(url.searchParams.has('status')).toBe(false);
    expect(url.searchParams.get('page')).toBe('2');

    await waitFor(() => {
      expect(router.state.location.search).toBe('?page=2');
    });
  });

  it('drops a well-formed but non-v4 UUID ?eventId= (the API only accepts v4) and cleans the URL', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A]));
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        return json(reservationsResponse([PAID]));
      }
      return undefined;
    });

    // Valid 8-4-4-4-12 shape but version nibble 1 (not 4): the API would answer 422.
    const nonV4 = '11111111-1111-1111-8111-111111111111';
    const { router } = renderRoutes(ROUTES, [`/admin/reservations?eventId=${nonV4}&status=paid`]);
    await screen.findByRole('table', { name: 'فهرست رزروها' });

    const url = lastReservationsCall(fetchMock);
    expect(url.searchParams.has('eventId')).toBe(false);
    expect(url.searchParams.get('status')).toBe('paid');

    await waitFor(() => {
      expect(router.state.location.search).toBe('?status=paid');
    });
  });

  it('paginates with Persian-digit «صفحه X از Y» and mirrors ?page=', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A]));
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        const page = Number(url.searchParams.get('page') ?? '1');
        const items: ReservationRow[] = page === 1 ? [PAID] : page === 2 ? [REFUNDED] : [PENDING];
        return json(reservationsResponse(items, { page, total: 45, totalPages: 3 }));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/reservations']);
    await screen.findByRole('table', { name: 'فهرست رزروها' });

    expect(screen.getByText('صفحه ۱ از ۳')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه قبل' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('?page=2');
    });
    await screen.findByRole('row', { name: /علی رضایی/ });
    expect(screen.getByText('صفحه ۲ از ۳')).toBeInTheDocument();
    expect(lastReservationsCall(fetchMock).searchParams.get('page')).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await screen.findByRole('row', { name: /مریم کاظمی/ });
    expect(screen.getByText('صفحه ۳ از ۳')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'صفحه قبل' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('?page=2');
    });
  });
});

describe('admin reservations — empty / loading / error / 404 (@R41 @R56)', () => {
  it('shows the filtered empty state and «پاک‌کردن فیلترها» clears eventId, status and page', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([EVENT_A]));
      }
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        const filtered = url.searchParams.has('eventId') || url.searchParams.has('status');
        return json(reservationsResponse(filtered ? [] : [PAID]));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, [`/admin/reservations?eventId=${EVENT_ID_A}&status=paid`]);
    expect(await screen.findByText(ADMIN_RESERVATIONS_EMPTY_FILTERED_TITLE)).toBeInTheDocument();

    // Inline clear button (toolbar) + the state actions button share the same label.
    const clearButtons = screen.getAllByRole('button', { name: ADMIN_CLEAR_FILTERS_LABEL });
    fireEvent.click(lastOf(clearButtons, 'clear-filters button'));

    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
    expect(await screen.findByRole('table', { name: 'فهرست رزروها' })).toBeInTheDocument();
    const url = lastReservationsCall(fetchMock);
    expect(url.searchParams.has('eventId')).toBe(false);
    expect(url.searchParams.has('status')).toBe(false);
  });

  it('shows the unfiltered empty state when there are no reservations at all', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([]));
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        return json(reservationsResponse([]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/reservations']);
    expect(await screen.findByText(ADMIN_RESERVATIONS_EMPTY_TITLE)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_RESERVATIONS_TITLE })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ADMIN_CLEAR_FILTERS_LABEL })).not.toBeInTheDocument();
  });

  it('shows the loading skeleton with the static h1 while reservations load', async () => {
    const pending = deferred<Response>();
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT_A]));
      if (url.pathname === '/api/admin/reservations' && method === 'GET') return pending.promise;
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/reservations']);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_RESERVATIONS_TITLE })).toBeInTheDocument();
    expect(screen.getByText('در حال بارگذاری رزروها…')).toBeInTheDocument();

    pending.resolve(json(reservationsResponse([PAID])));
    expect(await screen.findByRole('table', { name: 'فهرست رزروها' })).toBeInTheDocument();
    expect(screen.queryByText('در حال بارگذاری رزروها…')).not.toBeInTheDocument();
  });

  it('shows an error state with retry and refetches on retry', async () => {
    let fail = true;
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT_A]));
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        if (fail) return errorResponse(403, 'FORBIDDEN', 'دسترسی مجاز نیست.');
        return json(reservationsResponse([PAID]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/reservations']);
    expect(await screen.findByText('فهرست رزروها بارگذاری نشد')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_RESERVATIONS_TITLE })).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByRole('table', { name: 'فهرست رزروها' })).toBeInTheDocument();
  });

  it('renders the static h1 on 404 (routes.test.tsx scenario) and shows the error state', async () => {
    mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/reservations']);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_RESERVATIONS_TITLE })).toBeInTheDocument();
    expect(await screen.findByText('فهرست رزروها بارگذاری نشد')).toBeInTheDocument();
  });

  it('shows a Persian 422 filter message with a clear-filters action', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT_A]));
      if (url.pathname === '/api/admin/reservations' && method === 'GET') {
        return errorResponse(422, 'VALIDATION_FAILED', 'پارامترهای نامعتبر', {
          fields: [{ field: 'eventId', message: 'شناسه رویداد نامعتبر است.' }],
        });
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, [`/admin/reservations?eventId=${EVENT_ID_A}`]);
    expect(await screen.findByText('فیلترها معتبر نیستند')).toBeInTheDocument();
    const clearButtons = screen.getAllByRole('button', { name: ADMIN_CLEAR_FILTERS_LABEL });
    fireEvent.click(lastOf(clearButtons, 'clear-filters button'));
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
  });
});

// Keep the pagination helper response shape covered for page counts used above.
describe('admin reservations — count message', () => {
  it('formats counts with Persian digits', () => {
    expect(reservationCountMessage(0)).toBe('۰ رزرو پیدا شد');
    expect(reservationCountMessage(12)).toBe('۱۲ رزرو پیدا شد');
    expect(pageOf([], { total: 120 }).meta.total).toBe(120);
  });
});
