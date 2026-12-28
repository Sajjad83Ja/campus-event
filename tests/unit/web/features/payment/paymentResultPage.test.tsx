// @vitest-environment jsdom
// @R27 @R28 @R29 @R30 @R40 @R50 @R56 — payment result page (/payment/:orderId/result): reads
// the order as source of truth and renders paid (tickets with LTR-isolated codes), declined,
// gateway timeout, cancelled, expired, refunded (amount + not-valid notice), still pending
// (auto refetch), not found, plus the persistent static h1.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '../../../../../src/web/src/api/queries';
import type { Order, Ticket } from '../../../../../src/web/src/api/types.gen';
import PaymentResultPage, {
  RESULT_COPY,
  RESULT_LOADING_TEXT,
  RESULT_NOT_FOUND_TITLE,
  RESULT_POLL_INTERVAL_MS,
  RESULT_TITLE,
  resultVariantFor,
} from '../../../../../src/web/src/features/payment/PaymentResultPage';
import { callsTo, deferred, errorResponse, json, mockApi } from './_helpers';

// ---------------------------------------------------------------------------
// fixtures + harness
// ---------------------------------------------------------------------------

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: 't-1',
    code: 'ABCDEFGHIJKLMNOPQRSTUVWX',
    orderId: 'o-1',
    eventId: 'e-1',
    eventTitle: 'همایش سالانه هوش مصنوعی',
    venue: 'تالار اجتماعات دانشگاه',
    startAt: '2027-01-02T15:30:00.000Z',
    rowLabel: 'C',
    seatNumber: 4,
    seatLabel: 'C-4',
    priceToman: 120_000,
    status: 'valid',
    refundAmount: null,
    createdAt: '2027-01-02T15:31:00.000Z',
    ...overrides,
  };
}

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o-1',
    eventId: 'e-1',
    eventTitle: 'همایش سالانه هوش مصنوعی',
    holdId: 'h-1',
    status: 'paid',
    totalToman: 240_000,
    seatCount: 2,
    failureReason: null,
    refundAmount: null,
    refundedAt: null,
    createdAt: '2027-01-02T15:30:00.000Z',
    paidAt: '2027-01-02T15:31:00.000Z',
    updatedAt: '2027-01-02T15:31:00.000Z',
    tickets: [
      makeTicket({ id: 't-1', code: 'ABCDEF1234567890ABCDEFGH', seatNumber: 4 }),
      makeTicket({ id: 't-2', code: 'ZYXWVU76543210ZYXWVUTSRQ', rowLabel: 'C', seatNumber: 5, seatLabel: 'C-5' }),
    ],
    ...overrides,
  };
}

function renderResult(path: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="events-stub" /> },
      { path: '/tickets', element: <div data-testid="tickets-stub" /> },
      { path: '/events/:eventId', element: <div data-testid="event-stub" /> },
      { path: '/payment/:orderId', element: <div data-testid="payment-stub" /> },
      { path: '/payment/:orderId/result', element: <PaymentResultPage /> },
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// pure mapping
// ---------------------------------------------------------------------------

describe('resultVariantFor (@R27)', () => {
  it('maps order status + failureReason to a result variant', () => {
    expect(resultVariantFor({ status: 'paid' })).toBe('success');
    expect(resultVariantFor({ status: 'failed', failureReason: 'declined' })).toBe('declined');
    expect(resultVariantFor({ status: 'failed', failureReason: 'gateway_timeout' })).toBe('timeout');
    expect(resultVariantFor({ status: 'cancelled' })).toBe('cancelled');
    expect(resultVariantFor({ status: 'expired' })).toBe('expired');
    expect(resultVariantFor({ status: 'refunded' })).toBe('refunded');
    expect(resultVariantFor({ status: 'pending_payment' })).toBe('pending');
  });
});

// ---------------------------------------------------------------------------
// paid
// ---------------------------------------------------------------------------

