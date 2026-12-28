// @vitest-environment jsdom
// @R38 @R39 @R40 @R50 @R51 @R56 — admin events panel (/admin/events): table with status badges,
// seat counts + simulated revenue in Persian digits, Jalali start date (Tehran), URL-driven
// status filter + pagination, cancel confirm dialog (consequences + POST .../cancel + refresh),
// disabled cancel for cancelled events, loading / error+retry / empty states, static h1 on 404.
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminEventsPage, {
  ADMIN_EVENTS_TITLE,
} from '../../../../../src/web/src/features/admin/AdminEventsPage';
import {
  CANCEL_CONFIRM_LABEL,
  CANCEL_CONSEQUENCES,
  CANCEL_CONFIRM_BUSY_LABEL,
  CANCEL_DISABLED_LABEL,
  CANCEL_DISMISS_LABEL,
  CANCEL_DIALOG_TITLE,
  cancelSuccessMessage,
} from '../../../../../src/web/src/features/admin/labels';
import {
  EVENT_ID_A,
  EVENT_ID_B,
  EVENT_ID_C,
  PINNED_NOW_ISO,
  callsTo,
  deferred,
  errorResponse,
  eventsResponse,
  firstOf,
  json,
  makeAdminEvent,
  mockApi,
  pageOf,
  renderRoutes,
} from './_helpers';
import type { AdminEventRow } from '../../../../../src/web/src/api/types.gen';

const ROUTES = [
  { path: '/', element: <div data-testid="home-stub" /> },
  { path: '/admin/events', element: <AdminEventsPage /> },
  { path: '/admin/events/new', element: <div data-testid="new-stub" /> },
  { path: '/admin/events/:id/edit', element: <div data-testid="edit-stub" /> },
  { path: '/admin/reservations', element: <div data-testid="reservations-stub" /> },
];

const PUBLISHED = makeAdminEvent({
  id: EVENT_ID_A,
  title: 'همایش سالانه هوش مصنوعی',
  venue: 'تالار اجتماعات دانشگاه',
  status: 'published',
  rows: 12,
  seatsPerRow: 10,
  totalSeats: 120,
  heldSeats: 4,
  soldSeats: 48,
  availableSeats: 68,
  simulatedRevenueToman: 5_760_000,
});

const DRAFT = makeAdminEvent({
  id: EVENT_ID_B,
  title: 'کارگاه عکاسی نجومی',
  venue: 'آسمان‌نمای دانشگاه',
  status: 'draft',
  startAt: '2027-01-03T12:30:00.000Z',
  endAt: '2027-01-03T15:00:00.000Z',
  priceToman: 0,
  totalSeats: 40,
  heldSeats: 0,
  soldSeats: 0,
  availableSeats: 40,
  simulatedRevenueToman: 0,
});

const CANCELLED = makeAdminEvent({
  id: EVENT_ID_C,
  title: 'شب شعر پاییزی',
  venue: 'سالن آمفی‌تئاتر',
  status: 'cancelled',
  totalSeats: 60,
  heldSeats: 0,
  soldSeats: 10,
  availableSeats: 50,
  simulatedRevenueToman: 1_100_000,
});

