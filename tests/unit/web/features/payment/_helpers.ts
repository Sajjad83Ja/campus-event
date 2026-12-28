// Shared test helpers for the B8 payment/checkout/tickets suites (not a test file itself).
import { screen } from '@testing-library/react';
import { vi } from 'vitest';

export interface TestUser {
  id: string;
  name: string;
  email: string;
  role: 'student' | 'admin';
  createdAt: string;
}

export const STUDENT: TestUser = {
  id: 'u-student',
  name: 'سارا محمدی',
  email: 'sara@uni.ac.ir',
  role: 'student',
  createdAt: '2026-01-01T00:00:00.000Z',
};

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

export function mockApi(handler: Handler, user: TestUser | null = STUDENT) {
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

export function headerOf(call: { init: RequestInit }, name: string): string | undefined {
  const headers = call.init.headers as Record<string, string> | undefined;
  if (!headers) return undefined;
  if (headers[name] !== undefined) return headers[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/** Finds a form control by its label text, ignoring the aria-hidden required asterisk. */
export function getField(label: string): HTMLElement {
  return screen.getByLabelText((content) => content.replace('*', '').trim() === label);
}
