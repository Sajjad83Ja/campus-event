// @vitest-environment jsdom
// @R56 — route table + guards: placeholder pages, 404/403, RequireAuth redirect to /login?next=,
// RequireRole('admin') -> 403 for students, lazy protected pages (tickets, checkout, payment, admin).
import '@testing-library/jest-dom/vitest';
import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createQueryClient, useMe } from '../../../src/web/src/api/queries';
import { appRoutes } from '../../../src/web/src/routes';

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

const ADMIN: TestUser = {
  id: 'u-admin',
  name: 'مدیر رویدادها',
  email: 'admin@uni.ac.ir',
  role: 'admin',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface RenderAtOptions {
  /** Extra handler consulted before the default auth/me + 404 responses. */
  handler?: (url: string, init: RequestInit) => Response | undefined | Promise<Response | undefined>;
}

function renderAt(path: string, user: TestUser | null, options: RenderAtOptions = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const extra = await options.handler?.(url, init ?? {});
    if (extra) return extra;
    if (url === '/api/auth/me') {
      if (user) return json({ user }, 200);
      return json({ error: { code: 'UNAUTHENTICATED', message: 'برای ادامه باید وارد شوید.' } }, 401);
    }
    return json({ error: { code: 'NOT_FOUND', message: 'موردی یافت نشد.' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);

  const queryClient = createQueryClient();
  const router = createMemoryRouter(appRoutes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { router, queryClient, fetchMock };
}

function requestUrl(input: unknown): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return (input as { url: string }).url;
}

function countAuthMe(calls: ReadonlyArray<readonly unknown[]>): number {
  return calls.filter(
    ([input]) => new URL(requestUrl(input), 'http://localhost').pathname === '/api/auth/me',
  ).length;
}

function getField(label: string): HTMLElement {
  return screen.getByLabelText((content) => content.replace('*', '').trim() === label);
}

beforeEach(() => {
  // jsdom has no layout: ScrollRestoration calls window.scrollTo on navigation.
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('routes: shell and public pages (@R56)', () => {
  it('renders the shell (skip link, header, main#main, footer) and the events placeholder at /', async () => {
    renderAt('/', null);

    expect(await screen.findByRole('heading', { level: 1, name: 'رویدادهای پیشِ رو' })).toBeInTheDocument();

    const skipLink = screen.getByRole('link', { name: 'رفتن به محتوای اصلی' });
    expect(skipLink).toHaveAttribute('href', '#main');
    expect(skipLink).toHaveClass('skip-link');

    const main = document.getElementById('main');
    expect(main).not.toBeNull();
    expect(main?.tagName).toBe('MAIN');

    const header = screen.getByRole('banner');
    expect(header).toBeInTheDocument();
    const footer = screen.getByRole('contentinfo');
    expect(footer).toBeInTheDocument();
    expect(within(header).getByRole('link', { name: 'رویداد کالج — صفحه اصلی' })).toHaveAttribute('href', '/');

    const primaryNav = within(header).getByRole('navigation', { name: 'ناوبری اصلی' });
    expect(primaryNav).toBeInTheDocument();
    expect(within(primaryNav).getByRole('link', { name: 'رویدادها' })).toHaveAttribute('href', '/');
    expect(within(primaryNav).getByRole('link', { name: 'بلیت‌های من' })).toHaveAttribute('href', '/tickets');
    expect(within(footer).getByRole('link', { name: 'همه رویدادها' })).toHaveAttribute('href', '/');
  });

  it('moves focus to <main> when the skip link is activated', async () => {
    renderAt('/', null);
    const skipLink = await screen.findByRole('link', { name: 'رفتن به محتوای اصلی' });
    fireEvent.click(skipLink);
    expect(document.getElementById('main')).toHaveFocus();
  });

  it('shows guest auth actions in the header when nobody is signed in', async () => {
    renderAt('/', null);
    const header = screen.getByRole('banner');
    expect(await within(header).findByRole('link', { name: 'ورود' })).toHaveAttribute('href', '/login');
    expect(within(header).getByRole('link', { name: 'ثبت‌نام' })).toHaveAttribute('href', '/register');
    expect(within(header).queryByRole('button', { name: 'خروج' })).not.toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: 'پنل مدیریت' })).not.toBeInTheDocument();
  });

  it('renders the eager event detail, login and register pages', async () => {
    const first = renderAt('/events/e-1', null);
    expect(await screen.findByRole('heading', { level: 1, name: 'جزئیات رویداد' })).toBeInTheDocument();
    first.queryClient.clear();
    cleanup();

    renderAt('/login', null);
    expect(await screen.findByRole('heading', { level: 1, name: 'ورود به حساب' })).toBeInTheDocument();
    cleanup();

    renderAt('/register', null);
    expect(await screen.findByRole('heading', { level: 1, name: 'ثبت‌نام' })).toBeInTheDocument();
  });

  it('renders the 404 page for unknown routes', async () => {
    const { router } = renderAt('/this/route/does/not/exist', null);
    expect(await screen.findByRole('heading', { level: 1, name: 'این صفحه پیدا نشد' })).toBeInTheDocument();
    expect(screen.getByText('۴۰۴')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'رفتن به رویدادها' })).toHaveAttribute('href', '/');
    expect(router.state.location.pathname).toBe('/this/route/does/not/exist');
  });

  it('renders the 403 page at /403 for everyone', async () => {
    renderAt('/403', null);
    expect(await screen.findByRole('heading', { level: 1, name: 'دسترسی مجاز نیست' })).toBeInTheDocument();
    expect(screen.getByText('این بخش فقط برای مدیران است.')).toBeInTheDocument();
    expect(screen.getByText('۴۰۳')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'بازگشت به رویدادها' })).toHaveAttribute('href', '/');
  });
});