describe('PaymentResultPage — paid (@R27, @R50)', () => {
  it('shows the success state, amount, issued ticket codes LTR-isolated and seat labels, with links', async () => {
    mockApi((url) => (url.pathname === '/api/orders/o-1' ? json(makeOrder()) : undefined));
    renderResult('/payment/o-1/result');

    expect(screen.getByRole('heading', { level: 1, name: RESULT_TITLE })).toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.success.title }),
    ).toBeInTheDocument();

    const result = document.querySelector('.result.result--success') as HTMLElement;
    expect(result).toHaveAttribute('role', 'status');
    expect(within(result).getByText(RESULT_COPY.success.text)).toBeInTheDocument();
    expect(result).toHaveTextContent('۲۴۰٬۰۰۰ تومان');
    expect(within(result).getByText('پرداخت‌شده')).toBeInTheDocument();
    expect(within(result).getByText('همایش سالانه هوش مصنوعی')).toBeInTheDocument();

    // Ticket codes are LTR-isolated <code dir="ltr">.
    const codes = result.querySelectorAll('code.result__code');
    expect(codes).toHaveLength(2);
    expect(codes[0]).toHaveAttribute('dir', 'ltr');
    expect(codes[0]?.textContent).toBe('ABCDEF1234567890ABCDEFGH');
    expect(codes[1]?.textContent).toBe('ZYXWVU76543210ZYXWVUTSRQ');

    // Seat labels in Persian digits (row C → ۳).
    expect(within(result).getAllByText('ردیف ۳، صندلی ۴').length).toBe(1);
    expect(within(result).getAllByText('ردیف ۳، صندلی ۵').length).toBe(1);

    expect(within(result).getByRole('link', { name: 'مشاهده بلیت‌های من' })).toHaveAttribute(
      'href',
      '/tickets',
    );
    expect(within(result).getByRole('link', { name: 'همه رویدادها' })).toHaveAttribute('href', '/');
  });
});

// ---------------------------------------------------------------------------
// failed / cancelled / expired
// ---------------------------------------------------------------------------

describe('PaymentResultPage — unsuccessful states (@R27, @R28)', () => {
  it('shows the declined state with a link back to the event and the events list', async () => {
    mockApi((url) =>
      url.pathname === '/api/orders/o-1'
        ? json(makeOrder({ status: 'failed', failureReason: 'declined', tickets: [] }))
        : undefined,
    );
    renderResult('/payment/o-1/result');

    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.declined.title }),
    ).toBeInTheDocument();
    const result = document.querySelector('.result.result--declined') as HTMLElement;
    expect(result).toHaveAttribute('role', 'alert');
    expect(within(result).getByText(RESULT_COPY.declined.text)).toBeInTheDocument();
    expect(within(result).getByText('ناموفق — کارت رد شد')).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'بازگشت به رویداد' })).toHaveAttribute(
      'href',
      '/events/e-1',
    );
    expect(within(result).getByRole('link', { name: 'همه رویدادها' })).toHaveAttribute('href', '/');
    expect(result.querySelectorAll('code.result__code')).toHaveLength(0);
  });

  it('shows the gateway-timeout state', async () => {
    mockApi((url) =>
      url.pathname === '/api/orders/o-1'
        ? json(makeOrder({ status: 'failed', failureReason: 'gateway_timeout', tickets: [] }))
        : undefined,
    );
    renderResult('/payment/o-1/result');

    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.timeout.title }),
    ).toBeInTheDocument();
    const result = document.querySelector('.result.result--timeout') as HTMLElement;
    expect(result).toHaveAttribute('role', 'alert');
    expect(within(result).getByText(RESULT_COPY.timeout.text)).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'بازگشت به رویداد' })).toHaveAttribute(
      'href',
      '/events/e-1',
    );
  });

  it('shows the cancelled state', async () => {
    mockApi((url) =>
      url.pathname === '/api/orders/o-1'
        ? json(makeOrder({ status: 'cancelled', tickets: [] }))
        : undefined,
    );
    renderResult('/payment/o-1/result');

    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.cancelled.title }),
    ).toBeInTheDocument();
    const result = document.querySelector('.result.result--cancelled') as HTMLElement;
    expect(within(result).getByText(RESULT_COPY.cancelled.text)).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'بازگشت به رویداد' })).toHaveAttribute(
      'href',
      '/events/e-1',
    );
  });

  it('shows the expired state with a «انتخاب دوباره صندلی» link to the event', async () => {
    mockApi((url) =>
      url.pathname === '/api/orders/o-1'
        ? json(makeOrder({ status: 'expired', tickets: [] }))
        : undefined,
    );
    renderResult('/payment/o-1/result');

    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.expired.title }),
    ).toBeInTheDocument();
    const result = document.querySelector('.result.result--expired') as HTMLElement;
    expect(within(result).getByText(RESULT_COPY.expired.text)).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'انتخاب دوباره صندلی' })).toHaveAttribute(
      'href',
      '/events/e-1',
    );
  });
});

