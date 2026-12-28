// @vitest-environment jsdom
// @R12 @R13 @R15 @R50 @R51 @R52 @R56 — event detail page (/events/:id): playbill block,
// accessible seat map (B6 SeatMap) with the 6-seat cap, selection panel + hold flow (guest
// redirect, 409 conflict, cancelled/started notices, 429 hold limit, 422, 401, network),
// ?seats= restore/mirroring, manual + focus/visibility map refresh, loading/404/error/empty.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SeatStatus } from '@shared/constants';

import { NETWORK_ERROR_MESSAGE } from '../../../../../src/web/src/api/client';
import { createQueryClient } from '../../../../../src/web/src/api/queries';
import type {
  EventDetail,
  Hold,
  HoldCreateRequest,
  Seat,
} from '../../../../../src/web/src/api/types.gen';
import EventDetailPage from '../../../../../src/web/src/features/events/EventDetailPage';
import {
  HOLD_LIMIT_BASE_MESSAGE,
  SEAT_CAP_MESSAGE,
  holdLimitMessage,
} from '../../../../../src/web/src/features/seats/selection';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

interface TestUser {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'admin';
  createdAt: string;
}

const STUDENT: TestUser = {
  id: 'u-student',
  name: 'سارا محمدی',
  email: 'sara@uni.ac.ir',
  role: 'student',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const EVENT_ID = 'e-1';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): Response {
  return json({ error: { code, message, ...(details ? { details } : {}) } }, status);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

function mockApi(handler: Handler, user: TestUser | null = null) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    if (url.pathname === '/api/auth/me') {
      return user
        ? json({ user }, 200)
        : errorResponse(401, 'UNAUTHENTICATED', 'برای ادامه باید وارد شوید.');
    }
    const result = await handler(url, init ?? {});
    if (result) return result;
    return errorResponse(404, 'NOT_FOUND', 'موردی یافت نشد.');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function callsTo(fetchMock: ReturnType<typeof mockApi>, method: string, pathname: string) {
  return fetchMock.mock.calls
    .map(([input, init]) => ({
      url: new URL(
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
        'http://localhost',
      ),
      init: init ?? {},
    }))
    .filter(
      (call) =>
        call.url.pathname === pathname &&
        String(call.init.method ?? 'GET').toUpperCase() === method,
    );
}

function buildSeats(
  rows: number,
  perRow: number,
  statusFor?: (rowLabel: string, seatNumber: number) => SeatStatus,
): Seat[] {
  const seats: Seat[] = [];
  for (let r = 0; r < rows; r += 1) {
    const rowLabel = String.fromCharCode(65 + r);
    for (let n = 1; n <= perRow; n += 1) {
      seats.push({
        id: `s-${rowLabel.toLowerCase()}-${n}`,
        rowLabel,
        seatNumber: n,
        label: `${rowLabel}-${n}`,
        status: statusFor ? statusFor(rowLabel, n) : 'available',
      });
    }
  }
  return seats;
}

/** 2 rows × 3 seats: A-3 held, B-2 sold, the other 4 available. */
function defaultSeats(): Seat[] {
  return buildSeats(2, 3, (rowLabel, seatNumber) => {
    if (rowLabel === 'A' && seatNumber === 3) return 'held';
    if (rowLabel === 'B' && seatNumber === 2) return 'sold';
    return 'available';
  });
}

function makeEventDetail(overrides: Partial<EventDetail> = {}): EventDetail {
  const { seats: seatsOverride, ...rest } = overrides;
  return {
    id: EVENT_ID,
    title: 'همایش سالانه هوش مصنوعی',
    description: 'همایش سالانه دانشکده مهندسی.\nبا سخنرانی استادان.',
    venue: 'تالار اجتماعات دانشگاه',
    // 19:00–21:30 Asia/Tehran on Saturday 12 Dey 1405 (2027-01-02).
    startAt: '2027-01-02T15:30:00.000Z',
    endAt: '2027-01-02T18:00:00.000Z',
    priceToman: 120_000,
    status: 'published',
    rows: 2,
    seatsPerRow: 3,
    ...rest,
    seats: seatsOverride ?? defaultSeats(),
  };
}

function makeHold(overrides: Partial<Hold> = {}): Hold {
  return {
    id: 'h-9',
    eventId: EVENT_ID,
    status: 'active',
    expiresAt: '2027-01-02T15:40:00.000Z',
    createdAt: '2027-01-02T15:30:00.000Z',
    orderId: null,
    seats: [],
    ...overrides,
  };
}

function renderDetail(path: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="events-stub" /> },
      { path: '/events/:id', element: <EventDetailPage /> },
      { path: '/login', element: <div data-testid="login-stub" /> },
      { path: '/checkout/:holdId', element: <div data-testid="checkout-stub" /> },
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

function seatButton(name: string | RegExp) {
  return screen.getByRole('button', { name });
}

function selectionPanel() {
  return screen.getByRole('complementary', { name: 'صندلی‌های شما' });
}

function chips(): string[] {
  const list = screen.queryByRole('list', { name: 'صندلی‌های انتخاب‌شده' });
  if (!list) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

async function loadEvent(handler: Handler, user: TestUser | null = null, path = `/events/${EVENT_ID}`) {
  const fetchMock = mockApi(handler, user);
  const rendered = renderDetail(path);
  await screen.findByRole('heading', { level: 1, name: 'همایش سالانه هوش مصنوعی' });
  return { fetchMock, ...rendered };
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
// loading / 404 / error / empty seats
// ---------------------------------------------------------------------------

describe('EventDetailPage — loading, not found and error states (@R56)', () => {
  it('shows the loading skeleton with an h1 while the event is loading', async () => {
    const pending = deferred<Response>();
    mockApi((url) => (url.pathname === `/api/events/${EVENT_ID}` ? pending.promise : undefined));

    renderDetail(`/events/${EVENT_ID}`);

    expect(screen.getByRole('heading', { level: 1, name: 'جزئیات رویداد' })).toBeInTheDocument();
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-busy', 'true');
    expect(within(region).getByText('در حال بارگذاری رویداد…')).toBeInTheDocument();
    expect(region.querySelectorAll('.skeleton-seat')).toHaveLength(18);
    // Skeleton mirrors the loaded page's block sequence: back link, playbill, 3 seat rows in a
    // 6-column grid, about + selection panels (no leftover state classes).
    expect(region.querySelectorAll('.skeleton-seat-row')).toHaveLength(3);
    for (const row of region.querySelectorAll('.skeleton-seat-row')) {
      expect(row.querySelectorAll('.skeleton-seat')).toHaveLength(6);
    }
    expect(region.querySelector('.playbill.playbill--skeleton')).not.toBeNull();
    expect(region.querySelector('.panel.event-skeleton__seats')).not.toBeNull();
    expect(region.querySelector('.panel.event-skeleton__about')).not.toBeNull();
    expect(region.querySelector('.selection-panel.event-skeleton__selection')).not.toBeNull();
    expect(region.querySelector('.event-skeleton__back')).not.toBeNull();
    expect(region.querySelector('.event-layout')).not.toBeNull();

    pending.resolve(json(makeEventDetail()));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
  });

  it('shows «رویداد پیدا نشد» with a link back to the events list on 404', async () => {
    mockApi((url) =>
      url.pathname === '/api/events/missing'
        ? errorResponse(404, 'NOT_FOUND', 'موردی یافت نشد.')
        : undefined,
    );

    renderDetail('/events/missing');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'رویداد پیدا نشد' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'رفتن به رویدادها' })).toHaveAttribute('href', '/');
  });

  it('shows «اطلاعات رویداد دریافت نشد» and recovers after «تلاش دوباره»', async () => {
    let attempt = 0;
    mockApi((url) => {
      if (url.pathname !== `/api/events/${EVENT_ID}`) return undefined;
      attempt += 1;
      if (attempt === 1) return errorResponse(400, 'VALIDATION_FAILED', 'درخواست نامعتبر است.');
      return json(makeEventDetail());
    });

    renderDetail(`/events/${EVENT_ID}`);

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('اطلاعات رویداد دریافت نشد')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
  });

  it('shows an empty-seats message when the event has no seats', async () => {
    await loadEvent(
      (url) =>
        url.pathname === `/api/events/${EVENT_ID}`
          ? json(makeEventDetail({ seats: [], rows: 0, seatsPerRow: 0 }))
          : undefined,
    );

    expect(screen.getByText('برای این رویداد صندلی تعریف نشده است')).toBeInTheDocument();
    expect(screen.queryByRole('grid')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// playbill + seat map
// ---------------------------------------------------------------------------

describe('EventDetailPage — playbill and seat map (@R12, @R50, @R51, @R52)', () => {
  it('renders the playbill block with Jalali date, duration, venue, price and availability', async () => {
    await loadEvent((url) =>
      url.pathname === `/api/events/${EVENT_ID}` ? json(makeEventDetail()) : undefined,
    );

    const playbill = document.querySelector('.playbill');
    expect(playbill).not.toBeNull();
    const bill = playbill as HTMLElement;
    expect(
      within(bill).getByRole('heading', { level: 1, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
    expect(bill).toHaveTextContent('۲ ردیف · ۳ صندلی در هر ردیف');
    expect(bill).toHaveTextContent('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰');
    expect(within(bill).getByText('تالار اجتماعات دانشگاه')).toBeInTheDocument();
    expect(within(bill).getByText('۲ ساعت و ۳۰ دقیقه')).toBeInTheDocument();
    expect(within(bill).getByText('۲۱:۳۰')).toBeInTheDocument();
    expect(bill).toHaveTextContent('۱۲۰٬۰۰۰ تومان');
    expect(bill).toHaveTextContent('۴ صندلی آزاد از ۶ صندلی');
    // R50: no Latin digits anywhere in the playbill.
    expect(bill.textContent ?? '').not.toMatch(/[0-9]/);

    expect(screen.getByText('همایش سالانه دانشکده مهندسی.')).toBeInTheDocument();
    expect(screen.getByText('با سخنرانی استادان.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'بازگشت به رویدادها' })).toHaveAttribute('href', '/');
  });

  it('renders the accessible seat map with legend and seat statuses', async () => {
    await loadEvent((url) =>
      url.pathname === `/api/events/${EVENT_ID}` ? json(makeEventDetail()) : undefined,
    );

    expect(screen.getByRole('grid', { name: 'نقشه صندلی‌ها' })).toBeInTheDocument();
    const legend = screen.getByRole('list', { name: 'راهنمای وضعیت صندلی‌ها' });
    expect(within(legend).getByText('در دسترس')).toBeInTheDocument();
    expect(within(legend).getByText('انتخاب شما')).toBeInTheDocument();
    expect(within(legend).getByText('رزرو موقت')).toBeInTheDocument();
    expect(within(legend).getByText('فروخته‌شده')).toBeInTheDocument();

    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toHaveAttribute('aria-pressed', 'false');
    expect(seatButton('ردیف ۱، صندلی ۳، رزروشده')).toHaveAttribute('aria-disabled', 'true');
    expect(seatButton('ردیف ۲، صندلی ۲، فروخته‌شده')).toHaveAttribute('aria-disabled', 'true');
  });

  it('selects and deselects seats, shows chips + total and mirrors the selection into ?seats=', async () => {
    const { router } = await loadEvent((url) =>
      url.pathname === `/api/events/${EVENT_ID}` ? json(makeEventDetail()) : undefined,
    );

    const panel = selectionPanel();
    expect(within(panel).getByText('هنوز صندلی‌ای انتخاب نشده است.')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'ابتدا صندلی انتخاب کنید' })).toBeDisabled();

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    expect(seatButton('ردیف ۱، صندلی ۱، انتخاب شما')).toHaveAttribute('aria-pressed', 'true');
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toContain('ردیف ۱، صندلی ۱');
    expect(within(panel).getByText('جمع (۱ صندلی)')).toBeInTheDocument();
    expect(within(panel).getByText('۱۲۰٬۰۰۰ تومان')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' })).toBeEnabled();
    await waitFor(() =>
      expect(new URLSearchParams(router.state.location.search).get('seats')).toBe('s-a-1'),
    );

    // Second seat → total doubles; removing a chip updates the total and the URL.
    fireEvent.click(seatButton('ردیف ۲، صندلی ۱، در دسترس'));
    expect(chips()).toHaveLength(2);
    expect(within(panel).getByText('جمع (۲ صندلی)')).toBeInTheDocument();
    expect(within(panel).getByText('۲۴۰٬۰۰۰ تومان')).toBeInTheDocument();
    await waitFor(() =>
      expect(new URLSearchParams(router.state.location.search).get('seats')).toBe('s-a-1,s-b-1'),
    );

    fireEvent.click(within(panel).getByRole('button', { name: 'حذف ردیف ۱، صندلی ۱' }));
    expect(chips()).toHaveLength(1);
    expect(chips()[0]).toContain('ردیف ۲، صندلی ۱');
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() =>
      expect(new URLSearchParams(router.state.location.search).get('seats')).toBe('s-b-1'),
    );

    // Toggling the seat button again deselects it; the URL param is removed.
    fireEvent.click(seatButton('ردیف ۲، صندلی ۱، انتخاب شما'));
    expect(chips()).toHaveLength(0);
    expect(within(panel).getByText('هنوز صندلی‌ای انتخاب نشده است.')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('restores a valid pre-seeded selection from ?seats= and drops unknown/unavailable ids', async () => {
    const { router } = await loadEvent(
      (url) => (url.pathname === `/api/events/${EVENT_ID}` ? json(makeEventDetail()) : undefined),
      null,
      `/events/${EVENT_ID}?seats=s-a-1,s-a-3,s-zzz,s-a-2`,
    );

    expect(chips()).toHaveLength(2);
    expect(chips()[0]).toContain('ردیف ۱، صندلی ۱');
    expect(chips()[1]).toContain('ردیف ۱، صندلی ۲');
    expect(seatButton('ردیف ۱، صندلی ۱، انتخاب شما')).toHaveAttribute('aria-pressed', 'true');
    expect(seatButton('ردیف ۱، صندلی ۲، انتخاب شما')).toHaveAttribute('aria-pressed', 'true');
    // The URL is cleaned up to the restored ids (replace).
    await waitFor(() =>
      expect(new URLSearchParams(router.state.location.search).get('seats')).toBe('s-a-1,s-a-2'),
    );
  });

  it('caps the selection at 6 seats (from the URL and on click) and shows the cap message', async () => {
    const seats = buildSeats(2, 4); // 8 available seats
    const event = makeEventDetail({ seats, rows: 2, seatsPerRow: 4 });
    await loadEvent(
      (url) => (url.pathname === `/api/events/${EVENT_ID}` ? json(event) : undefined),
      null,
      `/events/${EVENT_ID}?seats=s-a-1,s-a-2,s-a-3,s-a-4,s-b-1,s-b-2,s-b-3,s-b-4`,
    );

    expect(chips()).toHaveLength(6);
    expect(screen.getByRole('status')).toHaveTextContent(SEAT_CAP_MESSAGE);
    expect(SEAT_CAP_MESSAGE).toBe('حداکثر ۶ صندلی در هر رزرو');

    // Unselected seats are aria-disabled at the cap and clicking them does not add a 7th seat.
    const seventh = seatButton('ردیف ۲، صندلی ۳، در دسترس');
    expect(seventh).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(seventh);
    expect(chips()).toHaveLength(6);

    // Removing one seat lifts the cap message and re-enables the other seats.
    const panel = selectionPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'حذف ردیف ۱، صندلی ۱' }));
    expect(chips()).toHaveLength(5);
    expect(screen.queryByText(SEAT_CAP_MESSAGE)).not.toBeInTheDocument();
    expect(seatButton('ردیف ۲، صندلی ۳، در دسترس')).not.toHaveAttribute('aria-disabled', 'true');
  });
});

// ---------------------------------------------------------------------------
// hold flow
// ---------------------------------------------------------------------------

describe('EventDetailPage — hold flow (@R13, @R15)', () => {
  it('sends guests to /login?next=… preserving the selected seats (no hold request)', async () => {
    const { fetchMock, router } = await loadEvent(
      (url) => (url.pathname === `/api/events/${EVENT_ID}` ? json(makeEventDetail()) : undefined),
      null,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(seatButton('ردیف ۲، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    const next = new URLSearchParams(router.state.location.search).get('next');
    expect(next).toBe('/events/e-1?seats=s-a-1,s-b-1');
    expect(callsTo(fetchMock, 'POST', '/api/holds')).toHaveLength(0);
  });

  it('creates a hold for a signed-in student and navigates to /checkout/:holdId', async () => {
    const holdDeferred = deferred<Response>();
    const { fetchMock, router } = await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') return holdDeferred.promise;
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(seatButton('ردیف ۲، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    // While the mutation is pending the button shows «در حال نگه‌داشتن…» and is disabled.
    const busyButton = await screen.findByRole('button', { name: 'در حال نگه‌داشتن…' });
    expect(busyButton).toBeDisabled();
    expect(busyButton).toHaveAttribute('aria-busy', 'true');

    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/holds')).toHaveLength(1));
    const post = callsTo(fetchMock, 'POST', '/api/holds')[0]!;
    const body = JSON.parse(String(post.init.body)) as HoldCreateRequest;
    expect(body).toEqual({ eventId: EVENT_ID, seatIds: ['s-a-1', 's-b-1'] });

    holdDeferred.resolve(json(makeHold({ id: 'h-9' }), 201));
    await waitFor(() => expect(router.state.location.pathname).toBe('/checkout/h-9'));
  });

  it('on 409 SEAT_UNAVAILABLE names the conflicting seats, clears the whole selection and refetches the map', async () => {
    let eventCalls = 0;
    const { fetchMock } = await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) {
          eventCalls += 1;
          // On refetch B-1 has been taken by someone else.
          const seats =
            eventCalls === 1
              ? defaultSeats()
              : buildSeats(2, 3, (rowLabel, seatNumber) => {
                  if (rowLabel === 'A' && seatNumber === 3) return 'held';
                  if (rowLabel === 'B' && seatNumber === 1) return 'held';
                  if (rowLabel === 'B' && seatNumber === 2) return 'sold';
                  return 'available';
                });
          return json(makeEventDetail({ seats }));
        }
        if (url.pathname === '/api/holds') {
          return errorResponse(409, 'SEAT_UNAVAILABLE', 'صندلی انتخاب‌شده در دسترس نیست.', {
            conflicts: ['B-1'],
          });
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(seatButton('ردیف ۲، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('صندلی ردیف ۲، صندلی ۱ دیگر در دسترس نیست. صندلی دیگری انتخاب کنید.');

    // Flow 01: the selection is cleared as a whole (the still-available A-1 is not kept) and
    // the student re-picks against the refreshed map.
    await waitFor(() => expect(chips()).toHaveLength(0));
    expect(screen.getByRole('button', { name: 'ابتدا صندلی انتخاب کنید' })).toBeDisabled();

    // The map is refetched and now shows the conflict as held (not selectable).
    await waitFor(() => expect(callsTo(fetchMock, 'GET', `/api/events/${EVENT_ID}`)).toHaveLength(2));
    expect(
      await screen.findByRole('button', { name: 'ردیف ۲، صندلی ۱، رزروشده' }),
    ).toHaveAttribute('aria-disabled', 'true');
    // A-1 is available again on the fresh map.
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('on EVENT_CANCELLED shows the notice and makes the seat map read-only', async () => {
    await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') {
          return errorResponse(409, 'EVENT_CANCELLED', 'این رویداد لغو شده است.');
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    expect(await screen.findByText('این رویداد لغو شده است')).toBeInTheDocument();
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toHaveAttribute('aria-disabled', 'true');
    expect(chips()).toHaveLength(0);
    expect(
      screen.getByRole('button', { name: 'رزرو برای این رویداد ممکن نیست' }),
    ).toBeDisabled();
  });

  it('on EVENT_STARTED shows the notice and makes the seat map read-only', async () => {
    await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') {
          return errorResponse(409, 'EVENT_STARTED', 'زمان این رویداد شروع شده است.');
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    expect(await screen.findByText('زمان این رویداد فرا رسیده است')).toBeInTheDocument();
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toHaveAttribute('aria-disabled', 'true');
    expect(chips()).toHaveLength(0);
  });

  it('treats an already-started event as closed on load (notice, read-only map, no restored selection)', async () => {
    const past = makeEventDetail({
      startAt: '2025-01-02T15:30:00.000Z',
      endAt: '2025-01-02T18:00:00.000Z',
    });
    const { fetchMock } = await loadEvent(
      (url) => (url.pathname === `/api/events/${EVENT_ID}` ? json(past) : undefined),
      STUDENT,
      `/events/${EVENT_ID}?seats=s-a-1,s-b-1`,
    );

    expect(screen.getByText('زمان این رویداد فرا رسیده است')).toBeInTheDocument();
    expect(chips()).toHaveLength(0);
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('button', { name: 'رزرو برای این رویداد ممکن نیست' }),
    ).toBeDisabled();

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    expect(chips()).toHaveLength(0);
    expect(callsTo(fetchMock, 'POST', '/api/holds')).toHaveLength(0);
  });

  it('treats a cancelled event as closed on load (notice, read-only map, no restored selection)', async () => {
    const cancelled = makeEventDetail({ status: 'cancelled' as EventDetail['status'] });
    await loadEvent(
      (url) => (url.pathname === `/api/events/${EVENT_ID}` ? json(cancelled) : undefined),
      STUDENT,
      `/events/${EVENT_ID}?seats=s-a-1`,
    );

    expect(screen.getByText('این رویداد لغو شده است')).toBeInTheDocument();
    expect(chips()).toHaveLength(0);
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByRole('button', { name: 'رزرو برای این رویداد ممکن نیست' }),
    ).toBeDisabled();
  });

  it('on 429 HOLD_LIMIT shows the hold-limit message with the retry wait and keeps the selection', async () => {
    await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') {
          return errorResponse(429, 'HOLD_LIMIT', 'حداکثر تعداد رزرو هم‌زمان فعال است.', {
            retryAfterSeconds: 45,
          });
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    const base = await screen.findByText(HOLD_LIMIT_BASE_MESSAGE);
    const alert = base.closest('.alert');
    expect(alert).not.toBeNull();
    expect(alert).toHaveAttribute('role', 'status');
    expect(within(alert as HTMLElement).getByText('پس از ۴۵ ثانیه دوباره تلاش کنید.')).toBeInTheDocument();
    expect(holdLimitMessage(45)).toBe(`${HOLD_LIMIT_BASE_MESSAGE} پس از ۴۵ ثانیه دوباره تلاش کنید.`);
    expect(chips()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' })).toBeEnabled();
  });

  it('on 422 SEAT_NOT_IN_EVENT shows the server message and refreshes the map', async () => {
    const { fetchMock } = await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') {
          return errorResponse(422, 'SEAT_NOT_IN_EVENT', 'صندلی انتخاب‌شده متعلق به این رویداد نیست.');
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('صندلی انتخاب‌شده متعلق به این رویداد نیست.');
    await waitFor(() => expect(callsTo(fetchMock, 'GET', `/api/events/${EVENT_ID}`)).toHaveLength(2));
  });

  it('on 401 redirects to /login?next=… preserving the selected seats', async () => {
    const { router } = await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') {
          return errorResponse(401, 'SESSION_EXPIRED', 'نشست شما منقضی شده است؛ دوباره وارد شوید.');
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(new URLSearchParams(router.state.location.search).get('next')).toBe(
      '/events/e-1?seats=s-a-1',
    );
  });

  it('on a network failure shows the offline alert and retries the hold', async () => {
    let holdAttempt = 0;
    const { fetchMock, router } = await loadEvent(
      (url) => {
        if (url.pathname === `/api/events/${EVENT_ID}`) return json(makeEventDetail());
        if (url.pathname === '/api/holds') {
          holdAttempt += 1;
          if (holdAttempt === 1) throw new TypeError('Failed to fetch');
          return json(makeHold({ id: 'h-7' }), 201);
        }
        return undefined;
      },
      STUDENT,
    );

    fireEvent.click(seatButton('ردیف ۱، صندلی ۱، در دسترس'));
    fireEvent.click(screen.getByRole('button', { name: 'نگه‌داشتن صندلی‌ها' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(NETWORK_ERROR_MESSAGE)).toBeInTheDocument();
    expect(chips()).toHaveLength(1);

    fireEvent.click(within(alert).getByRole('button', { name: 'تلاش دوباره' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/checkout/h-7'));
    expect(callsTo(fetchMock, 'POST', '/api/holds')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// map refresh
// ---------------------------------------------------------------------------

describe('EventDetailPage — seat map refresh (@R13, @R56)', () => {
  it('«به‌روزرسانی نقشه» refetches the event and shows the updated seat statuses', async () => {
    const second = deferred<Response>();
    let eventCalls = 0;
    mockApi((url) => {
      if (url.pathname !== `/api/events/${EVENT_ID}`) return undefined;
      eventCalls += 1;
      if (eventCalls === 1) return json(makeEventDetail());
      return second.promise;
    });

    renderDetail(`/events/${EVENT_ID}`);
    await screen.findByRole('heading', { level: 1, name: 'همایش سالانه هوش مصنوعی' });

    const refresh = screen.getByRole('button', { name: 'به‌روزرسانی نقشه' });
    fireEvent.click(refresh);

    await waitFor(() => expect(eventCalls).toBe(2));
    expect(screen.getByText('در حال به‌روزرسانی نقشه…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'به‌روزرسانی نقشه' })).toBeDisabled();

    const updatedSeats = buildSeats(2, 3, (rowLabel, seatNumber) => {
      if (rowLabel === 'A' && seatNumber === 1) return 'held';
      if (rowLabel === 'A' && seatNumber === 3) return 'held';
      if (rowLabel === 'B' && seatNumber === 2) return 'sold';
      return 'available';
    });
    second.resolve(json(makeEventDetail({ seats: updatedSeats })));

    expect(
      await screen.findByRole('button', { name: 'ردیف ۱، صندلی ۱، رزروشده' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByText('در حال به‌روزرسانی نقشه…')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'به‌روزرسانی نقشه' })).toBeEnabled();
  });

  it('keeps the last known map when a refresh fails and offers retry', async () => {
    let eventCalls = 0;
    mockApi((url) => {
      if (url.pathname !== `/api/events/${EVENT_ID}`) return undefined;
      eventCalls += 1;
      // 400 is not retried by the query layer, so the failed refresh surfaces immediately.
      if (eventCalls === 2) return errorResponse(400, 'VALIDATION_FAILED', 'درخواست نامعتبر است.');
      return json(makeEventDetail());
    });

    renderDetail(`/events/${EVENT_ID}`);
    await screen.findByRole('heading', { level: 1, name: 'همایش سالانه هوش مصنوعی' });

    fireEvent.click(screen.getByRole('button', { name: 'به‌روزرسانی نقشه' }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('به‌روزرسانی نقشه ناموفق بود')).toBeInTheDocument();
    expect(
      within(alert).getByText('آخرین نقشه صندلی نمایش داده می‌شود. دوباره تلاش کنید.'),
    ).toBeInTheDocument();
    // Last known map is still on screen.
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toBeInTheDocument();

    fireEvent.click(within(alert).getByRole('button', { name: 'تلاش دوباره' }));
    await waitFor(() => expect(eventCalls).toBe(3));
    await waitFor(() =>
      expect(screen.queryByText('به‌روزرسانی نقشه ناموفق بود')).not.toBeInTheDocument(),
    );
    expect(seatButton('ردیف ۱، صندلی ۱، در دسترس')).toBeInTheDocument();
  });

  it('refetches the seat map on window focus and when the tab becomes visible again', async () => {
    const { fetchMock } = await loadEvent((url) =>
      url.pathname === `/api/events/${EVENT_ID}` ? json(makeEventDetail()) : undefined,
    );
    const getCalls = () => callsTo(fetchMock, 'GET', `/api/events/${EVENT_ID}`);
    expect(getCalls()).toHaveLength(1);

    fireEvent.focus(window);
    await waitFor(() => expect(getCalls().length).toBeGreaterThanOrEqual(2));

    const afterFocus = getCalls().length;
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(getCalls().length).toBeGreaterThan(afterFocus));
  });
});
