// @vitest-environment jsdom
// @R31 @R32 @R40 @R50 @R51 @R56 — My tickets (/tickets): ticket stubs with Jalali date, seat
// label in Persian digits, LTR-isolated code, price/«رایگان», refunded stub with badge +
// refund amount + not-valid note, empty state, error + retry, ?page= pagination and the
// persistent static h1.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient } from '../../../../../src/web/src/api/queries';
import type { Paginated, Ticket } from '../../../../../src/web/src/api/types.gen';
import TicketsPage, {
  TICKETS_EMPTY_TITLE,
  TICKETS_ERROR_TITLE,
  TICKETS_LOADING_TEXT,
  TICKETS_REFUNDED_BADGE,
  TICKETS_REFUNDED_NOTE,
  TICKETS_TITLE,
  TICKETS_VALID_BADGE,
  readTicketsPage,
} from '../../../../../src/web/src/features/tickets/TicketsPage';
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
    // 19:00 Asia/Tehran, Saturday 12 Dey 1405.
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

function pageOf(items: Ticket[], metaOverrides: Partial<Paginated<Ticket>['meta']> = {}): Paginated<Ticket> {
  return {
    items,
    meta: {
      page: 1,
      pageSize: 20,
      total: items.length,
      totalPages: 1,
      ...metaOverrides,
    },
  };
}

function renderTickets(path: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="events-stub" /> },
      { path: '/tickets', element: <TicketsPage /> },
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
// page param helper
// ---------------------------------------------------------------------------