function lastListCall(fetchMock: ReturnType<typeof mockApi>): URL {
  const calls = callsTo(fetchMock, 'GET', '/api/admin/events');
  const last = calls[calls.length - 1];
  if (!last) throw new Error('expected at least one GET /api/admin/events call');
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

describe('admin events page — table (@R38 @R50 @R51)', () => {
  it('renders badges, seat counts, simulated revenue and Jalali start in every state', async () => {
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([PUBLISHED, DRAFT, CANCELLED]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);

    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EVENTS_TITLE })).toBeInTheDocument();

    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    expect(table).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'رویداد' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'درآمد شبیه‌سازی‌شده' })).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(4); // header + 3 events

    // --- published event row ---
    const publishedRow = within(table).getByRole('row', { name: /همایش سالانه هوش مصنوعی/ });
    expect(within(publishedRow).getByText('تالار اجتماعات دانشگاه')).toBeInTheDocument();
    // 15:30 UTC = 19:00 Asia/Tehran, Saturday 12 Dey 1405.
    expect(within(publishedRow).getByText('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰')).toBeInTheDocument();
    expect(within(publishedRow).getByText('منتشرشده')).toBeInTheDocument();
    const stats = within(publishedRow).getByText('ظرفیت کل').closest('dl') as HTMLElement;
    expect(within(stats).getByText('ظرفیت کل').nextElementSibling).toHaveTextContent('۱۲۰');
    expect(within(stats).getByText('رزرو موقت').nextElementSibling).toHaveTextContent('۴');
    expect(within(stats).getByText('فروخته‌شده').nextElementSibling).toHaveTextContent('۴۸');
    expect(within(stats).getByText('آزاد').nextElementSibling).toHaveTextContent('۶۸');
    expect(within(publishedRow).getByText('۵٬۷۶۰٬۰۰۰ تومان')).toBeInTheDocument();
    expect(within(publishedRow).getByRole('link', { name: 'ویرایش' })).toHaveAttribute(
      'href',
      `/admin/events/${EVENT_ID_A}/edit`,
    );
    expect(within(publishedRow).getByRole('button', { name: CANCEL_DIALOG_TITLE })).toBeEnabled();

    // --- draft event row: free event shows ۰ تومان, badge «پیش‌نویس» ---
    const draftRow = within(table).getByRole('row', { name: /کارگاه عکاسی نجومی/ });
    expect(within(draftRow).getByText('پیش‌نویس')).toBeInTheDocument();
    expect(within(draftRow).getByText('۰ تومان')).toBeInTheDocument();
    expect(within(draftRow).getByText('یکشنبه ۱۳ دی ۱۴۰۵ — ۱۶:۰۰')).toBeInTheDocument();

    // --- cancelled row: danger badge, cancel button disabled ---
    const cancelledRow = within(table).getByRole('row', { name: /شب شعر پاییزی/ });
    expect(within(cancelledRow).getByText('لغوشده')).toBeInTheDocument();
    expect(within(cancelledRow).getByText('۱٬۱۰۰٬۰۰۰ تومان')).toBeInTheDocument();
    const disabledCancel = within(cancelledRow).getByRole('button', { name: CANCEL_DIALOG_TITLE });
    expect(disabledCancel).toBeDisabled();
    // The explanation is exposed to AT via aria-describedby, not only the title tooltip.
    expect(disabledCancel).toHaveAccessibleDescription(CANCEL_DISABLED_LABEL);
    // The published row's cancel button has no description.
    expect(
      within(publishedRow).getByRole('button', { name: CANCEL_DIALOG_TITLE }),
    ).not.toHaveAttribute('aria-describedby');
    // Explicit ARIA roles keep table semantics when the mobile CSS stacks the rows.
    expect(table).toHaveAttribute('role', 'table');
    expect(table).toHaveClass('admin-table--events');
    expect(within(publishedRow).getByRole('rowheader', { name: /همایش سالانه هوش مصنوعی/ })).toBeInTheDocument();
    expect(within(publishedRow).getAllByRole('cell')).toHaveLength(5);

    // Header action + admin section nav.
    expect(screen.getByRole('link', { name: 'رویداد جدید' })).toHaveAttribute('href', '/admin/events/new');
    const nav = screen.getByRole('navigation', { name: 'بخش‌های پنل مدیریت' });
    expect(within(nav).getByRole('link', { name: 'رویدادها' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'رزروها' })).toHaveAttribute('href', '/admin/reservations');

    // Persian digits only for the Toman amounts (no Latin digits).
    expect(within(publishedRow).queryByText(/[0-9]/)).toBeNull();
  });
});