describe('routes: RequireAuth (@R56)', () => {
  it('redirects a guest from /tickets to /login?next=%2Ftickets', async () => {
    const { router } = renderAt('/tickets', null);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('?next=%2Ftickets');
    expect(await screen.findByRole('heading', { level: 1, name: 'ورود به حساب' })).toBeInTheDocument();
  });

  it('keeps pathname and search in the next parameter', async () => {
    const { router } = renderAt('/checkout/h-1?from=seatmap', null);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('?next=%2Fcheckout%2Fh-1%3Ffrom%3Dseatmap');
  });

  it('lazy-loads /tickets for a signed-in student and shows the user chip with logout', async () => {
    renderAt('/tickets', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'بلیت‌های من' })).toBeInTheDocument();
    const header = screen.getByRole('banner');
    expect(await within(header).findByText('سارا محمدی')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'خروج' })).toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: 'ورود' })).not.toBeInTheDocument();
    expect(within(header).queryByText('مدیر')).not.toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: 'پنل مدیریت' })).not.toBeInTheDocument();
  });

  it('lazy-loads the hold checkout page for a signed-in student', async () => {
    renderAt('/checkout/h-1', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'تأیید رزرو' })).toBeInTheDocument();
  });
});

describe('routes: RequireRole admin + lazy pages (@R56)', () => {
  it('shows 403 to a student on /admin/events and does not render the admin page', async () => {
    renderAt('/admin/events', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'دسترسی مجاز نیست' })).toBeInTheDocument();
    expect(screen.getByText('این بخش فقط برای مدیران است.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'پنل مدیریت — رویدادها' })).not.toBeInTheDocument();
  });

  it('shows 403 to a student on /admin/reservations and /admin/events/new', async () => {
    renderAt('/admin/reservations', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'دسترسی مجاز نیست' })).toBeInTheDocument();
    cleanup();

    renderAt('/admin/events/new', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'دسترسی مجاز نیست' })).toBeInTheDocument();
  });

  it('redirects a guest away from /admin/events to login with next', async () => {
    const { router } = renderAt('/admin/events', null);
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.search).toBe('?next=%2Fadmin%2Fevents');
  });

  it('lets an admin open /admin (redirects to /admin/events) and shows admin chrome', async () => {
    const { router } = renderAt('/admin', ADMIN);
    expect(await screen.findByRole('heading', { level: 1, name: 'پنل مدیریت — رویدادها' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/events');
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('link', { name: 'پنل مدیریت' })).toHaveAttribute('href', '/admin/events');
    expect(await within(header).findByText('مدیر')).toBeInTheDocument();
    expect(within(header).getByText('مدیر رویدادها')).toBeInTheDocument();
  });

  it('lazy-loads the admin new/edit/reservations pages for an admin', async () => {
    renderAt('/admin/events/new', ADMIN);
    expect(await screen.findByRole('heading', { level: 1, name: 'رویداد جدید' })).toBeInTheDocument();
    cleanup();

    renderAt('/admin/events/e-9/edit', ADMIN);
    expect(await screen.findByRole('heading', { level: 1, name: 'ویرایش رویداد' })).toBeInTheDocument();
    cleanup();

    renderAt('/admin/reservations', ADMIN);
    expect(await screen.findByRole('heading', { level: 1, name: 'رزروها' })).toBeInTheDocument();
  });

  it('lazy-loads the payment and payment result pages for a signed-in student', async () => {
    renderAt('/payment/o-1', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'درگاه پرداخت' })).toBeInTheDocument();
    cleanup();

    renderAt('/payment/o-1/result', STUDENT);
    expect(await screen.findByRole('heading', { level: 1, name: 'نتیجه پرداخت' })).toBeInTheDocument();
  });
});