describe('readTicketsPage (@R14)', () => {
  it('parses a positive integer page and falls back to 1 otherwise', () => {
    expect(readTicketsPage(new URLSearchParams(''))).toBe(1);
    expect(readTicketsPage(new URLSearchParams('page=3'))).toBe(3);
    expect(readTicketsPage(new URLSearchParams('page=0'))).toBe(1);
    expect(readTicketsPage(new URLSearchParams('page=-2'))).toBe(1);
    expect(readTicketsPage(new URLSearchParams('page=abc'))).toBe(1);
    expect(readTicketsPage(new URLSearchParams('page=2.5'))).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// stubs
// ---------------------------------------------------------------------------

describe('TicketsPage — ticket stubs (@R31, @R50, @R51)', () => {
  it('renders a valid stub with Jalali date, venue, seat label in Persian digits, LTR code and price', async () => {
    mockApi((url) => (url.pathname === '/api/tickets' ? json(pageOf([makeTicket()])) : undefined));
    renderTickets('/tickets');

    expect(screen.getByRole('heading', { level: 1, name: TICKETS_TITLE })).toBeInTheDocument();
    const title = await screen.findByRole('heading', { level: 2, name: 'همایش سالانه هوش مصنوعی' });
    expect(title).toBeInTheDocument();

    const list = screen.getByRole('list', { name: 'فهرست بلیت‌ها' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);

    const card = screen.getByRole('article', { name: 'همایش سالانه هوش مصنوعی' });
    expect(within(list).getByRole('listitem')).toContainElement(card);
    expect(within(card).getByText(TICKETS_VALID_BADGE)).toBeInTheDocument();
    expect(within(card).getByText('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰')).toBeInTheDocument();
    expect(within(card).getByText('تالار اجتماعات دانشگاه')).toBeInTheDocument();
    expect(within(card).getByText('ردیف ۳، صندلی ۴')).toBeInTheDocument();
    expect(card).toHaveTextContent('۱۲۰٬۰۰۰ تومان');

    const code = card.querySelector('code.ticket__code') as HTMLElement;
    expect(code).toHaveAttribute('dir', 'ltr');
    expect(code.textContent).toBe('ABCDEFGHIJKLMNOPQRSTUVWX');
    expect(within(card).getByText('کد بلیت')).toBeInTheDocument();

    // R50: no Latin digits in the visible stub text.
    expect(card.textContent ?? '').not.toMatch(/[0-9]/);
    // R51: Jalali date — no Gregorian year leaked.
    expect(card.textContent ?? '').not.toContain('2027');

    expect(screen.getByRole('link', { name: 'دیدن رویدادهای پیشِ رو' })).toHaveAttribute('href', '/');
  });

  it('shows «رایگان» for a free-event ticket', async () => {
    mockApi((url) =>
      url.pathname === '/api/tickets'
        ? json(pageOf([makeTicket({ priceToman: 0, code: 'FREEFREEFREEFREEFREEFREE' })]))
        : undefined,
    );
    renderTickets('/tickets');

    const card = await screen.findByRole('article', { name: 'همایش سالانه هوش مصنوعی' });
    expect(within(card).getByText('رایگان')).toBeInTheDocument();
  });

  it('falls back to formatSeatLabelFromCode when rowLabel/seatNumber are unavailable', async () => {
    mockApi((url) =>
      url.pathname === '/api/tickets'
        ? json(
            pageOf([
              makeTicket({
                rowLabel: '',
                seatNumber: Number.NaN,
                seatLabel: 'B-12',
              }),
            ]),
          )
        : undefined,
    );
    renderTickets('/tickets');

    const card = await screen.findByRole('article', { name: 'همایش سالانه هوش مصنوعی' });
    expect(within(card).getByText('ردیف ۲، صندلی ۱۲')).toBeInTheDocument();
  });

  it('renders a refunded stub with the refunded badge, refund amount and not-valid note', async () => {
    mockApi((url) =>
      url.pathname === '/api/tickets'
        ? json(
            pageOf([
              makeTicket({
                id: 't-refunded',
                code: 'REFUNDEDREFUNDEDREFUNDED',
                eventTitle: 'کارگاه طراحی رابط کاربری',
                status: 'refunded',
                refundAmount: 80_000,
                priceToman: 80_000,
              }),
            ]),
          )
        : undefined,
    );
    renderTickets('/tickets');

    const card = await screen.findByRole('article', { name: 'کارگاه طراحی رابط کاربری' });
    expect(card).toHaveClass('ticket--refunded');
    expect(within(card).getByText(TICKETS_REFUNDED_BADGE)).toBeInTheDocument();
    expect(within(card).getByText(TICKETS_REFUNDED_NOTE)).toBeInTheDocument();
    expect(within(card).getByText('مبلغ بازپرداخت:')).toBeInTheDocument();
    expect(card).toHaveTextContent('۸۰٬۰۰۰ تومان');
    expect(within(card).getByText('بازپرداخت شبیه‌سازی‌شده')).toBeInTheDocument();
    // Code still shown LTR-isolated.
    expect(card.querySelector('code.ticket__code')).toHaveAttribute('dir', 'ltr');
  });
});

// ---------------------------------------------------------------------------
// loading / empty / error
// ---------------------------------------------------------------------------

describe('TicketsPage — loading, empty and error states (@R56)', () => {
  it('shows a loading status with the persistent h1 while pending, then the list', async () => {
    const pending = deferred<Response>();
    mockApi((url) => (url.pathname === '/api/tickets' ? pending.promise : undefined));
    renderTickets('/tickets');

    expect(screen.getByRole('heading', { level: 1, name: TICKETS_TITLE })).toBeInTheDocument();
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-busy', 'true');
    expect(within(status).getByText(TICKETS_LOADING_TEXT)).toBeInTheDocument();

    pending.resolve(json(pageOf([makeTicket()])));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
  });

  it('shows the empty state with a link to the events list', async () => {
    mockApi((url) => (url.pathname === '/api/tickets' ? json(pageOf([])) : undefined));
    renderTickets('/tickets');

    expect(await screen.findByText(TICKETS_EMPTY_TITLE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'مشاهده رویدادها' })).toHaveAttribute('href', '/');
    // The header CTA is only shown when there are tickets.
    expect(screen.queryByRole('link', { name: 'دیدن رویدادهای پیشِ رو' })).not.toBeInTheDocument();
  });

  it('shows the error state and recovers after «تلاش دوباره»', async () => {
    let attempt = 0;
    mockApi((url) => {
      if (url.pathname !== '/api/tickets') return undefined;
      attempt += 1;
      if (attempt === 1) return errorResponse(400, 'VALIDATION_FAILED', 'درخواست نامعتبر است.');
      return json(pageOf([makeTicket()]));
    });
    renderTickets('/tickets');

    expect(await screen.findByText(TICKETS_ERROR_TITLE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'همایش سالانه هوش مصنوعی' }),
    ).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
// pagination
// ---------------------------------------------------------------------------

describe('TicketsPage — pagination (@R14, @R50)', () => {
  it('requests ?page= and shows prev/next controls with Persian page numbers', async () => {
    const fetchMock = mockApi((url) => {
      if (url.pathname !== '/api/tickets') return undefined;
      const page = Number(url.searchParams.get('page') ?? '1');
      if (page === 2) {
        return json(
          pageOf([makeTicket({ id: 't-2', code: 'PAGE2PAGE2PAGE2PAGE2PAGE2', eventTitle: 'رویداد صفحه دوم' })], {
            page: 2,
            total: 25,
            totalPages: 2,
          }),
        );
      }
      return json(pageOf([makeTicket()], { page: 1, total: 25, totalPages: 2 }));
    });
    const { router } = renderTickets('/tickets');

    await screen.findByRole('heading', { level: 2, name: 'همایش سالانه هوش مصنوعی' });
    const nav = screen.getByRole('navigation', { name: 'صفحه‌بندی بلیت‌ها' });
    expect(within(nav).getByRole('button', { name: 'صفحه قبل' })).toBeDisabled();
    const status = within(nav).getByText(/صفحه ۱ از ۲/);
    expect(status).toHaveTextContent('صفحه ۱ از ۲');
    expect(status).toHaveTextContent('۲۵ بلیت');

    fireEvent.click(within(nav).getByRole('button', { name: 'صفحه بعد' }));

    await screen.findByRole('heading', { level: 2, name: 'رویداد صفحه دوم' });
    expect(router.state.location.search).toBe('?page=2');
    const nav2 = screen.getByRole('navigation', { name: 'صفحه‌بندی بلیت‌ها' });
    expect(within(nav2).getByRole('button', { name: 'صفحه بعد' })).toBeDisabled();
    expect(within(nav2).getByText(/صفحه ۲ از ۲/)).toBeInTheDocument();

    // The second request asked the server for page=2.
    const gets = callsTo(fetchMock, 'GET', '/api/tickets').map((call) => call.url.searchParams.get('page'));
    expect(gets).toContain('2');
  });

  it('does not render pagination when there is only one page', async () => {
    mockApi((url) => (url.pathname === '/api/tickets' ? json(pageOf([makeTicket()])) : undefined));
    renderTickets('/tickets');

    await screen.findByRole('heading', { level: 2, name: 'همایش سالانه هوش مصنوعی' });
    expect(screen.queryByRole('navigation', { name: 'صفحه‌بندی بلیت‌ها' })).not.toBeInTheDocument();
  });

  it('clamps an out-of-range ?page= to the last real page', async () => {
    mockApi((url) => {
      if (url.pathname !== '/api/tickets') return undefined;
      return json(
        pageOf([makeTicket({ eventTitle: 'رویداد صفحه اول' })], { page: 1, total: 3, totalPages: 1 }),
      );
    });
    const { router } = renderTickets('/tickets?page=9');

    await screen.findByRole('heading', { level: 2, name: 'رویداد صفحه اول' });
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });
});
