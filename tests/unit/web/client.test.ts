// @vitest-environment jsdom
// @R8 — typed API client: credentials, CSRF header on non-GET only, error envelope parsing,
// retries for idempotent GETs only, and 401/403 auth hooks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_MESSAGES } from '@shared/error-codes';
import {
  ApiError,
  NETWORK_ERROR_CODE,
  NETWORK_ERROR_MESSAGE,
  apiFetch,
  buildPath,
  buildQueryString,
  isApiError,
  isForbiddenError,
  isInvalidCredentialsError,
  isNetworkError,
  isUnauthorizedError,
  readCsrfToken,
  resetAuthErrorHandlers,
  setAuthErrorHandlers,
  toApiError,
} from '../../../src/web/src/api/client';
import { confirmPayment, fetchMe, login } from '../../../src/web/src/api/queries';

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

let fetchMock: FetchMock;

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function errorResponse(status: number, error: Record<string, unknown>, headers: Record<string, string> = {}): Response {
  return jsonResponse({ error }, status, headers);
}

function lastCall(): [RequestInfo | URL, RequestInit | undefined] {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  return [call[0], call[1]];
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return (init?.headers ?? {}) as Record<string, string>;
}

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
  document.cookie = 'csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
  resetAuthErrorHandlers();
});

afterEach(() => {
  resetAuthErrorHandlers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('apiFetch: request shape (@R8)', () => {
  it('GET: sends credentials same-origin, no CSRF header, no Content-Type, serialises query params', async () => {
    document.cookie = 'csrf=token-abc; path=/';
    fetchMock.mockResolvedValueOnce(jsonResponse({ items: [], meta: { page: 1, pageSize: 12, total: 0, totalPages: 0 } }));

    const result = await apiFetch<{ items: unknown[] }>('/api/events', {
      query: { q: 'ai', page: 2, pageSize: 12, empty: undefined, blank: '' },
    });

    expect(result).toEqual({ items: [], meta: { page: 1, pageSize: 12, total: 0, totalPages: 0 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = lastCall();
    expect(url).toBe('/api/events?q=ai&page=2&pageSize=12');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    const headers = headersOf(init);
    expect(headers['X-CSRF-Token']).toBeUndefined();
    expect(headers['Content-Type']).toBeUndefined();
    expect(init?.body).toBeUndefined();
  });

  it('POST: sends the csrf cookie value as X-CSRF-Token and JSON-encodes the body', async () => {
    document.cookie = 'csrf=token-xyz; path=/';
    fetchMock.mockResolvedValueOnce(jsonResponse({ user: { id: 'u1', name: 'سارا', email: 's@uni.ac.ir', role: 'student', createdAt: '2026-01-01T00:00:00.000Z' } }));

    await apiFetch('/api/auth/login', { method: 'POST', body: { email: 's@uni.ac.ir', password: 'secret' } });

    const [url, init] = lastCall();
    expect(url).toBe('/api/auth/login');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    const headers = headersOf(init);
    expect(headers['X-CSRF-Token']).toBe('token-xyz');
    expect(headers['Content-Type']).toBe('application/json');
    expect(init?.body).toBe(JSON.stringify({ email: 's@uni.ac.ir', password: 'secret' }));
  });

  it('POST without a csrf cookie omits X-CSRF-Token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));
    await apiFetch('/api/auth/logout', { method: 'POST' });
    const headers = headersOf(lastCall()[1]);
    expect(headers['X-CSRF-Token']).toBeUndefined();
  });

  it('DELETE and PATCH also carry X-CSRF-Token', async () => {
    document.cookie = 'csrf=del-token; path=/';
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'h1' }));
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'e1' }));

    await apiFetch('/api/holds/h1', { method: 'DELETE' });
    expect(headersOf(lastCall()[1])['X-CSRF-Token']).toBe('del-token');

    await apiFetch('/api/admin/events/e1', { method: 'PATCH', body: { title: 'x' } });
    const [url, init] = lastCall();
    expect(url).toBe('/api/admin/events/e1');
    expect(headersOf(init)['X-CSRF-Token']).toBe('del-token');
    expect(init?.body).toBe(JSON.stringify({ title: 'x' }));
  });

  it('merges caller headers without dropping the CSRF token', async () => {
    document.cookie = 'csrf=tok; path=/';
    fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'o1', status: 'paid' }));
    await apiFetch('/api/orders/o1/payment-confirm', {
      method: 'POST',
      body: { attemptId: 'a1', amountToman: 1000 },
      headers: { 'Idempotency-Key': 'key-1' },
    });
    const headers = headersOf(lastCall()[1]);
    expect(headers['Idempotency-Key']).toBe('key-1');
    expect(headers['X-CSRF-Token']).toBe('tok');
  });

  it('handles 204 No Content as undefined', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(apiFetch('/api/holds/h1', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('returns undefined for an empty 200 body without throwing', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 200 }));
    await expect(apiFetch('/api/empty')).resolves.toBeUndefined();
  });
});