// ---------------------------------------------------------------------------
// refunded (R40)
// ---------------------------------------------------------------------------

describe('PaymentResultPage — refunded (@R40)', () => {
  it('shows the refunded amount in Persian digits and that the tickets are not valid', async () => {
    mockApi((url) =>
      url.pathname === '/api/orders/o-1'
        ? json(
            makeOrder({
              status: 'refunded',
              refundAmount: 180_000,
              tickets: [makeTicket({ status: 'refunded', refundAmount: 120_000 })],
            }),
          )
        : undefined,
    );
    renderResult('/payment/o-1/result');

    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.refunded.title }),
    ).toBeInTheDocument();
    const result = document.querySelector('.result.result--refunded') as HTMLElement;
    expect(result).toHaveTextContent('۱۸۰٬۰۰۰ تومان');
    expect(result).toHaveTextContent('بازپرداخت‌شده');
    expect(within(result).getByText(/دیگر برای ورود معتبر نیستند/)).toBeInTheDocument();

    // Refunded tickets are listed as invalid.
    const tickets = result.querySelectorAll('.result__ticket--invalid');
    expect(tickets).toHaveLength(1);
    expect(within(result).getByText('اعتبار ندارد')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// pending polling (R26/R27) + 404
// ---------------------------------------------------------------------------

describe('PaymentResultPage — pending, polling and not found (@R26, @R56)', () => {
  it('polls the order while pending_payment and swaps to the final state when it resolves', async () => {
    let gets = 0;
    vi.useFakeTimers();
    const fetchMock = mockApi((url) => {
      if (url.pathname !== '/api/orders/o-1') return undefined;
      gets += 1;
      if (gets <= 1) {
        return json(makeOrder({ status: 'pending_payment', tickets: [] }));
      }
      return json(makeOrder({ status: 'failed', failureReason: 'gateway_timeout', tickets: [] }));
    });
    renderResult('/payment/o-1/result');

    await vi.waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: RESULT_COPY.pending.title })).toBeInTheDocument();
    });
    expect(screen.getByText(/در حال بررسی نتیجه پرداخت/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'بازگشت به درگاه پرداخت' })).toHaveAttribute(
      'href',
      '/payment/o-1',
    );

    const before = callsTo(fetchMock, 'GET', '/api/orders/o-1').length;
    await vi.advanceTimersByTimeAsync(RESULT_POLL_INTERVAL_MS + 100);
    await vi.waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: RESULT_COPY.timeout.title }),
      ).toBeInTheDocument();
    });
    expect(callsTo(fetchMock, 'GET', '/api/orders/o-1').length).toBeGreaterThan(before);
  });

  it('shows «سفارش پیدا نشد» on 404 with a link to the events list', async () => {
    mockApi((url) =>
      url.pathname === '/api/orders/missing'
        ? errorResponse(404, 'NOT_FOUND', 'موردی یافت نشد.')
        : undefined,
    );
    renderResult('/payment/missing/result');

    expect(screen.getByRole('heading', { level: 1, name: RESULT_TITLE })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText(RESULT_NOT_FOUND_TITLE)).toBeInTheDocument(),
    );
    expect(screen.getByRole('link', { name: 'مشاهده رویدادها' })).toHaveAttribute('href', '/');
  });

  it('shows a loading status with the persistent h1 while the order is loading', async () => {
    mockApi(() => undefined);
    renderResult('/payment/o-1/result');
    expect(screen.getByRole('heading', { level: 1, name: RESULT_TITLE })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(RESULT_NOT_FOUND_TITLE)).toBeInTheDocument());
  });

  it('renders the loading skeleton (busy status, sr-only loading text, four skeletons, no result heading) until the order arrives', async () => {
    const pending = deferred<Response>();
    mockApi((url) => (url.pathname === '/api/orders/o-1' ? pending.promise : undefined));
    renderResult('/payment/o-1/result');

    expect(screen.getByRole('heading', { level: 1, name: RESULT_TITLE })).toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveClass('result-skeleton');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(within(status).getByText(RESULT_LOADING_TEXT)).toHaveClass('sr-only');
    expect(status.querySelectorAll('.skeleton')).toHaveLength(4);
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();

    pending.resolve(json(makeOrder({ status: 'paid' })));
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 2, name: RESULT_COPY.success.title }),
      ).toBeInTheDocument(),
    );
    expect(document.querySelector('.result-skeleton')).toBeNull();
  });
});