describe('admin events page — URL-driven filters + pagination (@R38 @R50)', () => {
  it('reads ?status=&page= into the request and mirrors status filter changes to the URL', async () => {
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        const page = Number(url.searchParams.get('page') ?? '1');
        return json(eventsResponse([PUBLISHED], { page, total: 21, totalPages: 2 }));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/events?page=2&status=draft']);

    await screen.findByRole('table', { name: 'فهرست رویدادها' });
    expect(lastListCall(fetchMock).searchParams.get('status')).toBe('draft');
    expect(lastListCall(fetchMock).searchParams.get('page')).toBe('2');
    expect(lastListCall(fetchMock).searchParams.get('pageSize')).toBe('20');

    const filter = screen.getByLabelText('فیلتر وضعیت رویداد');
    expect(filter).toHaveValue('draft');

    fireEvent.change(filter, { target: { value: 'published' } });

    await waitFor(() => {
      expect(router.state.location.search).toBe('?status=published');
    });
    await waitFor(() => {
      const url = lastListCall(fetchMock);
      expect(url.searchParams.get('status')).toBe('published');
      expect(url.searchParams.get('page')).toBe('1');
    });

    // «همه وضعیت‌ها» removes the status param entirely.
    fireEvent.change(filter, { target: { value: '' } });
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
    await waitFor(() => {
      expect(lastListCall(fetchMock).searchParams.has('status')).toBe(false);
    });
  });

  it('ignores an invalid ?status= in the URL, never sends it and cleans the URL', async () => {
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([PUBLISHED]));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/events?status=bogus']);
    await screen.findByRole('table', { name: 'فهرست رویدادها' });

    expect(lastListCall(fetchMock).searchParams.has('status')).toBe(false);
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
  });

  it('paginates with Persian-digit «صفحه X از Y» and mirrors ?page= (clamping out-of-range pages)', async () => {
    const TOTAL = 45;
    const TOTAL_PAGES = 3;
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        const requested = Number(url.searchParams.get('page') ?? '1');
        if (requested > TOTAL_PAGES) {
          return json(
            pageOf<AdminEventRow>([], { page: requested, total: TOTAL, totalPages: TOTAL_PAGES }),
          );
        }
        const pageItems =
          requested === 1
            ? [PUBLISHED]
            : requested === 2
              ? [DRAFT]
              : [CANCELLED];
        return json(
          pageOf<AdminEventRow>(pageItems, { page: requested, total: TOTAL, totalPages: TOTAL_PAGES }),
        );
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/events']);
    await screen.findByRole('table', { name: 'فهرست رویدادها' });

    expect(screen.getByText('صفحه ۱ از ۳')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه قبل' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('?page=2');
    });
    await screen.findByRole('row', { name: /کارگاه عکاسی نجومی/ });
    expect(screen.getByText('صفحه ۲ از ۳')).toBeInTheDocument();
    expect(lastListCall(fetchMock).searchParams.get('page')).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await screen.findByRole('row', { name: /شب شعر پاییزی/ });
    expect(screen.getByText('صفحه ۳ از ۳')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeDisabled();

    // Out-of-range ?page= is clamped (replace) to the last page after the response arrives.
    cleanup();
    renderRoutes(ROUTES, ['/admin/events?page=9']);
    await screen.findByRole('row', { name: /شب شعر پاییزی/ });
    const last = lastListCall(fetchMock);
    expect(last.searchParams.get('page')).toBe('3');
  });
});

