// @vitest-environment jsdom
// @R10 @R11 @R14 @R50 @R51 @R56 — discovery page (/): playbill programme list, URL-driven
// search + Jalali date filters (Persian/Latin digits, invalid date blocked client-side,
// server 422 alert), clear filters, pagination with keepPreviousData, and loading / empty /
// error states with retry. All displayed numbers are Persian digits and dates are Jalali.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '../../../../../src/web/src/api/queries';
import type {
  EventSummary,
  EventsListResponse,
  PaginatedMeta,
} from '../../../../../src/web/src/api/types.gen';
import EventsPage from '../../../../../src/web/src/features/events/EventsPage';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

function mockFetch(handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const result = await handler(url, init ?? {});
    if (result) return result;
    return json({ error: { code: 'NOT_FOUND', message: 'موردی یافت نشد.' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function eventsCalls(fetchMock: ReturnType<typeof mockFetch>): URL[] {
  return fetchMock.mock.calls
    .map(([input]) => new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://localhost'))
    .filter((url) => url.pathname === '/api/events');
}

function lastEventsCall(fetchMock: ReturnType<typeof mockFetch>): URL {
  const calls = eventsCalls(fetchMock);
  const last = calls[calls.length - 1];
  if (!last) throw new Error('expected at least one GET /api/events call');
  return last;
}

function makeEvent(overrides: Partial<EventSummary> = {}): EventSummary {
  return {
    id: 'e-1',
    title: 'همایش سالانه هوش مصنوعی',
    venue: 'تالار اجتماعات دانشگاه',
    // 19:00 Asia/Tehran on Saturday 12 Dey 1405 (2027-01-02).
    startAt: '2027-01-02T15:30:00.000Z',
    endAt: '2027-01-02T18:00:00.000Z',
    priceToman: 120_000,
    totalSeats: 60,
    availableSeats: 50,
    ...overrides,
  };
}

function listResponse(
  items: EventSummary[],
  meta: Partial<PaginatedMeta> = {},
): EventsListResponse {
  const total = meta.total ?? items.length;
  const pageSize = meta.pageSize ?? 20;
  return {
    items,
    meta: {
      page: meta.page ?? 1,
      pageSize,
      total,
      totalPages: meta.totalPages ?? Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

function renderEvents(path: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <EventsPage /> },
      { path: '/events/:id', element: <div data-testid="event-detail-stub" /> },
    ],
    { initialEntries: [path] },
  );
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

beforeEach(() => {
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------

describe('EventsPage — loading and list (@R10, @R50, @R51, @R56)', () => {
  it('keeps the h1 visible and shows 3 skeleton rows with aria-busy while loading', async () => {
    const pending = deferred<Response>();
    mockFetch((url) => (url.pathname === '/api/events' ? pending.promise : undefined));

    renderEvents('/');

    expect(
      screen.getByRole('heading', { level: 1, name: 'رویدادهای پیشِ رو' }),
    ).toBeInTheDocument();
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(within(region).getByText('در حال بارگذاری رویدادها…')).toBeInTheDocument();
    expect(region.querySelectorAll('.skeleton-row')).toHaveLength(3);

    // The featured playbill skeleton holds the playbill's footprint while the first page loads.
    const featuredSkeleton = document.querySelector('.featured--skeleton');
    expect(featuredSkeleton).not.toBeNull();
    expect(featuredSkeleton).toHaveAttribute('aria-hidden', 'true');
    expect(featuredSkeleton!.querySelector('.playbill.featured-skeleton')).not.toBeNull();
    expect(featuredSkeleton!.querySelectorAll('.skeleton')).toHaveLength(5);
    for (const hook of [
      'featured-skeleton__cat',
      'featured-skeleton__title',
      'featured-skeleton__date',
      'featured-skeleton__meta',
      'featured-skeleton__foot',
    ]) {
      expect(featuredSkeleton!.querySelector(`.${hook}`)).not.toBeNull();
    }

    pending.resolve(json(listResponse([makeEvent()])));
    expect(
      await screen.findByRole('heading', { level: 3, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
  });

  it('promotes the first unfiltered event to the featured playbill with decision data', async () => {
    mockFetch((url) => (url.pathname === '/api/events' ? json(listResponse([makeEvent()])) : undefined));

    renderEvents('/');

    const featured = await screen.findByRole('article');
    expect(featured).toHaveClass('playbill');
    expect(within(featured).getByText('رویداد ویژه')).toBeInTheDocument();
    expect(
      within(featured).getByRole('heading', { level: 3, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
    const links = within(featured).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toHaveAttribute('href', '/events/e-1');
    expect(
      within(featured).getByRole('link', { name: 'دیدن جزئیات و انتخاب صندلی' }),
    ).toHaveAttribute('href', '/events/e-1');
    expect(within(featured).getByText('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰')).toBeInTheDocument();
    expect(within(featured).getByText('تالار اجتماعات دانشگاه')).toBeInTheDocument();
    expect(within(featured).getByText('۲۱:۳۰')).toBeInTheDocument();
    expect(featured.querySelector('.playbill__left')).toHaveTextContent(
      '۵۰ صندلی آزاد از ۶۰ صندلی',
    );
    expect(within(featured).getByText('۱۲۰٬۰۰۰ تومان')).toBeInTheDocument();
    // A single-event page has no ruled list left below the featured playbill.
    expect(screen.queryByRole('list', { name: 'فهرست رویدادها' })).not.toBeInTheDocument();
  });

  it('hides the featured playbill when filters are active or on later pages', async () => {
    mockFetch((url) =>
      url.pathname === '/api/events'
        ? json(listResponse([makeEvent()], { page: Number(url.searchParams.get('page') ?? '1'), total: 25, totalPages: 2 }))
        : undefined,
    );

    const { router } = renderEvents('/?q=%D9%87%D9%88%D8%B4');

    const list = await screen.findByRole('list', { name: 'فهرست رویدادها' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.queryByText('رویداد ویژه')).not.toBeInTheDocument();

    // Clearing the filter returns to the unfiltered first page, where the playbill returns.
    const clearButtons = screen.getAllByRole('button', { name: 'پاک کردن فیلترها' });
    fireEvent.click(clearButtons[clearButtons.length - 1]!);
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(await screen.findByRole('article')).toHaveClass('playbill');
  });

  it('renders playbill rows with date index, venue, Jalali date/time, price and seat states', async () => {
    const events = [
      makeEvent(),
      makeEvent({
        id: 'e-2',
        title: 'کارگاه طراحی رابط کاربری',
        venue: 'کلاس ۲۰۴',
        startAt: '2027-01-04T12:00:00.000Z',
        priceToman: 0,
        totalSeats: 40,
        availableSeats: 0,
      }),
      makeEvent({
        id: 'e-3',
        title: 'جشنواره پاییزی',
        availableSeats: undefined as unknown as number,
      }),
    ];
    mockFetch((url) => (url.pathname === '/api/events' ? json(listResponse(events)) : undefined));

    renderEvents('/');

    const featured = await screen.findByRole('article');
    expect(
      within(featured).getByRole('heading', { level: 3, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
    expect(featured.querySelector('.playbill__left')).toHaveTextContent(
      '۵۰ صندلی آزاد از ۶۰ صندلی',
    );

    const list = screen.getByRole('list', { name: 'فهرست رویدادها' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);

    const first = rows[0]!;
    expect(
      within(first).getByRole('heading', { level: 2, name: 'کارگاه طراحی رابط کاربری' }),
    ).toBeInTheDocument();
    expect(within(first).getByRole('link')).toHaveAttribute('href', '/events/e-2');
    expect(first.querySelector('.date-index__day')).toHaveTextContent('۱۴');
    expect(first.querySelector('.date-index__month')).toHaveTextContent('دی');
    expect(first.querySelector('.date-index__weekday')).toHaveTextContent('دوشنبه');
    expect(within(first).getByText('کلاس ۲۰۴')).toBeInTheDocument();
    expect(within(first).getByText('دوشنبه ۱۴ دی ۱۴۰۵ — ۱۵:۳۰')).toBeInTheDocument();
    expect(within(first).getByText('ظرفیت تکمیل شد')).toHaveClass('ruled-list__seats--full');
    expect(within(first).getByText('رایگان')).toBeInTheDocument();

    const second = rows[1]!;
    expect(
      within(second).getByRole('heading', { level: 2, name: 'جشنواره پاییزی' }),
    ).toBeInTheDocument();
    expect(within(second).getByText('تالار اجتماعات دانشگاه')).toBeInTheDocument();
    const unknown = within(second).getByText('—');
    expect(unknown).toHaveAttribute('aria-label', 'تعداد صندلی موجود نامشخص است');

    // R50: every number shown to the user is in Persian digits (featured + list).
    const main = document.querySelector('.discovery__main');
    expect(main?.textContent ?? '').not.toMatch(/[0-9]/);
  });
});

describe('EventsPage — URL-driven filters (@R11, @R50, @R51)', () => {
  it('reads q/from/to/page from the URL, seeds the form and calls the API with ISO dates', async () => {
    const fetchMock = mockFetch((url) =>
      url.pathname === '/api/events'
        ? json(listResponse([makeEvent()], { page: 2, total: 25, totalPages: 2 }))
        : undefined,
    );

    renderEvents('/?q=%D9%87%D9%88%D8%B4+%D9%85%D8%B5%D9%86%D9%88%D8%B9%DB%8C&from=1405/10/12&to=1405/10/14&page=2');

    await screen.findByRole('list', { name: 'فهرست رویدادها' });
    const call = lastEventsCall(fetchMock);
    expect(call.searchParams.get('q')).toBe('هوش مصنوعی');
    expect(call.searchParams.get('from')).toBe('2027-01-02');
    expect(call.searchParams.get('to')).toBe('2027-01-04');
    expect(call.searchParams.get('page')).toBe('2');
    expect(call.searchParams.get('pageSize')).toBe('20');

    expect(screen.getByLabelText('جستجوی رویداد')).toHaveValue('هوش مصنوعی');
    expect(screen.getByLabelText('از تاریخ')).toHaveValue('1405/10/12');
    expect(screen.getByLabelText('تا تاریخ')).toHaveValue('1405/10/14');
    expect(screen.getByText('صفحه ۲ از ۲')).toBeInTheDocument();
  });

  it('submits search + Jalali dates typed with Persian digits and resets to page 1', async () => {
    const fetchMock = mockFetch((url) =>
      url.pathname === '/api/events'
        ? json(
            listResponse([makeEvent()], {
              page: Number(url.searchParams.get('page') ?? '1'),
              total: 45,
              totalPages: 3,
            }),
          )
        : undefined,
    );
    const { router } = renderEvents('/?page=3');

    await screen.findByRole('list', { name: 'فهرست رویدادها' });
    fireEvent.change(screen.getByLabelText('جستجوی رویداد'), { target: { value: '  کارگاه  ' } });
    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '۱۴۰۵/۱۰/۱۲' } });
    fireEvent.change(screen.getByLabelText('تا تاریخ'), { target: { value: '۱۴۰۵/۱۰/۱۴' } });
    fireEvent.click(screen.getByRole('button', { name: 'اعمال فیلترها' }));

    await waitFor(() => {
      const params = new URLSearchParams(router.state.location.search);
      expect(params.get('q')).toBe('کارگاه');
      expect(params.get('from')).toBe('1405/10/12');
      expect(params.get('to')).toBe('1405/10/14');
      expect(params.get('page')).toBeNull();
    });

    await waitFor(() => expect(eventsCalls(fetchMock).length).toBe(2));
    const call = lastEventsCall(fetchMock);
    expect(call.searchParams.get('q')).toBe('کارگاه');
    expect(call.searchParams.get('from')).toBe('2027-01-02');
    expect(call.searchParams.get('to')).toBe('2027-01-04');
    expect(call.searchParams.get('page')).toBe('1');
  });

  it('shows a Persian inline error for an invalid date and makes no API call', async () => {
    const fetchMock = mockFetch((url) =>
      url.pathname === '/api/events' ? json(listResponse([makeEvent()])) : undefined,
    );
    const { router } = renderEvents('/');

    await screen.findByRole('article');
    const callsBefore = eventsCalls(fetchMock).length;

    fireEvent.change(screen.getByLabelText('از تاریخ'), { target: { value: '۱۴۰۵/۱۳/۴۰' } });
    fireEvent.click(screen.getByRole('button', { name: 'اعمال فیلترها' }));

    const fromInput = screen.getByLabelText('از تاریخ');
    expect(fromInput).toHaveAttribute('aria-invalid', 'true');
    expect(
      await screen.findByText('تاریخ شروع معتبر نیست؛ آن را مانند ۱۴۰۵/۱۰/۱۲ وارد کنید.'),
    ).toBeInTheDocument();
    await waitFor(() => expect(fromInput).toHaveFocus());
    expect(router.state.location.search).toBe('');

    // End date before start date is rejected on the «تا تاریخ» field as well.
    fireEvent.change(fromInput, { target: { value: '1405/10/14' } });
    fireEvent.change(screen.getByLabelText('تا تاریخ'), { target: { value: '1405/10/12' } });
    fireEvent.click(screen.getByRole('button', { name: 'اعمال فیلترها' }));
    expect(
      await screen.findByText('تاریخ پایان نباید پیش از تاریخ شروع باشد.'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('تا تاریخ')).toHaveAttribute('aria-invalid', 'true');

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(eventsCalls(fetchMock).length).toBe(callsBefore);
    expect(router.state.location.search).toBe('');
  });

  it('shows a Persian alert when the server rejects the filters with 422', async () => {
    mockFetch((url) =>
      url.pathname === '/api/events'
        ? json({ error: { code: 'VALIDATION_FAILED', message: 'اطلاعات ارسالی نامعتبر است.' } }, 422)
        : undefined,
    );

    renderEvents('/?from=1405/10/12');

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('فیلترها معتبر نیستند')).toBeInTheDocument();
  });

  it('clears every filter back to / and refetches without filter params', async () => {
    const fetchMock = mockFetch((url) =>
      url.pathname === '/api/events'
        ? json(
            listResponse([makeEvent()], {
              page: Number(url.searchParams.get('page') ?? '1'),
              total: 25,
              totalPages: 2,
            }),
          )
        : undefined,
    );
    const { router } = renderEvents('/?q=%D9%87%D9%88%D8%B4&from=1405/10/12&page=2');

    await screen.findByRole('list', { name: 'فهرست رویدادها' });
    fireEvent.click(screen.getByRole('button', { name: 'پاک کردن فیلترها' }));

    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(screen.getByLabelText('جستجوی رویداد')).toHaveValue('');
    expect(screen.getByLabelText('از تاریخ')).toHaveValue('');
    expect(screen.getByLabelText('تا تاریخ')).toHaveValue('');

    await waitFor(() => expect(eventsCalls(fetchMock).length).toBe(2));
    const call = lastEventsCall(fetchMock);
    expect(call.searchParams.has('q')).toBe(false);
    expect(call.searchParams.has('from')).toBe(false);
    expect(call.searchParams.has('to')).toBe(false);
    expect(call.searchParams.get('page')).toBe('1');
  });
});

describe('EventsPage — empty, error and pagination (@R14, @R56)', () => {
  it('shows the filtered-empty state and lets the user clear filters', async () => {
    mockFetch((url) =>
      url.pathname === '/api/events' ? json(listResponse([])) : undefined,
    );
    const { router } = renderEvents('/?q=%D9%86%D8%A7%D9%85%D9%88%D8%AC%D9%88%D8%AF');

    expect(
      await screen.findByRole('heading', { level: 2, name: 'رویدادی پیدا نشد' }),
    ).toBeInTheDocument();

    const clearButtons = screen.getAllByRole('button', { name: 'پاک کردن فیلترها' });
    fireEvent.click(clearButtons[clearButtons.length - 1]!);

    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(screen.getByLabelText('جستجوی رویداد')).toHaveValue('');
  });

  it('shows the unfiltered-empty state when no events are published yet', async () => {
    mockFetch((url) =>
      url.pathname === '/api/events' ? json(listResponse([])) : undefined,
    );

    renderEvents('/');

    expect(
      await screen.findByRole('heading', { level: 2, name: 'فعلاً رویدادی ثبت نشده است' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'بررسی دوباره' })).toBeInTheDocument();
  });

  it('shows the error state and recovers after «تلاش دوباره»', async () => {
    let attempt = 0;
    mockFetch((url) => {
      if (url.pathname !== '/api/events') return undefined;
      attempt += 1;
      if (attempt === 1) {
        return json({ error: { code: 'VALIDATION_FAILED', message: 'درخواست نامعتبر است.' } }, 400);
      }
      return json(listResponse([makeEvent()]));
    });

    renderEvents('/');

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('رویدادها بارگذاری نشد')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(
      await screen.findByRole('heading', { level: 3, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
  });

  it('clamps an out-of-range ?page= to the last page instead of dead-ending on the empty state', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.pathname !== '/api/events') return undefined;
      const page = Number(url.searchParams.get('page') ?? '1');
      if (page === 9) return json(listResponse([], { page: 9, total: 25, totalPages: 2 }));
      return json(
        listResponse([makeEvent({ id: 'e-9', title: 'رویداد صفحه دوم' })], {
          page,
          total: 25,
          totalPages: 2,
        }),
      );
    });
    const { router } = renderEvents('/?page=9');

    // The first (empty) response for page 9 is never shown as «فعلاً رویدادی ثبت نشده است».
    const list = await screen.findByRole('list', { name: 'فهرست رویدادها' });
    expect(within(list).getByRole('heading', { level: 2, name: 'رویداد صفحه دوم' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: 'فعلاً رویدادی ثبت نشده است' }),
    ).not.toBeInTheDocument();
    expect(router.state.location.search).toBe('?page=2');
    expect(screen.getByText('صفحه ۲ از ۲')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه قبل' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeDisabled();

    // No clamp loop: page 9 is requested once, page 2 once.
    const requestedPages = eventsCalls(fetchMock).map((url) => url.searchParams.get('page'));
    expect(requestedPages).toEqual(['9', '2']);
  });

  it('paginates with previous/next and keeps the previous page visible while the next loads', async () => {
    const page2 = deferred<Response>();
    mockFetch((url) => {
      if (url.pathname !== '/api/events') return undefined;
      const page = Number(url.searchParams.get('page') ?? '1');
      if (page === 1) {
        return json(listResponse([makeEvent()], { page: 1, total: 25, totalPages: 2 }));
      }
      return page2.promise;
    });
    const { router } = renderEvents('/');

    await screen.findByRole('heading', { level: 3, name: 'همایش سالانه هوش مصنوعی' });
    expect(screen.getByText('صفحه ۱ از ۲')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه قبل' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'صفحه بعد' }));
    await waitFor(() => expect(router.state.location.search).toBe('?page=2'));

    // keepPreviousData: the previous rows stay rendered (aria-busy) until page 2 arrives.
    expect(
      screen.getByRole('heading', { level: 2, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'فهرست رویدادها' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getByText('در حال به‌روزرسانی فهرست…')).toBeInTheDocument();

    page2.resolve(
      json(
        listResponse([makeEvent({ id: 'e-9', title: 'رویداد صفحه دوم' })], {
          page: 2,
          total: 25,
          totalPages: 2,
        }),
      ),
    );

    expect(
      await screen.findByRole('heading', { level: 2, name: 'رویداد صفحه دوم' }),
    ).toBeInTheDocument();
    expect(screen.getByText('صفحه ۲ از ۲')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'صفحه بعد' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'صفحه قبل' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'صفحه قبل' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
    // Page 1 is still fresh in the query cache, so it renders instantly without a refetch.
    expect(
      screen.getByRole('heading', { level: 3, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
    expect(screen.getByText('صفحه ۱ از ۲')).toBeInTheDocument();
  });
});
