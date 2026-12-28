// TanStack Query bindings for every Campus Event API operation (23 operations, api/openapi.yaml).
//
// Design:
//   - Fetchers call apiFetch with `suppressAuthHandler: true` and `retries: 0`, so retries and
//     401/403 routing happen exactly once, inside TanStack Query (QueryCache/MutationCache onError).
//   - Queries retry only 5xx/network failures (max 2). Mutations never retry.
//   - 401 (except INVALID_CREDENTIALS) -> onUnauthorized; 403 (except CSRF_FAILED) -> onForbidden.
//     Mark a query/mutation with `meta: { skipAuthRedirect: true }` to opt out (e.g. useMe).
import {
  MutationCache,
  QueryCache,
  QueryClient,
  useQuery,
} from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';

import { ApiError, apiFetch, buildPath, isApiError } from './client';
import type { ApiFetchOptions, QueryParams } from './client';
import type {
  AdminEventRow,
  AdminEventsListParams,
  AdminEventsListResponse,
  AdminReservationsParams,
  AdminReservationsResponse,
  AuthResponse,
  CheckoutResponse,
  EventCreateRequest,
  EventDetail,
  EventUpdateRequest,
  EventsListParams,
  EventsListResponse,
  HealthResponse,
  Hold,
  HoldCreateRequest,
  LoginRequest,
  LogoutResponse,
  Order,
  OrdersListResponse,
  Paginated,
  PaginationParams,
  PaymentAttempt,
  PaymentAttemptCreateRequest,
  PaymentConfirmRequest,
  PaymentConfirmResponse,
  RegisterRequest,
  Ticket,
  TicketsListResponse,
  User,
} from './types.gen';

declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError;
    queryMeta: { skipAuthRedirect?: boolean };
    mutationMeta: { skipAuthRedirect?: boolean };
  }
}

// ---------------------------------------------------------------------------
// query client
// ---------------------------------------------------------------------------

export interface QueryClientOptions {
  /** Called on 401 (session missing/expired). Router redirects to /login?next=<path+search>. */
  onUnauthorized?: (error: ApiError) => void;
  /** Called on 403. Router redirects to /403. */
  onForbidden?: (error: ApiError) => void;
}

export const QUERY_STALE_TIME_MS = 30_000;
export const QUERY_MAX_RETRIES = 2;

function routeAuthError(
  error: unknown,
  options: QueryClientOptions,
  meta: { skipAuthRedirect?: boolean } | undefined,
): void {
  if (meta?.skipAuthRedirect || !isApiError(error)) return;
  try {
    if (error.status === 401 && error.code !== 'INVALID_CREDENTIALS') {
      options.onUnauthorized?.(error);
    } else if (error.status === 403 && error.code !== 'CSRF_FAILED') {
      options.onForbidden?.(error);
    }
  } catch {
    // Navigation failures must never mask the original API error.
  }
}

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (!isApiError(error)) return false;
  // status 0 = network failure, >= 500 = server failure. Never retry 4xx.
  const transient = error.status === 0 || error.status >= 500;
  return transient && failureCount < QUERY_MAX_RETRIES;
}