describe('admin events page — cancel dialog (@R40 @R56)', () => {
  it('lists the consequences, posts the cancel, refreshes the list and announces success', async () => {
    let cancelled = false;
    const pending = deferred<Response>();
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        const row = cancelled ? { ...PUBLISHED, status: 'cancelled' as const } : PUBLISHED;
        return json(eventsResponse([row, DRAFT]));
      }
      if (url.pathname === `/api/admin/events/${EVENT_ID_A}/cancel` && method === 'POST') {
        return pending.promise.then((response) => {
          if (response.ok) cancelled = true;
          return response;
        });
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    const row = within(table).getByRole('row', { name: /همایش سالانه هوش مصنوعی/ });

    const opener = within(row).getByRole('button', { name: CANCEL_DIALOG_TITLE });
    opener.focus();
    fireEvent.click(opener);

    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    expect(within(dialog).getByText(/همایش سالانه هوش مصنوعی/)).toBeInTheDocument();
    const items = within(dialog).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([...CANCEL_CONSEQUENCES]);
    // The consequences include the no-real-money refund statement and irreversibility.
    expect(within(dialog).getByText(/بازپرداخت شبیه‌سازی‌شده/)).toBeInTheDocument();
    expect(within(dialog).getByText('این کار قابل بازگشت نیست.')).toBeInTheDocument();

    const confirm = within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL });
    const dismiss = within(dialog).getByRole('button', { name: CANCEL_DISMISS_LABEL });

    fireEvent.click(confirm);

    // Pending: both buttons disabled, busy label shown, request already in flight.
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_BUSY_LABEL })).toBeDisabled();
    });
    expect(dismiss).toBeDisabled();
    const postCalls = callsTo(fetchMock, 'POST', `/api/admin/events/${EVENT_ID_A}/cancel`);
    expect(postCalls).toHaveLength(1);
    expect(firstOf(postCalls).init.body).toBeUndefined();

    // Resolve: dialog closes, list refetches and shows the cancelled row, success toast appears.
    pending.resolve(json({ ...PUBLISHED, status: 'cancelled' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText(cancelSuccessMessage(PUBLISHED.title))).toBeInTheDocument();

    await waitFor(() => {
      expect(callsTo(fetchMock, 'GET', '/api/admin/events').length).toBeGreaterThanOrEqual(2);
    });
    const refreshedRow = within(await screen.findByRole('table', { name: 'فهرست رویدادها' })).getByRole(
      'row',
      { name: /همایش سالانه هوش مصنوعی/ },
    );
    expect(within(refreshedRow).getByText('لغوشده')).toBeInTheDocument();
    expect(within(refreshedRow).getByRole('button', { name: CANCEL_DIALOG_TITLE })).toBeDisabled();
  });

  it('@R40 @R53 moves keyboard focus to the cancelled row\'s «ویرایش» link (never <body>) after a confirmed cancel', async () => {
    let cancelled = false;
    const pending = deferred<Response>();
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        const row = cancelled ? { ...PUBLISHED, status: 'cancelled' as const } : PUBLISHED;
        return json(eventsResponse([row, DRAFT]));
      }
      if (url.pathname === `/api/admin/events/${EVENT_ID_A}/cancel` && method === 'POST') {
        return pending.promise.then((response) => {
          if (response.ok) cancelled = true;
          return response;
        });
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    const row = within(table).getByRole('row', { name: /همایش سالانه هوش مصنوعی/ });
    const opener = within(row).getByRole('button', { name: CANCEL_DIALOG_TITLE });
    opener.focus();
    fireEvent.click(opener);

    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL }));

    // Resolve the cancel; the dialog closes (restoring focus to the opener, which the refetch
    // then disables) and the list refetches with the row now cancelled.
    pending.resolve(json({ ...PUBLISHED, status: 'cancelled' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const refreshedRow = within(await screen.findByRole('table', { name: 'فهرست رویدادها' })).getByRole(
      'row',
      { name: /همایش سالانه هوش مصنوعی/ },
    );
    await waitFor(() => {
      expect(within(refreshedRow).getByText('لغوشده')).toBeInTheDocument();
    });
    // The opener «لغو رویداد» button is now disabled — focus must not be left on it or <body>.
    expect(within(refreshedRow).getByRole('button', { name: CANCEL_DIALOG_TITLE })).toBeDisabled();

    const editLink = within(refreshedRow).getByRole('link', { name: 'ویرایش' });
    await waitFor(() => {
      expect(document.activeElement).toBe(editLink);
    });
  });

  it('does not move focus to the row while the refetch still shows it published (no premature focus)', async () => {
    const firstRefetch = deferred<Response>();
    let listCalls = 0;
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        listCalls += 1;
        if (listCalls === 1) return json(eventsResponse([PUBLISHED, DRAFT]));
        // The refetch after the cancel is held open, so the table still shows the row published.
        return firstRefetch.promise;
      }
      if (url.pathname === `/api/admin/events/${EVENT_ID_A}/cancel` && method === 'POST') {
        return json({ ...PUBLISHED, status: 'cancelled' });
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    const row = within(table).getByRole('row', { name: /همایش سالانه هوش مصنوعی/ });
    const opener = within(row).getByRole('button', { name: CANCEL_DIALOG_TITLE });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(listCalls).toBeGreaterThanOrEqual(2);
    });
    // The refetch is still in flight and the table still shows the row as published: focus must
    // not jump to the (old) row's edit link yet.
    const editLink = document.getElementById(`admin-event-edit-${EVENT_ID_A}`);
    expect(editLink).not.toBeNull();
    expect(document.activeElement).not.toBe(editLink);
    expect(within(table).getByText('منتشرشده')).toBeInTheDocument();

    // Once the refetch settles with the cancelled row, focus lands on that row's edit link.
    firstRefetch.resolve(json(eventsResponse([{ ...PUBLISHED, status: 'cancelled' as const }, DRAFT])));
    const refreshedRow = within(await screen.findByRole('table', { name: 'فهرست رویدادها' })).getByRole(
      'row',
      { name: /همایش سالانه هوش مصنوعی/ },
    );
    await waitFor(() => {
      expect(within(refreshedRow).getByText('لغوشده')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(within(refreshedRow).getByRole('link', { name: 'ویرایش' }));
    });
  });

  it('leaves focus alone when the user has moved it elsewhere before the refetch settles', async () => {
    let cancelDone = false;
    const pendingRefetch = deferred<Response>();
    let listCalls = 0;
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        listCalls += 1;
        if (listCalls === 1) return json(eventsResponse([PUBLISHED, DRAFT]));
        if (cancelDone) return pendingRefetch.promise;
        return json(eventsResponse([PUBLISHED, DRAFT]));
      }
      if (url.pathname === `/api/admin/events/${EVENT_ID_A}/cancel` && method === 'POST') {
        cancelDone = true;
        return json({ ...PUBLISHED, status: 'cancelled' });
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    const row = within(table).getByRole('row', { name: /همایش سالانه هوش مصنوعی/ });
    const opener = within(row).getByRole('button', { name: CANCEL_DIALOG_TITLE });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    // The user moves focus to another control while the refetch is still pending.
    const newEventLink = screen.getAllByRole('link', { name: 'رویداد جدید' })[0]!;
    newEventLink.focus();
    expect(document.activeElement).toBe(newEventLink);

    // The refetch settles with the row cancelled — focus must stay where the user put it.
    pendingRefetch.resolve(
      json(eventsResponse([{ ...PUBLISHED, status: 'cancelled' as const }, DRAFT])),
    );
    const refreshedRow = within(await screen.findByRole('table', { name: 'فهرست رویدادها' })).getByRole(
      'row',
      { name: /همایش سالانه هوش مصنوعی/ },
    );
    await waitFor(() => {
      expect(within(refreshedRow).getByText('لغوشده')).toBeInTheDocument();
    });
    expect(document.activeElement).toBe(newEventLink);
  });

  it('falls back to the page h1 when the cancelled row is filtered out (?status=published)', async () => {
    let cancelled = false;
    // A second published event stays in the filtered list after the cancel.
    const OTHER_PUBLISHED = { ...DRAFT, id: EVENT_ID_B, title: 'کارگاه عکاسی نجومی', status: 'published' as const };
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        const status = url.searchParams.get('status');
        // Under ?status=published the cancelled row disappears from the (filtered) refetch.
        const rows = cancelled
          ? status === 'published'
            ? [OTHER_PUBLISHED]
            : [{ ...PUBLISHED, status: 'cancelled' as const }, DRAFT]
          : [PUBLISHED, DRAFT];
        return json(eventsResponse(rows));
      }
      if (url.pathname === `/api/admin/events/${EVENT_ID_A}/cancel` && method === 'POST') {
        cancelled = true;
        return json({ ...PUBLISHED, status: 'cancelled' });
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events?status=published']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    const row = within(table).getByRole('row', { name: /همایش سالانه هوش مصنوعی/ });
    const opener = within(row).getByRole('button', { name: CANCEL_DIALOG_TITLE });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    const refreshed = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    await waitFor(() => {
      expect(within(refreshed).queryByRole('row', { name: /همایش سالانه هوش مصنوعی/ })).not.toBeInTheDocument();
    });
    const heading = screen.getByRole('heading', { level: 1, name: ADMIN_EVENTS_TITLE });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
  });

  it('«انصراف» closes the dialog without sending a request', async () => {
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([PUBLISHED]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    fireEvent.click(within(table).getByRole('button', { name: CANCEL_DIALOG_TITLE }));

    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL_DISMISS_LABEL }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(callsTo(fetchMock, 'POST', `/api/admin/events/${EVENT_ID_A}/cancel`)).toHaveLength(0);
  });

  it('shows a Persian error alert inside the dialog when the cancel fails', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') {
        return json(eventsResponse([PUBLISHED]));
      }
      if (url.pathname === `/api/admin/events/${EVENT_ID_A}/cancel` && method === 'POST') {
        return errorResponse(500, 'INTERNAL_ERROR', 'خطای داخلی سرور');
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    const table = await screen.findByRole('table', { name: 'فهرست رویدادها' });
    fireEvent.click(within(table).getByRole('button', { name: CANCEL_DIALOG_TITLE }));
    const dialog = await screen.findByRole('dialog', { name: CANCEL_DIALOG_TITLE });
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL }));

    expect(await within(dialog).findByText('رویداد لغو نشد')).toBeInTheDocument();
    expect(within(dialog).getByRole('alert')).toBeInTheDocument();
    // The dialog stays open and the confirm button is usable again.
    expect(screen.getByRole('dialog', { name: CANCEL_DIALOG_TITLE })).toBeInTheDocument();
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: CANCEL_CONFIRM_LABEL })).toBeEnabled();
    });
    // Row is still published.
    expect(within(table).getByText('منتشرشده')).toBeInTheDocument();
  });
});

