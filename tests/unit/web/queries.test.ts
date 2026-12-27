// TanStack Query wiring (@R8): 401/403 routing from QueryCache/MutationCache, retry policy
// (5xx/network only, GET-like queries only), skipAuthRedirect meta, and query key prefixes.
import { describe, expect, it, vi } from 'vitest';

import { ApiError, NETWORK_ERROR_CODE, NETWORK_ERROR_MESSAGE } from '../../../src/web/src/api/client';
import { createQueryClient, queryKeys } from '../../../src/web/src/api/queries';

function apiError(status: number, code: ApiError['code'], message = 'خطا'): ApiError {
  return new ApiError({ status, code, message });
}

describe('query client: auth routing', () => {
  it('routes a 401 query error to onUnauthorized', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    const client = createQueryClient({ onUnauthorized, onForbidden });

    const error = await client
      .fetchQuery({
        queryKey: ['orders', 'list'],
        queryFn: () => Promise.reject(apiError(401, 'UNAUTHENTICATED')),
        retryDelay: 0,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized.mock.calls[0]?.[0]).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(onForbidden).not.toHaveBeenCalled();
  });

  it('does not route INVALID_CREDENTIALS (wrong password) or CSRF_FAILED', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    const client = createQueryClient({ onUnauthorized, onForbidden });

    await client
      .fetchQuery({
        queryKey: ['auth', 'login'],
        queryFn: () => Promise.reject(apiError(401, 'INVALID_CREDENTIALS')),
      })
      .catch(() => undefined);
    await client
      .fetchQuery({
        queryKey: ['csrf'],
        queryFn: () => Promise.reject(apiError(403, 'CSRF_FAILED')),
      })
      .catch(() => undefined);

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(onForbidden).not.toHaveBeenCalled();
  });

  it('routes a 403 query error to onForbidden', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    const client = createQueryClient({ onUnauthorized, onForbidden });

    await client
      .fetchQuery({
        queryKey: queryKeys.admin.events(),
        queryFn: () => Promise.reject(apiError(403, 'FORBIDDEN')),
      })
      .catch(() => undefined);

    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onForbidden.mock.calls[0]?.[0]).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('honours meta.skipAuthRedirect on queries (useMe pattern)', async () => {
    const onUnauthorized = vi.fn();
    const client = createQueryClient({ onUnauthorized });

    await client
      .fetchQuery({
        queryKey: queryKeys.auth.me(),
        queryFn: () => Promise.reject(apiError(401, 'UNAUTHENTICATED')),
        meta: { skipAuthRedirect: true },
      })
      .catch(() => undefined);

    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('routes mutation 401/403 errors and honours meta.skipAuthRedirect on mutations', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    const client = createQueryClient({ onUnauthorized, onForbidden });

    await client
      .getMutationCache()
      .build(client, {
        mutationFn: () => Promise.reject(apiError(401, 'SESSION_EXPIRED')),
      })
      .execute(undefined)
      .catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    await client
      .getMutationCache()
      .build(client, {
        mutationFn: () => Promise.reject(apiError(403, 'FORBIDDEN')),
      })
      .execute(undefined)
      .catch(() => undefined);
    expect(onForbidden).toHaveBeenCalledTimes(1);

    await client
      .getMutationCache()
      .build(client, {
        mutationFn: () => Promise.reject(apiError(401, 'UNAUTHENTICATED')),
        meta: { skipAuthRedirect: true },
      })
      .execute(undefined)
      .catch(() => undefined);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('a throwing handler does not mask the query error', async () => {
    const client = createQueryClient({
      onUnauthorized: () => {
        throw new Error('router not ready');
      },
    });
    const error = await client
      .fetchQuery({
        queryKey: ['orders', 'boom'],
        queryFn: () => Promise.reject(apiError(401, 'UNAUTHENTICATED')),
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
  });
});

describe('query client: retry policy', () => {
  it('retries 5xx and network failures twice for queries, then rejects', async () => {
    const client = createQueryClient();

    const serverFn = vi.fn(() => Promise.reject(apiError(503, 'INTERNAL_ERROR')));
    await client
      .fetchQuery({ queryKey: ['retry-5xx'], queryFn: serverFn, retryDelay: 0 })
      .catch(() => undefined);
    expect(serverFn).toHaveBeenCalledTimes(3);

    const networkFn = vi.fn(() =>
      Promise.reject(new ApiError({ status: 0, code: NETWORK_ERROR_CODE, message: NETWORK_ERROR_MESSAGE })),
    );
    await client
      .fetchQuery({ queryKey: ['retry-net'], queryFn: networkFn, retryDelay: 0 })
      .catch(() => undefined);
    expect(networkFn).toHaveBeenCalledTimes(3);
  });

  it('never retries 4xx query errors', async () => {
    const client = createQueryClient();
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      const fn = vi.fn(() => Promise.reject(apiError(status, 'NOT_FOUND')));
      await client.fetchQuery({ queryKey: ['no-retry', status], queryFn: fn, retryDelay: 0 }).catch(() => undefined);
      expect(fn, `status ${status}`).toHaveBeenCalledTimes(1);
    }
  });

  it('never retries mutations', async () => {
    const client = createQueryClient();
    const fn = vi.fn(() => Promise.reject(apiError(500, 'INTERNAL_ERROR')));
    await client
      .getMutationCache()
      .build(client, { mutationFn: fn })
      .execute(undefined)
      .catch(() => undefined);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('query keys', () => {
  it('groups keys by resource prefix for targeted invalidation', () => {
    expect(queryKeys.auth.me()).toEqual(['auth', 'me']);
    expect(queryKeys.events.list({ q: 'ai' })[0]).toBe('events');
    expect(queryKeys.events.detail('e1')).toEqual(['events', 'detail', 'e1']);
    expect(queryKeys.holds.detail('h1')).toEqual(['holds', 'detail', 'h1']);
    expect(queryKeys.orders.list({ page: 2 })).toEqual(['orders', 'list', { page: 2 }]);
    expect(queryKeys.orders.detail('o1')).toEqual(['orders', 'detail', 'o1']);
    expect(queryKeys.tickets.list()[0]).toBe('tickets');
    expect(queryKeys.tickets.detail('t1')[0]).toBe('tickets');
    expect(queryKeys.admin.events({ status: 'published' })[0]).toBe('admin');
    expect(queryKeys.admin.reservations()[0]).toBe('admin');
    expect(queryKeys.admin.all()).toEqual(['admin']);
  });

  it('produces stable keys for equal params', () => {
    expect(queryKeys.events.list({ page: 1, q: 'x' })).toEqual(queryKeys.events.list({ page: 1, q: 'x' }));
  });
});
