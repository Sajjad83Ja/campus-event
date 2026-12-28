// @vitest-environment jsdom
// @R19 @R23 @R50 @R55 @R56 — Checkout page (/checkout/:holdId): hold summary (event, venue,
// Jalali date, held seats, per-seat price), Countdown while active, «پرداخت» -> POST checkout ->
// seeded order cache -> navigate to /payment/:orderId, 409 HOLD_EXPIRED alert + back links,
// countdown expiry invalidates the event family and disables pay, 404/not-found, converted hold
// redirect, persistent h1 through loading.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient, queryKeys } from '../../../../../src/web/src/api/queries';
import type { EventDetail, Hold, Order } from '../../../../../src/web/src/api/types.gen';
import CheckoutPage, {
  CHECKOUT_EXPIRED_MESSAGE,
  CHECKOUT_EXPIRED_TITLE,
  CHECKOUT_LOADING_TEXT,
  CHECKOUT_NOT_FOUND_TITLE,
  CHECKOUT_TITLE,
} from '../../../../../src/web/src/features/holds/CheckoutPage';
import {
  callsTo,
  deferred,
  errorResponse,
  json,
  mockApi,
} from './_helpers';
import type { Handler } from './_helpers';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

function makeEvent(overrides: Partial<EventDetail> = {}): EventDetail {
  return {
    id: 'e-1',
    title: 'همایش سالانه هوش مصنوعی',
    description: 'همایش سالانه دانشکده مهندسی.',
    venue: 'تالار اجتماعات دانشگاه',
    startAt: '2027-01-02T15:30:00.000Z',
    endAt: '2027-01-02T18:00:00.000Z',
    priceToman: 120_000,
    status: 'published',
    rows: 2,
    seatsPerRow: 3,
    seats: [],
    ...overrides,
  };
}

function makeHold(overrides: Partial<Hold> = {}): Hold {
  return {
    id: 'h-1',
    eventId: 'e-1',
    status: 'active',
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    createdAt: new Date().toISOString(),
    orderId: null,
    seats: [
      { id: 's-a-1', rowLabel: 'A', seatNumber: 1, label: 'A-1', status: 'held' },
      { id: 's-a-2', rowLabel: 'A', seatNumber: 2, label: 'A-2', status: 'held' },
    ],
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o-9',
    eventId: 'e-1',
    eventTitle: 'همایش سالانه هوش مصنوعی',
    holdId: 'h-1',
    status: 'pending_payment',
    totalToman: 240_000,
    seatCount: 2,
    failureReason: null,
    refundAmount: null,
    refundedAt: null,
    createdAt: '2027-01-02T15:30:00.000Z',
    paidAt: null,
    updatedAt: '2027-01-02T15:30:00.000Z',
    ...overrides,
  };
}

function renderCheckout(path: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="events-stub" /> },
      { path: '/checkout/:holdId', element: <CheckoutPage /> },
      { path: '/payment/:orderId', element: <div data-testid="payment-stub" /> },
      { path: '/payment/:orderId/result', element: <div data-testid="result-stub" /> },
      { path: '/events/:eventId', element: <div data-testid="event-stub" /> },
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

/** Default API: hold active, event detail, checkout creates order o-9. */
function defaultHandler(hold: Hold, event: EventDetail = makeEvent()): Handler {
  return (url, init) => {
    const method = String(init.method ?? 'GET').toUpperCase();
    if (url.pathname === `/api/holds/${hold.id}` && method === 'GET') return json(hold);
    if (url.pathname === `/api/events/${hold.eventId}` && method === 'GET') return json(event);
    if (url.pathname === `/api/holds/${hold.id}/checkout` && method === 'POST') {
      return json({ order: makeOrder(), deadlineAt: hold.expiresAt }, 201);
    }
    return undefined;
  };
}

/** Fake-timer flush: advances timers and drains the microtask/notify queue inside act. */
async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function settle(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) await flush(0);
}