describe('admin events page — loading / error / empty / 404 (@R38 @R56)', () => {
  it('shows the skeleton while loading and keeps the static h1', async () => {
    const pending = deferred<Response>();
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return pending.promise;
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EVENTS_TITLE })).toBeInTheDocument();
    expect(screen.getByText('در حال بارگذاری رویدادها…')).toBeInTheDocument();

    pending.resolve(json(eventsResponse([PUBLISHED])));
    expect(await screen.findByRole('table', { name: 'فهرست رویدادها' })).toBeInTheDocument();
    expect(screen.queryByText('در حال بارگذاری رویدادها…')).not.toBeInTheDocument();
  });

  it('shows an error state with retry, keeps the h1, and refetches on retry', async () => {
    let fail = true;
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        if (fail) return errorResponse(403, 'FORBIDDEN', 'دسترسی مجاز نیست.');
        return json(eventsResponse([PUBLISHED]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    expect(await screen.findByText('فهرست رویدادها بارگذاری نشد')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EVENTS_TITLE })).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByRole('table', { name: 'فهرست رویدادها' })).toBeInTheDocument();
  });

  it('shows the empty state with a «رویداد جدید» CTA when there are no events', async () => {
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events']);
    expect(await screen.findByText('هنوز رویدادی ثبت نشده است')).toBeInTheDocument();
    const ctas = screen.getAllByRole('link', { name: 'رویداد جدید' });
    expect(ctas.some((link) => link.getAttribute('href') === '/admin/events/new')).toBe(true);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EVENTS_TITLE })).toBeInTheDocument();
  });

  it('shows a filtered empty state whose «پاک‌کردن فیلترها» clears the status filter', async () => {
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        const status = url.searchParams.get('status');
        return json(eventsResponse(status ? [] : [PUBLISHED]));
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/events?status=draft']);
    expect(await screen.findByText('رویدادی با این وضعیت پیدا نشد')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'پاک‌کردن فیلترها' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
    expect(await screen.findByRole('table', { name: 'فهرست رویدادها' })).toBeInTheDocument();
    expect(lastListCall(fetchMock).searchParams.has('status')).toBe(false);
  });

  it('renders the static h1 on 404 (routes.test.tsx scenario) without crashing', async () => {
    mockApi(() => undefined); // every API call answers 404 NOT_FOUND
    renderRoutes(ROUTES, ['/admin/events']);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EVENTS_TITLE })).toBeInTheDocument();
    expect(await screen.findByText('فهرست رویدادها بارگذاری نشد')).toBeInTheDocument();
  });

  it('shows a Persian 422 filter message with a clear-filters action', async () => {
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return errorResponse(422, 'VALIDATION_FAILED', 'پارامترهای نامعتبر', {
          fields: [{ field: 'status', message: 'وضعیت نامعتبر است.' }],
        });
      }
      return undefined;
    });

    const { router } = renderRoutes(ROUTES, ['/admin/events?status=draft']);
    expect(await screen.findByText('فیلترها معتبر نیستند')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'پاک‌کردن فیلترها' }));
    await waitFor(() => {
      expect(router.state.location.search).toBe('');
    });
  });
});
