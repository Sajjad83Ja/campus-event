// @vitest-environment jsdom
// @R23 @R24 @R25 @R26 @R50 @R55 @R56 — simulated gateway (/payment/:orderId): persistent h1,
// order-derived amount, LTR card inputs with Persian-digit normalisation to Latin, ONE
// Idempotency-Key per attempt kept stable across network-retry, fresh key after
// PAYMENT_ATTEMPT_USED, 422 fields -> ErrorSummary, timeout card polling GET /orders/:id until
// failed -> result, cancel -> payment-cancel -> result, single-flight submit, redirect for a
// non-pending order, 404 not-found.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_MESSAGES } from '@shared/error-codes';
import { createQueryClient } from '../../../../../src/web/src/api/queries';
import type {
  Order,
  PaymentAttempt,
} from '../../../../../src/web/src/api/types.gen';
import PaymentPage, {
  PAYMENT_NOT_FOUND_TITLE,
  PAYMENT_POLL_INTERVAL_MS,
  PAYMENT_POLLING_MESSAGE,
  PAYMENT_TITLE,
} from '../../../../../src/web/src/features/payment/PaymentPage';
import PaymentResultPage, {
  RESULT_COPY,
  RESULT_TITLE,
} from '../../../../../src/web/src/features/payment/PaymentResultPage';
import {
  bodyOf,
  callsTo,
  deferred,
  errorResponse,
  getField,
  headerOf,
  json,
  mockApi,
} from './_helpers';
import type { Handler } from './_helpers';

// ---------------------------------------------------------------------------
// fixtures + harness
// ---------------------------------------------------------------------------

const ORDER_TOTAL = 360_000;

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'o-1',
    eventId: 'e-1',
    eventTitle: 'همایش سالانه هوش مصنوعی',
    holdId: 'h-1',
    status: 'pending_payment',
    totalToman: ORDER_TOTAL,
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

function makeAttempt(overrides: Partial<PaymentAttempt> = {}): PaymentAttempt {
  return {
    id: 'att-1',
    orderId: 'o-1',
    outcome: 'success',
    amountToman: ORDER_TOTAL,
    last4: '4242',
    deadlineAt: new Date(Date.now() + 120_000).toISOString(),
    ...overrides,
  };
}

function renderPayment(path: string, options: { resultElement?: React.ReactNode } = {}) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="events-stub" /> },
      { path: '/payment/:orderId', element: <PaymentPage /> },
      {
        path: '/payment/:orderId/result',
        element: options.resultElement ?? <div data-testid="result-stub" />,
      },
      { path: '/events/:eventId', element: <div data-testid="event-stub" /> },
    ],
    { initialEntries: [path] },
  );
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient, unmount: view.unmount };
}

function fillCard(options: {
  cardNumber?: string;
  expiry?: string;
  cvv2?: string;
  name?: string;
} = {}) {
  fireEvent.change(getField('شماره کارت'), {
    target: { value: options.cardNumber ?? '4242 4242 4242 4242' },
  });
  fireEvent.change(getField('تاریخ انقضا (ماه/سال)'), {
    target: { value: options.expiry ?? '1239' },
  });
  fireEvent.change(getField('CVV2'), { target: { value: options.cvv2 ?? '123' } });
  fireEvent.change(getField('نام دارنده کارت'), {
    target: { value: options.name ?? 'SARA MOHAMMADI' },
  });
}

function baseHandler(order: Order, overrides: Partial<{
  attempts: (body: Record<string, unknown>) => Response | Promise<Response>;
  confirm: (callIndex: number, body: Record<string, unknown>, key: string) => Response | Promise<Response> | 'network-error';
  cancel: () => Response;
  getOrder: (callIndex: number) => Response | Promise<Response>;
}> = {}): Handler {
  let attemptCount = 0;
  let confirmCount = 0;
  let orderGets = 0;
  return (url, init) => {
    const method = String(init.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/orders/o-1' && method === 'GET') {
      orderGets += 1;
      if (overrides.getOrder) return overrides.getOrder(orderGets);
      return json(order);
    }
    if (url.pathname === '/api/orders/o-1/payment-attempts' && method === 'POST') {
      attemptCount += 1;
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      if (overrides.attempts) return overrides.attempts(body);
      return json(makeAttempt({ id: `att-${attemptCount}` }), 201);
    }
    if (url.pathname === '/api/orders/o-1/payment-confirm' && method === 'POST') {
      confirmCount += 1;
      const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
      const key = headerOf({ init }, 'Idempotency-Key') ?? '';
      if (overrides.confirm) {
        const overridden = overrides.confirm(confirmCount, body, key);
        if (overridden === 'network-error') throw new TypeError('Failed to fetch');
        return overridden;
      }
      return json({ orderId: 'o-1', status: 'paid', tickets: [] });
    }
    if (url.pathname === '/api/orders/o-1/payment-cancel' && method === 'POST') {
      if (overrides.cancel) return overrides.cancel();
      return json({ orderId: 'o-1', status: 'cancelled' });
    }
    return undefined;
  };
}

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
// rendering + amount
// ---------------------------------------------------------------------------

