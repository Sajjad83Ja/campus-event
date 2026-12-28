// Shared test helpers for the B9 admin page suites (not a test file itself).
import { render, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryRouter } from 'react-router';
import type { RouteObject } from 'react-router';
import { vi } from 'vitest';

import { createQueryClient } from '../../../../../src/web/src/api/queries';
import type {
  AdminEventRow,
  AdminEventsListResponse,
  AdminReservationsResponse,
  OrderStatus,
  PaginatedMeta,
  ReservationRow,
} from '../../../../../src/web/src/api/types.gen';

export interface TestUser {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'admin';
  createdAt: string;
}

export const ADMIN_USER: TestUser = {
  id: 'u-admin',
  name: 'مدیر رویدادها',
  email: 'admin@uni.ac.ir',
  role: 'admin',
  createdAt: '2026-01-01T00:00:00.000Z',
};

export const EVENT_ID_A = '11111111-1111-4111-8111-111111111111';
export const EVENT_ID_B = '22222222-2222-4222-8222-222222222222';
export const EVENT_ID_C = '33333333-3333-4333-8333-333333333333';

/**
 * Reference "now" pinned in every admin page suite (vi.useFakeTimers({ toFake: ['Date'] }) +
 * vi.setSystemTime in beforeEach, vi.useRealTimers in afterEach). FUTURE_START_ISO is a fixed
 * calendar instant (12 Dey 1405) that the edit/new pages compare with Date.now(); pinning the
 * clock keeps those tests from expiring once the real date passes 2027-01-02.
 */
export const PINNED_NOW_ISO = '2026-12-28T12:00:00.000Z';
/** Saturday 12 Dey 1405, 19:00 Asia/Tehran — future relative to PINNED_NOW_ISO. */
export const FUTURE_START_ISO = '2027-01-02T15:30:00.000Z';
/** Saturday 12 Dey 1405, 21:30 Asia/Tehran. */
export const FUTURE_END_ISO = '2027-01-02T18:00:00.000Z';
/** A start instant safely in the past (5 Dey 1405, 19:00 Tehran). */
export const PAST_START_ISO = '2026-12-26T15:30:00.000Z';
export const PAST_END_ISO = '2026-12-26T18:00:00.000Z';

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  extra?: { fields?: { field: string; message: string }[]; details?: Record<string, unknown> },
): Response {
  return json(
    {
      error: {
        code,
        message,
        ...(extra?.fields ? { fields: extra.fields } : {}),
        ...(extra?.details ? { details: extra.details } : {}),
      },
    },
    status,
  );
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export type Handler = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

export function mockApi(handler: Handler, user: TestUser | null = ADMIN_USER) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const raw =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw, 'http://localhost');
      if (url.pathname === '/api/auth/me') {
        return user
          ? json({ user }, 200)
          : errorResponse(401, 'UNAUTHENTICATED', 'برای ادامه باید وارد شوید.');
      }
      const result = await handler(url, init ?? {});
      if (result) return result;
      return errorResponse(404, 'NOT_FOUND', 'موردی یافت نشد.');
    },
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export function callsTo(
  fetchMock: ReturnType<typeof mockApi>,
  method: string,
  pathname: string,
): Array<{ url: URL; init: RequestInit }> {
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

export function bodyOf(call: { init: RequestInit }): Record<string, unknown> {
  return JSON.parse(String(call.init.body ?? '{}')) as Record<string, unknown>;
}

export function firstOf<T>(items: readonly T[], what = 'item'): T {
  const value = items[0];
  if (value === undefined) throw new Error(`expected at least one ${what}`);
  return value;
}

export function lastOf<T>(items: readonly T[], what = 'item'): T {
  const value = items[items.length - 1];
  if (value === undefined) throw new Error(`expected at least one ${what}`);
  return value;
}

/** Finds a form control by its label text, ignoring the aria-hidden required asterisk. */
export function getField(label: string): HTMLElement {
  return screen.getByLabelText((content) => content.replace('*', '').trim() === label);
}

export function renderRoutes(routes: RouteObject[], initialEntries: string[]) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(routes, { initialEntries });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...utils, router, queryClient };
}

export function pageOf<T>(
  items: T[],
  metaOverrides: Partial<PaginatedMeta> = {},
): { items: T[]; meta: PaginatedMeta } {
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

export function makeAdminEvent(overrides: Partial<AdminEventRow> = {}): AdminEventRow {
  return {
    id: EVENT_ID_A,
    title: 'همایش سالانه هوش مصنوعی',
    description: 'برنامه کامل همایش سالانه هوش مصنوعی دانشگاه.',
    venue: 'تالار اجتماعات دانشگاه',
    startAt: FUTURE_START_ISO,
    endAt: FUTURE_END_ISO,
    priceToman: 120_000,
    status: 'published',
    rows: 12,
    seatsPerRow: 10,
    totalSeats: 120,
    heldSeats: 4,
    soldSeats: 48,
    availableSeats: 68,
    simulatedRevenueToman: 5_760_000,
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    ...overrides,
  };
}

export function eventsResponse(
  items: AdminEventRow[],
  meta: Partial<PaginatedMeta> = {},
): AdminEventsListResponse {
  return pageOf(items, meta);
}

export function makeReservation(overrides: Partial<ReservationRow> = {}): ReservationRow {
  return {
    orderId: 'o-1',
    eventId: EVENT_ID_A,
    eventTitle: 'همایش سالانه هوش مصنوعی',
    studentName: 'سارا محمدی',
    studentEmail: 'sara@uni.ac.ir',
    seatLabels: ['A-1', 'A-2'],
    totalToman: 240_000,
    status: 'paid',
    refundAmount: null,
    createdAt: '2026-12-20T09:15:00.000Z',
    paidAt: '2026-12-20T09:17:00.000Z',
    ...overrides,
  };
}

export function reservationsResponse(
  items: ReservationRow[],
  meta: Partial<PaginatedMeta> = {},
): AdminReservationsResponse {
  return pageOf(items, meta);
}

export const ALL_ORDER_STATUS_VALUES: OrderStatus[] = [
  'pending_payment',
  'paid',
  'failed',
  'cancelled',
  'expired',
  'refunded',
];