describe('apiFetch: error envelope → ApiError (@R8)', () => {
  it('maps the frozen envelope to ApiError fields', async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(409, {
        code: 'SEAT_UNAVAILABLE',
        message: 'صندلی انتخاب‌شده در دسترس نیست.',
        fields: [{ field: 'seatIds', message: 'صندلی A-1 دیگر در دسترس نیست.' }],
        details: { conflicts: ['s1'] },
      }),
    );

    const error = await apiFetch('/api/holds', { method: 'POST', body: { eventId: 'e1', seatIds: ['s1'] } }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(ApiError);
    expect(isApiError(error)).toBe(true);
    const apiError = error as ApiError;
    expect(apiError.name).toBe('ApiError');
    expect(apiError.status).toBe(409);
    expect(apiError.code).toBe('SEAT_UNAVAILABLE');
    expect(apiError.message).toBe('صندلی انتخاب‌شده در دسترس نیست.');
    expect(apiError.fields).toEqual([{ field: 'seatIds', message: 'صندلی A-1 دیگر در دسترس نیست.' }]);
    expect(apiError.details).toEqual({ conflicts: ['s1'] });
  });

  it('exposes validation fields for 422 responses', async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(422, {
        code: 'VALIDATION_FAILED',
        message: 'اطلاعات ارسالی نامعتبر است.',
        fields: [
          { field: 'email', message: 'ایمیل معتبر وارد کنید.' },
          { field: 'password', message: 'رمز عبور حداقل ۸ نویسه باشد.' },
        ],
      }),
    );
    const error = (await apiFetch('/api/auth/register', { method: 'POST', body: {} }).catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(422);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.fields).toHaveLength(2);
    expect(error.fields[0]?.field).toBe('email');
  });

  it('falls back to a generic Persian message when the body is not an error envelope', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }));
    const error = (await apiFetch('/api/events', { retries: 0 }).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.code).toBe('INTERNAL_ERROR');
    expect(error.message).toBe(ERROR_MESSAGES.INTERNAL_ERROR);
    expect(error.fields).toEqual([]);
  });

  it('falls back to the status-based code and Persian message when the envelope has an unknown code', async () => {
    const response = errorResponse(404, { code: 'SOMETHING_NEW', message: '' });
    const error = await toApiError(response);
    expect(error.status).toBe(404);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe(ERROR_MESSAGES.NOT_FOUND);
  });

  it('uses the envelope message when the code is known but the message is empty', async () => {
    const response = errorResponse(400, { code: 'VALIDATION_FAILED', message: '' });
    const error = await toApiError(response);
    expect(error.message).toBe(ERROR_MESSAGES.VALIDATION_FAILED);
  });

  it('reads retryAfterSeconds from details, then the Retry-After header', async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(429, { code: 'RATE_LIMITED', message: 'کمی بعد دوباره امتحان کنید.', details: { retryAfterSeconds: 45 } }, { 'Retry-After': '10' }),
    );
    const fromDetails = (await apiFetch('/api/auth/login', { method: 'POST', body: {} }).catch((e: unknown) => e)) as ApiError;
    expect(fromDetails.code).toBe('RATE_LIMITED');
    expect(fromDetails.retryAfterSeconds).toBe(45);

    fetchMock.mockResolvedValueOnce(
      errorResponse(429, { code: 'RATE_LIMITED', message: 'کمی بعد دوباره امتحان کنید.' }, { 'Retry-After': '10' }),
    );
    const fromHeader = (await apiFetch('/api/auth/login', { method: 'POST', body: {} }).catch((e: unknown) => e)) as ApiError;
    expect(fromHeader.retryAfterSeconds).toBe(10);
  });
});