describe('PaymentPage — gateway layout and amount (@R24, @R50)', () => {
  it('renders the static h1, the order amount from order.totalToman in Persian digits, LTR card inputs and the test-card table', async () => {
    mockApi(baseHandler(makeOrder()));
    renderPayment('/payment/o-1');

    expect(screen.getByRole('heading', { level: 1, name: PAYMENT_TITLE })).toBeInTheDocument();
    expect(await screen.findByText('۳۶۰٬۰۰۰ تومان')).toBeInTheDocument();
    expect(screen.getByText('درگاه پرداخت شبیه‌سازی‌شده')).toBeInTheDocument();
    expect(screen.getByText(/۲ صندلی · همایش سالانه هوش مصنوعی/)).toBeInTheDocument();
    // The submit button carries the same server amount.
    expect(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' })).toBeInTheDocument();

    const cardNumber = getField('شماره کارت');
    expect(cardNumber).toHaveAttribute('dir', 'ltr');
    expect(cardNumber).toHaveAttribute('inputmode', 'numeric');
    expect(getField('تاریخ انقضا (ماه/سال)')).toHaveAttribute('dir', 'ltr');
    expect(getField('CVV2')).toHaveAttribute('dir', 'ltr');
    expect(getField('نام دارنده کارت')).toHaveAttribute('dir', 'ltr');

    // Visible test-card table (LTR codes).
    expect(screen.getByText('کارت‌های آزمایشی برای امتحان کردن نتیجه‌ها')).toBeInTheDocument();
    const successCode = screen.getByText('4242 4242 4242 4242');
    expect(successCode).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('4000 0000 0000 0002')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('4000 0000 0000 9995')).toHaveAttribute('dir', 'ltr');
  });

  it('accepts Persian digits in the card number and normalises them to Latin before sending', async () => {
    const fetchMock = mockApi(baseHandler(makeOrder()));
    renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    const cardNumber = getField('شماره کارت') as HTMLInputElement;
    fireEvent.change(cardNumber, { target: { value: '۴۲۴۲ ۴۲۴۲ ۴۲۴۲ ۴۲۴۲' } });
    // Grouped 4-4-4-4, normalised to Latin.
    expect(cardNumber.value).toBe('4242 4242 4242 4242');

    fireEvent.change(getField('تاریخ انقضا (ماه/سال)'), { target: { value: '۱۲۳۹' } });
    expect((getField('تاریخ انقضا (ماه/سال)') as HTMLInputElement).value).toBe('12/39');
    fireEvent.change(getField('CVV2'), { target: { value: '۱۲۳' } });
    expect((getField('CVV2') as HTMLInputElement).value).toBe('123');
    fireEvent.change(getField('نام دارنده کارت'), { target: { value: 'SARA MOHAMMADI' } });

    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm')).toHaveLength(1));
    const attempts = callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts');
    expect(attempts).toHaveLength(1);
    expect(bodyOf(attempts[0]!)).toEqual({
      cardNumber: '4242424242424242',
      expiry: '12/39',
      cvv2: '123',
      cardholderName: 'SARA MOHAMMADI',
    });
  });

  it('sends the confirm amount straight from the server order total (never a client-computed sum)', async () => {
    const fetchMock = mockApi(baseHandler(makeOrder({ totalToman: 360_000, seatCount: 2 })));
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    const confirms = callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm');
    expect(confirms).toHaveLength(1);
    expect(bodyOf(confirms[0]!)).toEqual({ attemptId: 'att-1', amountToman: 360_000 });
    expect(headerOf(confirms[0]!, 'Idempotency-Key')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('keeps the static h1 while loading and shows «سفارش پیدا نشد» on 404', async () => {
    const pending = deferred<Response>();
    mockApi((url) => (url.pathname === '/api/orders/o-1' ? pending.promise : undefined));
    renderPayment('/payment/o-1');
    expect(screen.getByRole('heading', { level: 1, name: PAYMENT_TITLE })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    pending.resolve(errorResponse(404, 'NOT_FOUND', 'موردی یافت نشد.'));
    expect(await screen.findByText(PAYMENT_NOT_FOUND_TITLE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'مشاهده رویدادها' })).toHaveAttribute('href', '/');
  });

  it('redirects to the result page when the order is no longer pending_payment', async () => {
    mockApi(baseHandler(makeOrder({ status: 'paid' })));
    const { router } = renderPayment('/payment/o-1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    expect(screen.getByTestId('result-stub')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// idempotency (R25)
// ---------------------------------------------------------------------------

describe('PaymentPage — idempotency (@R25)', () => {
  it('reuses the SAME attempt and Idempotency-Key when retrying after a network failure', async () => {
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        confirm: (callIndex) => {
          if (callIndex === 1) return 'network-error';
          return json({ orderId: 'o-1', status: 'paid', tickets: [] });
        },
      }),
    );
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('پاسخ درگاه دریافت نشد');
    await waitFor(() => expect(alert).toHaveFocus());

    fireEvent.click(within(alert).getByRole('button', { name: 'تلاش دوباره' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(1);
    const confirms = callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm');
    expect(confirms).toHaveLength(2);
    expect(headerOf(confirms[0]!, 'Idempotency-Key')).toBeTruthy();
    expect(headerOf(confirms[1]!, 'Idempotency-Key')).toBe(headerOf(confirms[0]!, 'Idempotency-Key'));
    expect(bodyOf(confirms[1]!)).toEqual(bodyOf(confirms[0]!));
    expect(bodyOf(confirms[1]!)).toEqual({ attemptId: 'att-1', amountToman: ORDER_TOTAL });
  });

  it('creates a fresh attempt + fresh Idempotency-Key after a deterministic PAYMENT_ATTEMPT_USED', async () => {
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        confirm: (callIndex) =>
          callIndex === 1
            ? errorResponse(409, 'PAYMENT_ATTEMPT_USED', 'این تلاش پرداخت قبلاً استفاده شده است.')
            : json({ orderId: 'o-1', status: 'paid', tickets: [] }),
      }),
    );
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('تلاش پرداخت منقضی شد');

    // A brand-new attempt is created on the next submit, with a brand-new key.
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(2);
    const confirms = callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm');
    expect(confirms).toHaveLength(2);
    expect(headerOf(confirms[1]!, 'Idempotency-Key')).not.toBe(
      headerOf(confirms[0]!, 'Idempotency-Key'),
    );
    expect(bodyOf(confirms[1]!).attemptId).toBe('att-2');
  });

  it('creates a fresh attempt + fresh Idempotency-Key after IDEMPOTENCY_KEY_REUSED (clears the stale attempt)', async () => {
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        confirm: (callIndex) =>
          callIndex === 1
            ? errorResponse(422, 'IDEMPOTENCY_KEY_REUSED', ERROR_MESSAGES.IDEMPOTENCY_KEY_REUSED)
            : json({ orderId: 'o-1', status: 'paid', tickets: [] }),
      }),
    );
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(ERROR_MESSAGES.IDEMPOTENCY_KEY_REUSED);

    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(2);
    const confirms = callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm');
    expect(confirms).toHaveLength(2);
    expect(headerOf(confirms[1]!, 'Idempotency-Key')).not.toBe(
      headerOf(confirms[0]!, 'Idempotency-Key'),
    );
    expect(bodyOf(confirms[1]!).attemptId).toBe('att-2');
  });

  it('clears the attempt, refetches the order and confirms the refreshed amount after AMOUNT_MISMATCH', async () => {
    let orderGets = 0;
    const fetchMock = mockApi(
      baseHandler(makeOrder({ totalToman: 360_000 }), {
        getOrder: () => {
          orderGets += 1;
          return json(makeOrder({ totalToman: orderGets === 1 ? 360_000 : 400_000 }));
        },
        confirm: (callIndex) =>
          callIndex === 1
            ? errorResponse(422, 'AMOUNT_MISMATCH', ERROR_MESSAGES.AMOUNT_MISMATCH)
            : json({ orderId: 'o-1', status: 'paid', tickets: [] }),
      }),
    );
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(ERROR_MESSAGES.AMOUNT_MISMATCH);

    // The order is re-read and the page shows the new server amount.
    expect(await screen.findByText('۴۰۰٬۰۰۰ تومان')).toBeInTheDocument();
    expect(callsTo(fetchMock, 'GET', '/api/orders/o-1').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۴۰۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(2);
    const confirms = callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm');
    expect(confirms).toHaveLength(2);
    expect(headerOf(confirms[1]!, 'Idempotency-Key')).not.toBe(
      headerOf(confirms[0]!, 'Idempotency-Key'),
    );
    expect(bodyOf(confirms[0]!)).toEqual({ attemptId: 'att-1', amountToman: 360_000 });
    expect(bodyOf(confirms[1]!)).toEqual({ attemptId: 'att-2', amountToman: 400_000 });
  });
});

// ---------------------------------------------------------------------------
// validation (422 / client)
// ---------------------------------------------------------------------------

describe('PaymentPage — validation (@R24, R50)', () => {
  it('maps server 422 field errors into the fields and a focused ErrorSummary', async () => {
    mockApi(
      baseHandler(makeOrder(), {
        attempts: () =>
          errorResponse(422, 'VALIDATION_FAILED', 'ورودی‌ها معتبر نیستند.', {
            fields: [
              { field: 'cardNumber', message: 'شماره کارت باید ۱۶ رقم باشد.' },
              { field: 'cardholderName', message: 'نام دارنده کارت باید بین ۲ تا ۸۰ نویسه باشد.' },
            ],
          }),
      }),
    );
    renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    const summary = await screen.findByRole('alert');
    expect(summary).toHaveAttribute('id', 'error-summary');
    expect(
      within(summary).getByRole('link', { name: 'شماره کارت باید ۱۶ رقم باشد.' }),
    ).toHaveAttribute('href', '#cardNumber');
    expect(
      within(summary).getByRole('link', { name: 'نام دارنده کارت باید بین ۲ تا ۸۰ نویسه باشد.' }),
    ).toHaveAttribute('href', '#cardholderName');
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(getField('شماره کارت')).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById('cardNumber-error')).toHaveTextContent(
      'شماره کارت باید ۱۶ رقم باشد.',
    );
    expect(getField('CVV2')).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('blocks an invalid client submit with a focused ErrorSummary and sends nothing', async () => {
    const fetchMock = mockApi(baseHandler(makeOrder()));
    renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    const summary = await screen.findByRole('alert');
    expect(summary).toHaveAttribute('id', 'error-summary');
    expect(within(summary).getAllByRole('link')).toHaveLength(4);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(0);
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// single-flight submit + cancel
// ---------------------------------------------------------------------------

describe('PaymentPage — submit lock and cancel (@R24)', () => {
  it('disables submit while a request is in flight so a double click sends one attempt only', async () => {
    const pendingAttempt = deferred<Response>();
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        attempts: () => pendingAttempt.promise,
      }),
    );
    renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    const submit = screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' });
    fireEvent.click(submit);

    await waitFor(() => expect(submit).toBeDisabled());
    expect(submit).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'انصراف و بازگشت' })).toBeDisabled();

    // Second click while disabled does nothing.
    fireEvent.click(submit);
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(1);

    pendingAttempt.resolve(json(makeAttempt({ id: 'att-1' }), 201));
    await waitFor(() => expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-confirm')).toHaveLength(1));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(1);
  });

  it('calls payment-cancel and navigates to the result page', async () => {
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        cancel: () => json({ orderId: 'o-1', status: 'cancelled' }),
      }),
    );
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fireEvent.click(screen.getByRole('button', { name: 'انصراف و بازگشت' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-cancel')).toHaveLength(1);
    expect(callsTo(fetchMock, 'POST', '/api/orders/o-1/payment-attempts')).toHaveLength(0);
  });

  it('routes to the result page on 409 HOLD_EXPIRED / ORDER_NOT_PAYABLE from confirm', async () => {
    mockApi(
      baseHandler(makeOrder(), {
        confirm: () => errorResponse(409, 'ORDER_NOT_PAYABLE', 'پرداخت این سفارش دیگر امکان‌پذیر نیست.'),
      }),
    );
    const { router } = renderPayment('/payment/o-1');
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
  });

  it('routes to the result page on 409 HOLD_EXPIRED with the expired state written before navigation (no pending flash)', async () => {
    let orderGets = 0;
    let releaseResultGet!: () => void;
    const resultGetGate = new Promise<void>((resolve) => {
      releaseResultGet = resolve;
    });
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        getOrder: async () => {
          orderGets += 1;
          if (orderGets === 1) return json(makeOrder());
          // Hold every post-navigation re-read open so the first painted result state is observable.
          await resultGetGate;
          return json(makeOrder({ status: 'expired' }));
        },
        confirm: () => errorResponse(409, 'HOLD_EXPIRED', ERROR_MESSAGES.HOLD_EXPIRED),
      }),
    );
    const { router } = renderPayment('/payment/o-1', { resultElement: <PaymentResultPage /> });
    await screen.findByText('۳۶۰٬۰۰۰ تومان');

    fillCard();
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/payment/o-1/result'));
    // The expired variant renders from the patched cache while the fresh order read is in flight.
    expect(
      await screen.findByRole('heading', { level: 2, name: RESULT_COPY.expired.title }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 2, name: RESULT_COPY.pending.title }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('.result-skeleton')).toBeNull();
    expect(callsTo(fetchMock, 'GET', '/api/orders/o-1').length).toBeGreaterThanOrEqual(2);

    releaseResultGet();
    await waitFor(() =>
      expect(
        screen.getByRole('heading', { level: 2, name: RESULT_COPY.expired.title }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByRole('heading', { level: 1, name: RESULT_TITLE })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// timeout-card polling (R26)
// ---------------------------------------------------------------------------

describe('PaymentPage — timeout card polling (@R26)', () => {
  it('polls GET /orders/:id after a pending_payment confirm until failed, then navigates to the result', async () => {
    vi.useFakeTimers();
    let orderGets = 0;
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        getOrder: () => {
          orderGets += 1;
          if (orderGets === 1) return json(makeOrder());
          return json(makeOrder({ status: 'failed', failureReason: 'gateway_timeout' }));
        },
        confirm: () => json({ orderId: 'o-1', status: 'pending_payment' }),
      }),
    );
    const { router } = renderPayment('/payment/o-1');

    await settle();
    expect(screen.getByText('۳۶۰٬۰۰۰ تومان')).toBeInTheDocument();

    fillCard({ cardNumber: '4000 0000 0000 9995' });
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));
    await settle(6);

    // Visible polling status with live region.
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(PAYMENT_POLLING_MESSAGE);
    expect(router.state.location.pathname).toBe('/payment/o-1');

    const orderGetsBeforePoll = callsTo(fetchMock, 'GET', '/api/orders/o-1').length;

    // Advance to the first poll tick: getOrder returns failed -> navigate to result.
    await flush(PAYMENT_POLL_INTERVAL_MS + 50);
    await settle(6);

    expect(callsTo(fetchMock, 'GET', '/api/orders/o-1').length).toBeGreaterThan(orderGetsBeforePoll);
    expect(router.state.location.pathname).toBe('/payment/o-1/result');
  });

  it('stops polling on unmount', async () => {
    vi.useFakeTimers();
    let orderGets = 0;
    const fetchMock = mockApi(
      baseHandler(makeOrder(), {
        getOrder: () => {
          orderGets += 1;
          // Stay pending forever (so polling would continue without the unmount guard).
          return json(makeOrder());
        },
        confirm: () => json({ orderId: 'o-1', status: 'pending_payment' }),
      }),
    );
    const { unmount } = renderPayment('/payment/o-1');

    await settle();
    fillCard({ cardNumber: '4000 0000 0000 9995' });
    fireEvent.click(screen.getByRole('button', { name: 'پرداخت ۳۶۰٬۰۰۰ تومان' }));
    await settle(6);
    expect(screen.getByRole('status')).toHaveTextContent(PAYMENT_POLLING_MESSAGE);

    unmount();
    const getsAtUnmount = callsTo(fetchMock, 'GET', '/api/orders/o-1').length;
    await flush(PAYMENT_POLL_INTERVAL_MS * 4);
    await settle(4);
    expect(callsTo(fetchMock, 'GET', '/api/orders/o-1').length).toBe(getsAtUnmount);
    expect(orderGets).toBeGreaterThanOrEqual(1);
  });
});