beforeEach(() => {
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// summary + countdown
// ---------------------------------------------------------------------------

describe('CheckoutPage — hold summary and countdown (@R19, @R50, @R55)', () => {
  it('renders the hold summary: event, venue, Jalali date, held seats, count and per-seat price, plus a Countdown', async () => {
    const hold = makeHold();
    mockApi(defaultHandler(hold));
    renderCheckout('/checkout/h-1');

    // Static h1 first, then the loaded summary.
    expect(screen.getByRole('heading', { level: 1, name: CHECKOUT_TITLE })).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { level: 1, name: CHECKOUT_TITLE }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getAllByText('همایش سالانه هوش مصنوعی').length).toBeGreaterThan(0),
    );

    expect(screen.getAllByText('تالار اجتماعات دانشگاه').length).toBeGreaterThan(0);
    expect(screen.getAllByText('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰').length).toBeGreaterThan(0);

    const seatList = screen.getByRole('list', { name: 'فهرست صندلی‌های نگه‌داشته‌شده' });
    const seatItems = within(seatList).getAllByRole('listitem');
    expect(seatItems).toHaveLength(2);
    expect(seatItems[0]).toHaveTextContent('ردیف ۱، صندلی ۱');
    expect(seatItems[1]).toHaveTextContent('ردیف ۱، صندلی ۲');
    expect(seatItems[0]).toHaveTextContent('۱۲۰٬۰۰۰ تومان');

    // Persian-digit count + per-seat price.
    expect(screen.getByText(/۲ صندلی رزرو شده/)).toBeInTheDocument();
    expect(screen.getAllByText(/هر صندلی ۱۲۰٬۰۰۰ تومان/).length).toBeGreaterThan(0);

    // Countdown is live while the hold is active.
    const timer = screen.getByRole('timer');
    expect(timer.textContent).toMatch(/^[۰-۹:]+$/);

    // Summary card heading.
    expect(screen.getByRole('heading', { level: 2, name: 'خلاصه پرداخت' })).toBeInTheDocument();

    // R50: no Latin digits in the rendered checkout text (numbers are Persian).
    const root = document.querySelector('[data-page="checkout"]') as HTMLElement;
    expect(root.textContent ?? '').not.toMatch(/[0-9]/);
  });

  it('keeps the static h1 and a loading status while the hold is loading', async () => {
    const pending = deferred<Response>();
    mockApi((url) => (url.pathname === '/api/holds/h-1' ? pending.promise : undefined));

    renderCheckout('/checkout/h-1');

    expect(screen.getByRole('heading', { level: 1, name: CHECKOUT_TITLE })).toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(within(status).getByText(CHECKOUT_LOADING_TEXT)).toBeInTheDocument();

    pending.resolve(json(makeHold()));
    expect(
      await screen.findByText(/۲ صندلی رزرو شده/),
    ).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// pay flow
// ---------------------------------------------------------------------------

describe('CheckoutPage — checkout flow (@R23)', () => {
  it('posts checkout, seeds the order cache and navigates to /payment/:orderId', async () => {
    const hold = makeHold();
    const fetchMock = mockApi(defaultHandler(hold));
    const { router, queryClient } = renderCheckout('/checkout/h-1');

    await screen.findByText(/۲ صندلی رزرو شده/);
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-9'));
    expect(screen.getByTestId('payment-stub')).toBeInTheDocument();

    const posts = callsTo(fetchMock, 'POST', '/api/holds/h-1/checkout');
    expect(posts).toHaveLength(1);

    const cached = queryClient.getQueryData<Order>(queryKeys.orders.detail('o-9'));
    expect(cached?.status).toBe('pending_payment');
    expect(cached?.totalToman).toBe(240_000);
  });

  it('on 409 HOLD_EXPIRED shows the expired alert, disables pay and offers a back-to-event link', async () => {
    const hold = makeHold();
    mockApi((url, init) => {
      const method = String(init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/holds/h-1' && method === 'GET') return json(hold);
      if (url.pathname === '/api/events/e-1' && method === 'GET') return json(makeEvent());
      if (url.pathname === '/api/holds/h-1/checkout' && method === 'POST') {
        return errorResponse(409, 'HOLD_EXPIRED', 'مهلت رزرو صندلی به پایان رسید.');
      }
      return undefined;
    });
    const { router } = renderCheckout('/checkout/h-1');

    await screen.findByText(/۲ صندلی رزرو شده/);
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(CHECKOUT_EXPIRED_TITLE);
    expect(alert).toHaveTextContent(CHECKOUT_EXPIRED_MESSAGE);

    const back = within(alert).getByRole('link', { name: 'بازگشت به رویداد' });
    expect(back).toHaveAttribute('href', '/events/e-1');

    expect(screen.getByRole('button', { name: 'زمان نگه‌داری تمام شد' })).toBeDisabled();
    expect(router.state.location.pathname).toBe('/checkout/h-1');
  });

  it('shows the expired state immediately for an already expired/released hold', async () => {
    const hold = makeHold({ status: 'expired' });
    mockApi(defaultHandler(hold));
    renderCheckout('/checkout/h-1');

    expect(await screen.findByText(CHECKOUT_EXPIRED_TITLE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'زمان نگه‌داری تمام شد' })).toBeDisabled();
    const backLinks = screen.getAllByRole('link', { name: 'بازگشت به رویداد' });
    expect(backLinks.length).toBeGreaterThan(0);
    expect(backLinks[0]).toHaveAttribute('href', '/events/e-1');
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// countdown expiry (R55)
// ---------------------------------------------------------------------------

describe('CheckoutPage — countdown expiry (@R55, @R19)', () => {
  it('on expiry invalidates the event family, shows the expired alert and disables pay', async () => {
    vi.useFakeTimers();
    const hold = makeHold({ expiresAt: new Date(Date.now() + 5_000).toISOString() });
    const fetchMock = mockApi(defaultHandler(hold));
    const { router } = renderCheckout('/checkout/h-1');

    await settle();
    expect(screen.getByText(/۲ صندلی رزرو شده/)).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('۰۰:۰۵');
    expect(callsTo(fetchMock, 'GET', '/api/events/e-1')).toHaveLength(1);

    // Pay is enabled before expiry.
    expect(screen.getByRole('button', { name: 'پرداخت' })).toBeEnabled();

    // Advance past zero: Countdown fires onExpire -> invalidates the event family + hold.
    await flush(6_000);
    await settle();

    expect(callsTo(fetchMock, 'GET', '/api/events/e-1').length).toBeGreaterThanOrEqual(2);
    expect(callsTo(fetchMock, 'GET', '/api/holds/h-1').length).toBeGreaterThanOrEqual(2);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(CHECKOUT_EXPIRED_TITLE);
    expect(alert).toHaveFocus();

    expect(screen.getByRole('button', { name: 'زمان نگه‌داری تمام شد' })).toBeDisabled();
    const backLinks = screen.getAllByRole('link', { name: 'بازگشت به رویداد' });
    expect(backLinks.length).toBeGreaterThan(0);
    expect(backLinks[0]).toHaveAttribute('href', '/events/e-1');
    expect(router.state.location.pathname).toBe('/checkout/h-1');
  });
});

// ---------------------------------------------------------------------------
// 404 / converted / invalid id
// ---------------------------------------------------------------------------

describe('CheckoutPage — not found and converted hold (@R56)', () => {
  it('shows «رزرو پیدا نشد» with a link to the events list on 404 HOLD_NOT_FOUND', async () => {
    mockApi((url) =>
      url.pathname === '/api/holds/h-missing'
        ? errorResponse(404, 'HOLD_NOT_FOUND', 'رزرو یافت نشد.')
        : undefined,
    );
    renderCheckout('/checkout/h-missing');

    expect(screen.getByRole('heading', { level: 1, name: CHECKOUT_TITLE })).toBeInTheDocument();
    expect(await screen.findByText(CHECKOUT_NOT_FOUND_TITLE)).toBeInTheDocument();

    const stateView = document.querySelector('.state-view--empty') as HTMLElement;
    expect(within(stateView).getByRole('link', { name: 'مشاهده رویدادها' })).toHaveAttribute(
      'href',
      '/',
    );
  });

  it('redirects a converted hold to the payment result page for its order', async () => {
    const hold = makeHold({ status: 'converted', orderId: 'o-9' });
    mockApi(defaultHandler(hold));
    const { router } = renderCheckout('/checkout/h-1');

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-9/result'));
    expect(screen.getByTestId('result-stub')).toBeInTheDocument();
  });
});