describe('apiFetch: retries (@R8)', () => {
  it('retries a GET on 5xx up to 2 times and succeeds on the third attempt', async () => {
    fetchMock
      .mockResolvedValueOnce(errorResponse(503, { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR }))
      .mockResolvedValueOnce(errorResponse(500, { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR }))
      .mockResolvedValueOnce(jsonResponse({ id: 'e1', title: 'رویداد' }));

    const result = await apiFetch<{ id: string }>('/api/events/e1', { retryDelayMs: 0 });
    expect(result).toEqual({ id: 'e1', title: 'رویداد' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('gives up after 2 retries on persistent 5xx and throws the last ApiError', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(errorResponse(500, { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR })),
    );
    const error = (await apiFetch('/api/events', { retryDelayMs: 0 }).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries a GET on network failure', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse({ status: 'ok', time: '2026-12-27T00:00:00.000Z' }));

    await expect(apiFetch('/api/health', { retryDelayMs: 0 })).resolves.toMatchObject({ status: 'ok' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws a Persian NETWORK_ERROR ApiError (status 0) when the network stays down', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const error = (await apiFetch('/api/events', { retryDelayMs: 0 }).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(isNetworkError(error)).toBe(true);
    expect(error.status).toBe(0);
    expect(error.code).toBe(NETWORK_ERROR_CODE);
    expect(error.message).toBe(NETWORK_ERROR_MESSAGE);
    expect(error.message).toBe('اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('never retries 4xx responses', async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(404, { code: 'NOT_FOUND', message: ERROR_MESSAGES.NOT_FOUND }));
    const error = (await apiFetch('/api/events/missing', { retryDelayMs: 0 }).catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never retries mutations on 5xx or network failure', async () => {
    fetchMock.mockResolvedValueOnce(errorResponse(500, { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR }));
    await expect(apiFetch('/api/holds', { method: 'POST', body: {}, retryDelayMs: 0 })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const error = (await apiFetch('/api/holds', { method: 'POST', body: {}, retryDelayMs: 0 }).catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe(NETWORK_ERROR_CODE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('respects an explicit retries override', async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(errorResponse(503, { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR })),
    );
    await expect(apiFetch('/api/events', { retries: 0, retryDelayMs: 0 })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockClear();
    await expect(apiFetch('/api/events', { retries: 1, retryDelayMs: 0 })).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rethrows AbortError as-is without retrying or wrapping it', async () => {
    const abortError = Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
    fetchMock.mockRejectedValue(abortError);

    const thrown = await apiFetch('/api/events', { retryDelayMs: 0 }).catch((e: unknown) => e);
    expect(thrown).toBe(abortError);
    expect(thrown).not.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('apiFetch: auth hooks (@R8)', () => {
  it('401 UNAUTHENTICATED calls onUnauthorized with the ApiError', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    setAuthErrorHandlers({ onUnauthorized, onForbidden });
    fetchMock.mockResolvedValueOnce(errorResponse(401, { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED }));

    const error = (await apiFetch('/api/orders').catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(401);
    expect(isUnauthorizedError(error)).toBe(true);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized.mock.calls[0]?.[0]).toBe(error);
    expect(onForbidden).not.toHaveBeenCalled();
  });

  it('401 INVALID_CREDENTIALS (wrong password on login) does not call onUnauthorized', async () => {
    const onUnauthorized = vi.fn();
    setAuthErrorHandlers({ onUnauthorized });
    fetchMock.mockResolvedValueOnce(
      errorResponse(401, { code: 'INVALID_CREDENTIALS', message: ERROR_MESSAGES.INVALID_CREDENTIALS }),
    );

    const error = (await apiFetch('/api/auth/login', { method: 'POST', body: {} }).catch((e: unknown) => e)) as ApiError;
    expect(isInvalidCredentialsError(error)).toBe(true);
    expect(isUnauthorizedError(error)).toBe(true);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('403 FORBIDDEN calls onForbidden, but CSRF_FAILED does not', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    setAuthErrorHandlers({ onUnauthorized, onForbidden });

    fetchMock.mockResolvedValueOnce(errorResponse(403, { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN }));
    const forbidden = (await apiFetch('/api/admin/events').catch((e: unknown) => e)) as ApiError;
    expect(isForbiddenError(forbidden)).toBe(true);
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onForbidden.mock.calls[0]?.[0]).toBe(forbidden);

    fetchMock.mockResolvedValueOnce(errorResponse(403, { code: 'CSRF_FAILED', message: ERROR_MESSAGES.CSRF_FAILED }));
    await apiFetch('/api/holds', { method: 'POST', body: {} }).catch(() => undefined);
    expect(onForbidden).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('suppressAuthHandler skips the global handlers', async () => {
    const onUnauthorized = vi.fn();
    const onForbidden = vi.fn();
    setAuthErrorHandlers({ onUnauthorized, onForbidden });

    fetchMock.mockResolvedValueOnce(errorResponse(401, { code: 'UNAUTHENTICATED', message: ERROR_MESSAGES.UNAUTHENTICATED }));
    await apiFetch('/api/auth/me', { suppressAuthHandler: true }).catch(() => undefined);

    fetchMock.mockResolvedValueOnce(errorResponse(403, { code: 'FORBIDDEN', message: ERROR_MESSAGES.FORBIDDEN }));
    await apiFetch('/api/admin/events', { suppressAuthHandler: true }).catch(() => undefined);

    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(onForbidden).not.toHaveBeenCalled();
  });

  it('a throwing handler does not mask the ApiError', async () => {
    setAuthErrorHandlers({
      onUnauthorized: () => {
        throw new Error('navigation failed');
      },
    });
    fetchMock.mockResolvedValueOnce(errorResponse(401, { code: 'SESSION_EXPIRED', message: ERROR_MESSAGES.SESSION_EXPIRED }));
    const error = (await apiFetch('/api/orders').catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('SESSION_EXPIRED');
  });
});

describe('client helpers', () => {
  it('readCsrfToken reads and URL-decodes the csrf cookie', () => {
    expect(readCsrfToken()).toBeNull();
    document.cookie = 'other=1; path=/';
    document.cookie = 'csrf=a%20b%3Dc; path=/';
    expect(readCsrfToken()).toBe('a b=c');
  });

  it('buildQueryString drops empty values and encodes', () => {
    expect(buildQueryString(undefined)).toBe('');
    expect(buildQueryString({ a: 1, b: undefined, c: null, d: '', e: 'x y' })).toBe('?a=1&e=x+y');
  });

  it('buildPath fills and encodes {param} placeholders', () => {
    expect(buildPath('/api/events/{id}', { id: 'e 1/x' })).toBe('/api/events/e%201%2Fx');
    expect(() => buildPath('/api/events/{id}', {})).toThrow();
  });
});

describe('typed operation wrappers (@R8)', () => {
  it('login posts JSON to /api/auth/login', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ user: { id: 'u1', name: 'سارا', email: 's@uni.ac.ir', role: 'student', createdAt: '2026-01-01T00:00:00.000Z' } }));
    const result = await login({ email: 's@uni.ac.ir', password: 'secret123' });
    expect(result.user.role).toBe('student');
    const [url, init] = lastCall();
    expect(url).toBe('/api/auth/login');
    expect(init?.method).toBe('POST');
  });

  it('fetchMe unwraps { user } from /api/auth/me', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ user: { id: 'u1', name: 'مدیر', email: 'admin@uni.ac.ir', role: 'admin', createdAt: '2026-01-01T00:00:00.000Z' } }));
    const user = await fetchMe();
    expect(user).toEqual({ id: 'u1', name: 'مدیر', email: 'admin@uni.ac.ir', role: 'admin', createdAt: '2026-01-01T00:00:00.000Z' });
    const [url, init] = lastCall();
    expect(url).toBe('/api/auth/me');
    expect(init?.method).toBe('GET');
  });

  it('confirmPayment sends the Idempotency-Key header and the confirm body', async () => {
    document.cookie = 'csrf=pay-token; path=/';
    fetchMock.mockResolvedValueOnce(jsonResponse({ orderId: 'o1', status: 'paid', tickets: [] }));

    const result = await confirmPayment(
      'o 1',
      { attemptId: 'a1', amountToman: 120000 },
      '11111111-1111-4111-8111-111111111111',
    );
    expect(result.status).toBe('paid');
    const [url, init] = lastCall();
    expect(url).toBe('/api/orders/o%201/payment-confirm');
    expect(init?.method).toBe('POST');
    const headers = headersOf(init);
    expect(headers['Idempotency-Key']).toBe('11111111-1111-4111-8111-111111111111');
    expect(headers['X-CSRF-Token']).toBe('pay-token');
    expect(init?.body).toBe(JSON.stringify({ attemptId: 'a1', amountToman: 120000 }));
  });
});