export function createQueryClient(options: QueryClientOptions = {}): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => routeAuthError(error, options, query.meta),
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _onMutateResult, mutation) =>
        routeAuthError(error, options, mutation.meta),
    }),
    defaultOptions: {
      queries: {
        staleTime: QUERY_STALE_TIME_MS,
        retry: shouldRetryQuery,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

// ---------------------------------------------------------------------------
// query keys (prefix keys let features invalidate whole families)
// ---------------------------------------------------------------------------

export const queryKeys = {
  auth: {
    all: () => ['auth'] as const,
    me: () => ['auth', 'me'] as const,
  },
  events: {
    all: () => ['events'] as const,
    list: (params?: EventsListParams) => ['events', 'list', params ?? {}] as const,
    detail: (id: string) => ['events', 'detail', id] as const,
  },
  holds: {
    all: () => ['holds'] as const,
    detail: (id: string) => ['holds', 'detail', id] as const,
  },
  orders: {
    all: () => ['orders'] as const,
    list: (params?: PaginationParams) => ['orders', 'list', params ?? {}] as const,
    detail: (id: string) => ['orders', 'detail', id] as const,
  },
  payments: {
    all: () => ['payments'] as const,
    byOrder: (orderId: string) => ['payments', orderId] as const,
  },
  tickets: {
    all: () => ['tickets'] as const,
    list: (params?: PaginationParams) => ['tickets', 'list', params ?? {}] as const,
    detail: (id: string) => ['tickets', 'detail', id] as const,
  },
  admin: {
    all: () => ['admin'] as const,
    events: (params?: AdminEventsListParams) => ['admin', 'events', params ?? {}] as const,
    event: (id: string) => ['admin', 'events', 'detail', id] as const,
    reservations: (params?: AdminReservationsParams) =>
      ['admin', 'reservations', params ?? {}] as const,
  },
} as const;

// ---------------------------------------------------------------------------
// internal helpers
// ---------------------------------------------------------------------------

/** Query-layer fetchers never retry or notify the global auth handlers on their own. */
const QUERY_OPTS = { suppressAuthHandler: true, retries: 0 } as const;

function toQuery(params: object | undefined): QueryParams | undefined {
  return params as QueryParams | undefined;
}

function readOptions(signal?: AbortSignal): Pick<ApiFetchOptions, 'signal' | 'suppressAuthHandler' | 'retries'> {
  return { ...QUERY_OPTS, signal };
}

// ---------------------------------------------------------------------------
// system
// ---------------------------------------------------------------------------

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiFetch<HealthResponse>('/api/health', readOptions(signal));
}

// ---------------------------------------------------------------------------
// auth
// ---------------------------------------------------------------------------

export function register(body: RegisterRequest): Promise<AuthResponse> {
  return apiFetch<AuthResponse>('/api/auth/register', { ...QUERY_OPTS, method: 'POST', body });
}

export function login(body: LoginRequest): Promise<AuthResponse> {
  return apiFetch<AuthResponse>('/api/auth/login', { ...QUERY_OPTS, method: 'POST', body });
}

export function logout(): Promise<LogoutResponse> {
  return apiFetch<LogoutResponse>('/api/auth/logout', { ...QUERY_OPTS, method: 'POST' });
}

export function fetchMe(signal?: AbortSignal): Promise<User> {
  return apiFetch<AuthResponse>('/api/auth/me', readOptions(signal)).then((response) => response.user);
}

/**
 * Current session user. 401 is expected for guests, so this query opts out of the global
 * auth redirect and keeps the error for guards (RequireAuth) to act on.
 *
 * `retryOnMount` predicate: a cached guest 401 is not re-probed on every mount (Header + page
 * content + guards) because an errored query is stale, which fired duplicate `/api/auth/me`
 * requests; non-401 errors (network/5xx) still retry on mount. The cache is refreshed explicitly
 * by login/register (`setQueryData`), cleared by logout and `handleUnauthorized`
 * (`removeQueries`), and guards retry via `refetch()`. Limitation: a cached guest 401 is not
 * re-probed when another tab signs in — `RequireAuth` sends the user to `/login`, where
 * LoginPage shows the form.
 */
export function useMe(): UseQueryResult<User, ApiError> {
  return useQuery<User, ApiError>({
    queryKey: queryKeys.auth.me(),
    queryFn: ({ signal }) => fetchMe(signal),
    meta: { skipAuthRedirect: true },
    staleTime: 60_000,
    retry: false,
    retryOnMount: (query) => query.state.error?.status !== 401,
  });
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------

export function fetchEvents(
  params?: EventsListParams,
  signal?: AbortSignal,
): Promise<EventsListResponse> {
  return apiFetch<EventsListResponse>('/api/events', { ...readOptions(signal), query: toQuery(params) });
}

export function fetchEvent(id: string, signal?: AbortSignal): Promise<EventDetail> {
  return apiFetch<EventDetail>(buildPath('/api/events/{id}', { id }), readOptions(signal));
}

// ---------------------------------------------------------------------------
// holds
// ---------------------------------------------------------------------------

export function createHold(body: HoldCreateRequest): Promise<Hold> {
  return apiFetch<Hold>('/api/holds', { ...QUERY_OPTS, method: 'POST', body });
}

export function getHold(id: string, signal?: AbortSignal): Promise<Hold> {
  return apiFetch<Hold>(buildPath('/api/holds/{id}', { id }), readOptions(signal));
}

export function releaseHold(id: string): Promise<Hold> {
  return apiFetch<Hold>(buildPath('/api/holds/{id}', { id }), { ...QUERY_OPTS, method: 'DELETE' });
}

export function checkoutHold(id: string): Promise<CheckoutResponse> {
  return apiFetch<CheckoutResponse>(buildPath('/api/holds/{id}/checkout', { id }), {
    ...QUERY_OPTS,
    method: 'POST',
  });
}

// ---------------------------------------------------------------------------
// orders
// ---------------------------------------------------------------------------

export function listOrders(
  params?: PaginationParams,
  signal?: AbortSignal,
): Promise<OrdersListResponse> {
  return apiFetch<OrdersListResponse>('/api/orders', { ...readOptions(signal), query: toQuery(params) });
}

export function getOrder(id: string, signal?: AbortSignal): Promise<Order> {
  return apiFetch<Order>(buildPath('/api/orders/{id}', { id }), readOptions(signal));
}

// ---------------------------------------------------------------------------
// payments (simulated gateway)
// ---------------------------------------------------------------------------

export function createPaymentAttempt(
  orderId: string,
  body: PaymentAttemptCreateRequest,
): Promise<PaymentAttempt> {
  return apiFetch<PaymentAttempt>(buildPath('/api/orders/{id}/payment-attempts', { id: orderId }), {
    ...QUERY_OPTS,
    method: 'POST',
    body,
  });
}

export function confirmPayment(
  orderId: string,
  body: PaymentConfirmRequest,
  idempotencyKey: string,
): Promise<PaymentConfirmResponse> {
  return apiFetch<PaymentConfirmResponse>(buildPath('/api/orders/{id}/payment-confirm', { id: orderId }), {
    ...QUERY_OPTS,
    method: 'POST',
    body,
    headers: { 'Idempotency-Key': idempotencyKey },
  });
}

export function cancelPayment(orderId: string): Promise<PaymentConfirmResponse> {
  return apiFetch<PaymentConfirmResponse>(buildPath('/api/orders/{id}/payment-cancel', { id: orderId }), {
    ...QUERY_OPTS,
    method: 'POST',
  });
}

// ---------------------------------------------------------------------------
// tickets
// ---------------------------------------------------------------------------

export function listTickets(
  params?: PaginationParams,
  signal?: AbortSignal,
): Promise<TicketsListResponse> {
  return apiFetch<TicketsListResponse>('/api/tickets', { ...readOptions(signal), query: toQuery(params) });
}

export function getTicket(id: string, signal?: AbortSignal): Promise<Ticket> {
  return apiFetch<Ticket>(buildPath('/api/tickets/{id}', { id }), readOptions(signal));
}

// ---------------------------------------------------------------------------
// admin
// ---------------------------------------------------------------------------

export function adminListEvents(
  params?: AdminEventsListParams,
  signal?: AbortSignal,
): Promise<AdminEventsListResponse> {
  return apiFetch<AdminEventsListResponse>('/api/admin/events', {
    ...readOptions(signal),
    query: toQuery(params),
  });
}

export function adminCreateEvent(body: EventCreateRequest): Promise<AdminEventRow> {
  return apiFetch<AdminEventRow>('/api/admin/events', { ...QUERY_OPTS, method: 'POST', body });
}

export function adminUpdateEvent(id: string, body: EventUpdateRequest): Promise<AdminEventRow> {
  return apiFetch<AdminEventRow>(buildPath('/api/admin/events/{id}', { id }), {
    ...QUERY_OPTS,
    method: 'PATCH',
    body,
  });
}

export function adminCancelEvent(id: string): Promise<AdminEventRow> {
  return apiFetch<AdminEventRow>(buildPath('/api/admin/events/{id}/cancel', { id }), {
    ...QUERY_OPTS,
    method: 'POST',
  });
}

export function adminListReservations(
  params?: AdminReservationsParams,
  signal?: AbortSignal,
): Promise<AdminReservationsResponse> {
  return apiFetch<AdminReservationsResponse>('/api/admin/reservations', {
    ...readOptions(signal),
    query: toQuery(params),
  });
}

// Re-export pagination helper type so feature code can import from one place.
export type { Paginated };