describe('routes: session probe cache (useMe retryOnMount predicate) (@R56)', () => {
  it('reuses the cached guest 401 when navigating from / to /login (one /api/auth/me request)', async () => {
    const { router, fetchMock } = renderAt('/', null);

    expect(await screen.findByRole('heading', { level: 1, name: 'رویدادهای پیشِ رو' })).toBeInTheDocument();
    const header = screen.getByRole('banner');
    // The guest 401 has settled: the header shows the guest actions.
    expect(await within(header).findByRole('link', { name: 'ورود' })).toBeInTheDocument();
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);

    fireEvent.click(within(header).getByRole('link', { name: 'ورود' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(await screen.findByRole('heading', { level: 1, name: 'ورود به حساب' })).toBeInTheDocument();
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);
  });

  it('shows the user chip in the header after signing in from a cached guest 401 (setQueryData refresh)', async () => {
    let signedIn = false;
    let releaseMe!: () => void;
    const meGate = new Promise<void>((resolve) => {
      releaseMe = resolve;
    });
    const { router, fetchMock } = renderAt('/', null, {
      handler: async (url, init) => {
        if (url === '/api/auth/login' && String(init.method ?? 'GET').toUpperCase() === 'POST') {
          signedIn = true;
          return json({ user: STUDENT }, 200);
        }
        if (url === '/api/auth/me' && signedIn) {
          // Hold the post-login revalidation open so the chip can only come from the cache write.
          await meGate;
          return json({ user: STUDENT }, 200);
        }
        return undefined;
      },
    });

    const header = screen.getByRole('banner');
    expect(await within(header).findByRole('link', { name: 'ورود' })).toBeInTheDocument();
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);

    fireEvent.click(within(header).getByRole('link', { name: 'ورود' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'ورود به حساب' })).toBeInTheDocument();
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);

    fireEvent.change(getField('ایمیل'), { target: { value: 'sara@uni.ac.ir' } });
    fireEvent.change(getField('رمز عبور'), { target: { value: 'Secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'ورود' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'));
    expect(await within(header).findByText('سارا محمدی')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'خروج' })).toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: 'ورود' })).not.toBeInTheDocument();

    releaseMe();
    await waitFor(() => expect(countAuthMe(fetchMock.mock.calls)).toBe(2));
    expect(within(header).getByText('سارا محمدی')).toBeInTheDocument();
  });

  it('retries a cached non-401 session-probe error on mount (self-heals after a transient failure)', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = requestUrl(input);
      if (url !== '/api/auth/me') {
        return json({ error: { code: 'NOT_FOUND', message: 'موردی یافت نشد.' } }, 404);
      }
      calls += 1;
      if (calls === 1) return json({ error: { code: 'INTERNAL_ERROR', message: 'خطای سرور' } }, 503);
      return json({ user: STUDENT }, 200);
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const first = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(first.result.current.isError).toBe(true));
    expect(first.result.current.error?.status).toBe(503);
    first.unmount();
    // useMe sets retry:false, so the 503 is not retried in place.
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);

    const second = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(second.result.current.data?.name).toBe('سارا محمدی'));
    expect(countAuthMe(fetchMock.mock.calls)).toBe(2);
  });

  it('does not re-request /api/auth/me on mount after a cached guest 401', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = requestUrl(input);
      if (url !== '/api/auth/me') {
        return json({ error: { code: 'NOT_FOUND', message: 'موردی یافت نشد.' } }, 404);
      }
      return json({ error: { code: 'UNAUTHENTICATED', message: 'برای ادامه باید وارد شوید.' } }, 401);
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const first = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(first.result.current.error?.status).toBe(401));
    first.unmount();
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);

    const second = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(second.result.current.isError).toBe(true));
    expect(second.result.current.error?.status).toBe(401);
    expect(countAuthMe(fetchMock.mock.calls)).toBe(1);
  });
});
