// @vitest-environment jsdom
// @R1 @R2 @R3 @R4 @R5 @R50 @R53 @R54 @R56 — auth pages (/login, /register): prototype auth
// layout with tabs that keep ?next=, labelled fields (email dir=ltr, password manager friendly,
// show/hide toggle), client validation on blur + submit with a focused ErrorSummary, server 422
// field mapping, 401 INVALID_CREDENTIALS inline alert with focus, 429 lock until Retry-After,
// offline alert + retry, 409 EMAIL_TAKEN, session-expired notice, success announcement and
// redirect to a sanitized ?next= or the role default.
import '@testing-library/jest-dom/vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NETWORK_ERROR_MESSAGE } from '../../../../../src/web/src/api/client';
import { createQueryClient, queryKeys } from '../../../../../src/web/src/api/queries';
import type { AuthResponse, User } from '../../../../../src/web/src/api/types.gen';
import { HIDE_PASSWORD_LABEL, SHOW_PASSWORD_LABEL } from '../../../../../src/web/src/components/ui';
import { ERROR_SUMMARY_TITLE } from '../../../../../src/web/src/components/ErrorSummary';
import {
  AUTH_ASIDE_TITLE,
  AUTH_BACK_LABEL,
  AUTH_LOADING_TEXT,
  AUTH_SESSION_EXPIRED_TITLE,
  AUTH_TABS_LABEL,
  LOGIN_HEADING,
  REGISTER_HEADING,
} from '../../../../../src/web/src/features/auth/AuthShell';
import LoginPage, {
  INVALID_CREDENTIALS_MESSAGE,
  LOGIN_SUBMIT_LABEL,
  LOGIN_SUCCESS_MESSAGE,
  RATE_LIMIT_TITLE,
  rateLimitMessage,
} from '../../../../../src/web/src/features/auth/LoginPage';
import RegisterPage, {
  EMAIL_TAKEN_MESSAGE,
  PASSWORD_HINT,
  REGISTER_SUBMIT_LABEL,
  REGISTER_SUCCESS_MESSAGE,
} from '../../../../../src/web/src/features/auth/RegisterPage';
import {
  AUTH_MESSAGES,
  authHref,
  postAuthDestination,
} from '../../../../../src/web/src/features/auth/authValidation';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const STUDENT: User = {
  id: 'u-1',
  name: 'سارا محمدی',
  email: 'sara@campus.ac.ir',
  role: 'student',
  createdAt: '2026-12-01T10:00:00.000Z',
};

const ADMIN: User = {
  ...STUDENT,
  id: 'u-2',
  email: 'admin@campus.ac.ir',
  role: 'admin',
};

const EVENT_NEXT = '/events/e-1?seats=s-a-1';
const EVENT_LOGIN_PATH = `/login?next=${encodeURIComponent(EVENT_NEXT)}`;
const EVENT_REGISTER_PATH = `/register?next=${encodeURIComponent(EVENT_NEXT)}`;

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  extra: {
    fields?: { field: string; message: string }[];
    details?: Record<string, unknown>;
  } = {},
  headers: Record<string, string> = {},
): Response {
  return json({ error: { code, message, ...extra } }, status, headers);
}

function authResponse(user: User): AuthResponse {
  return { user };
}

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response> | undefined;

function mockFetch(handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const result = await handler(url, init ?? {});
    if (result) return result;
    return json({ error: { code: 'NOT_FOUND', message: 'موردی یافت نشد.' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

/** Wraps a handler so GET /api/auth/me answers 401 (guest session). */
function guestHandler(handler: Handler): Handler {
  return (url, init) => {
    if (url.pathname === '/api/auth/me') {
      return errorResponse(401, 'UNAUTHENTICATED', 'برای این کار باید وارد شوید.');
    }
    return handler(url, init);
  };
}

function urlOf(input: RequestInfo | URL): URL {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  return new URL(raw, 'http://localhost');
}

function postsTo(
  fetchMock: ReturnType<typeof mockFetch>,
  pathname: string,
): Record<string, unknown>[] {
  return fetchMock.mock.calls
    .filter(
      ([input, init]) =>
        urlOf(input).pathname === pathname && (init?.method ?? 'GET').toUpperCase() === 'POST',
    )
    .map(([, init]) => JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
}

function liveRegionText(): string {
  return document.querySelector('[data-live-region="polite"]')?.textContent ?? '';
}

/** Finds a form control by its label text, ignoring the aria-hidden required asterisk. */
function getField(label: string): HTMLElement {
  return screen.getByLabelText((content) => content.replace('*', '').trim() === label);
}

function getFieldQuery(label: string): HTMLElement | null {
  return screen.queryByLabelText((content) => content.replace('*', '').trim() === label);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** Mounts an auth page without waiting for the /auth/me session probe. */
function renderAuthPage(path: string) {
  const queryClient = createQueryClient();
  const router = createMemoryRouter(
    [
      { path: '/', element: <div data-testid="home-stub" /> },
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/tickets', element: <div data-testid="tickets-stub" /> },
      { path: '/admin/events', element: <div data-testid="admin-events-stub" /> },
      { path: '/events/:id', element: <div data-testid="event-detail-stub" /> },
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

/**
 * Mounts an auth page and waits for the /auth/me probe to settle, so the loading skeleton is
 * gone and the form (or the redirect) is on screen before the test interacts.
 */
async function renderAuth(path: string) {
  const rendered = renderAuthPage(path);
  await waitFor(() => {
    const state = rendered.queryClient.getQueryState(queryKeys.auth.me());
    expect(state?.status).not.toBe('pending');
    expect(screen.queryByText(AUTH_LOADING_TEXT)).not.toBeInTheDocument();
  });
  return rendered;
}

function fillLogin(email: string, password: string) {
  fireEvent.change(getField('ایمیل'), { target: { value: email } });
  fireEvent.change(getField('رمز عبور'), { target: { value: password } });
}

function fillRegister(name: string, email: string, password: string) {
  fireEvent.change(getField('نام و نام خانوادگی'), { target: { value: name } });
  fireEvent.change(getField('ایمیل'), { target: { value: email } });
  fireEvent.change(getField('رمز عبور'), { target: { value: password } });
}

beforeEach(() => {
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const region = document.querySelector('[data-live-region="polite"]');
  if (region) region.textContent = '';
});

// ---------------------------------------------------------------------------
// session probe — no form flash while /auth/me is pending
// ---------------------------------------------------------------------------

describe('Auth pages — session probe (@R56)', () => {
  it.each([
    { path: '/login', heading: LOGIN_HEADING, submit: LOGIN_SUBMIT_LABEL, fields: 2 },
    { path: '/register', heading: REGISTER_HEADING, submit: REGISTER_SUBMIT_LABEL, fields: 3 },
  ])(
    'shows a busy loading state instead of the form while /auth/me is pending on $path',
    async ({ path, heading, submit, fields }) => {
      const me = deferred<Response>();
      mockFetch((url) => {
        if (url.pathname === '/api/auth/me') return me.promise;
        return undefined;
      });

      renderAuthPage(path);

      const region = screen.getByRole('status');
      expect(region).toHaveAttribute('aria-busy', 'true');
      expect(within(region).getByText(AUTH_LOADING_TEXT)).toBeInTheDocument();
      expect(region.querySelectorAll('.auth-skeleton__field')).toHaveLength(fields);
      // The shell stays (heading, tabs + back link) but the form itself is not rendered yet.
      expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: AUTH_TABS_LABEL })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: submit })).not.toBeInTheDocument();
      expect(getFieldQuery('ایمیل')).toBeNull();

      // A guest probe settles into the real form.
      me.resolve(errorResponse(401, 'UNAUTHENTICATED', 'برای این کار باید وارد شوید.'));
      expect(
        await screen.findByRole('heading', { level: 1, name: heading }),
      ).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: submit })).toBeEnabled();
      expect(screen.queryByText(AUTH_LOADING_TEXT)).not.toBeInTheDocument();
    },
  );
});

// ---------------------------------------------------------------------------
// login — structure, validation, errors, success
// ---------------------------------------------------------------------------

describe('LoginPage — layout and fields (@R3, @R4, @R53, @R54)', () => {
  it('renders the auth layout, tabs preserving ?next, labelled fields and a password toggle', async () => {
    mockFetch(guestHandler(() => undefined));
    await renderAuth(EVENT_LOGIN_PATH);

    expect(screen.getByRole('heading', { level: 1, name: LOGIN_HEADING })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: AUTH_ASIDE_TITLE })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: AUTH_BACK_LABEL })).toHaveAttribute('href', '/');

    const tabs = screen.getByRole('navigation', { name: AUTH_TABS_LABEL });
    const loginTab = within(tabs).getByRole('link', { name: 'ورود' });
    const registerTab = within(tabs).getByRole('link', { name: 'ثبت‌نام' });
    expect(loginTab).toHaveAttribute('aria-current', 'page');
    expect(loginTab).toHaveAttribute('href', authHref('/login', EVENT_NEXT));
    expect(registerTab).not.toHaveAttribute('aria-current');
    expect(registerTab).toHaveAttribute('href', authHref('/register', EVENT_NEXT));
    expect(screen.getByRole('link', { name: 'ورود به پنل مدیریت' })).toHaveAttribute(
      'href',
      authHref('/login', '/admin/events'),
    );

    const email = getField('ایمیل');
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('name', 'email');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(email).toHaveAttribute('inputmode', 'email');
    expect(email).toBeRequired();

    const password = getField('رمز عبور');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('name', 'password');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(password).toBeRequired();

    expect(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL })).toHaveAttribute(
      'type',
      'submit',
    );

    // Password show/hide toggle keeps the value and flips type + aria-pressed.
    fireEvent.change(password, { target: { value: 'Secret123' } });
    fireEvent.click(screen.getByRole('button', { name: SHOW_PASSWORD_LABEL }));
    expect(password).toHaveAttribute('type', 'text');
    expect(password).toHaveValue('Secret123');
    const hideToggle = screen.getByRole('button', { name: HIDE_PASSWORD_LABEL });
    expect(hideToggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(hideToggle);
    expect(password).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: SHOW_PASSWORD_LABEL })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('shows the session-expired notice when ?next is present and hides it otherwise', async () => {
    mockFetch(guestHandler(() => undefined));
    await renderAuth(EVENT_LOGIN_PATH);

    const notice = screen.getByText(AUTH_SESSION_EXPIRED_TITLE);
    expect(notice.closest('.alert')).toHaveAttribute('role', 'status');
    expect(screen.getByRole('heading', { level: 1, name: LOGIN_HEADING })).toBeInTheDocument();

    cleanup();
    await renderAuth('/login');
    expect(screen.queryByText(AUTH_SESSION_EXPIRED_TITLE)).not.toBeInTheDocument();
  });
});

describe('LoginPage — validation and errors (@R3, @R53, @R56)', () => {
  it('validates on blur, clears errors as the user fixes them, and sends nothing', async () => {
    const fetchMock = mockFetch(guestHandler(() => undefined));
    await renderAuth('/login');

    const email = getField('ایمیل');
    const password = getField('رمز عبور');

    fireEvent.blur(email);
    expect(document.getElementById('login-email-error')).toHaveTextContent(
      AUTH_MESSAGES.emailRequired,
    );
    expect(email).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(email, { target: { value: 'not-an-email' } });
    fireEvent.blur(email);
    expect(document.getElementById('login-email-error')).toHaveTextContent(AUTH_MESSAGES.email);

    fireEvent.change(email, { target: { value: 'sara@campus.ac.ir' } });
    expect(document.getElementById('login-email-error')).toBeNull();
    expect(email).not.toHaveAttribute('aria-invalid', 'true');

    fireEvent.blur(password);
    expect(document.getElementById('login-password-error')).toHaveTextContent(
      AUTH_MESSAGES.passwordRequired,
    );
    expect(password).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(password, { target: { value: 'Secret123' } });
    expect(document.getElementById('login-password-error')).toBeNull();

    expect(postsTo(fetchMock, '/api/auth/login')).toHaveLength(0);
  });

  it('on an invalid submit shows a focused ErrorSummary linking each field and sends nothing', async () => {
    const fetchMock = mockFetch(guestHandler(() => undefined));
    await renderAuth('/login');

    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    const summary = screen.getByRole('alert');
    expect(summary).toHaveAttribute('id', 'error-summary');
    expect(within(summary).getByText(ERROR_SUMMARY_TITLE)).toBeInTheDocument();
    expect(within(summary).getByRole('link', { name: AUTH_MESSAGES.emailRequired })).toHaveAttribute(
      'href',
      '#login-email',
    );
    expect(
      within(summary).getByRole('link', { name: AUTH_MESSAGES.passwordRequired }),
    ).toHaveAttribute('href', '#login-password');
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(getField('ایمیل')).toHaveAttribute('aria-invalid', 'true');
    expect(postsTo(fetchMock, '/api/auth/login')).toHaveLength(0);
  });

  it('maps server 422 field errors into the fields and the focused ErrorSummary', async () => {
    const fetchMock = mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          return errorResponse(422, 'VALIDATION_FAILED', 'ورودی‌ها معتبر نیستند.', {
            fields: [
              { field: 'email', message: 'ایمیل معتبر نیست.' },
              { field: 'password', message: 'رمز عبور باید حداقل ۸ نویسه و شامل حرف و رقم باشد.' },
            ],
          });
        }
        return undefined;
      }),
    );
    await renderAuth('/login');
    fillLogin('sara@campus.ac.ir', 'x');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    const summary = await screen.findByRole('alert');
    expect(summary).toHaveAttribute('id', 'error-summary');
    expect(within(summary).getByRole('link', { name: 'ایمیل معتبر نیست.' })).toHaveAttribute(
      'href',
      '#login-email',
    );
    expect(
      within(summary).getByRole('link', {
        name: 'رمز عبور باید حداقل ۸ نویسه و شامل حرف و رقم باشد.',
      }),
    ).toHaveAttribute('href', '#login-password');
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(document.getElementById('login-email-error')).toHaveTextContent('ایمیل معتبر نیست.');
    expect(document.getElementById('login-password-error')).toHaveTextContent(
      'رمز عبور باید حداقل ۸ نویسه و شامل حرف و رقم باشد.',
    );
    expect(postsTo(fetchMock, '/api/auth/login')).toHaveLength(1);
  });

  it('on 401 INVALID_CREDENTIALS shows a focused inline alert above the form', async () => {
    mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          return errorResponse(401, 'INVALID_CREDENTIALS', 'ایمیل یا رمز عبور درست نیست.');
        }
        return undefined;
      }),
    );
    await renderAuth('/login');
    fillLogin('sara@campus.ac.ir', 'wrong-pass-1');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveClass('auth-alert');
    expect(within(alert).getByText(INVALID_CREDENTIALS_MESSAGE)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.queryByText(ERROR_SUMMARY_TITLE)).not.toBeInTheDocument();
    expect(getField('ایمیل')).not.toHaveAttribute('aria-invalid', 'true');
    expect(getField('ایمیل')).toHaveValue('sara@campus.ac.ir');
  });

  it('on 429 shows the remaining minutes, disables submit and focuses the alert', async () => {
    mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          return errorResponse(429, 'RATE_LIMITED', 'تلاش‌های زیاد؛ کمی بعد دوباره امتحان کنید.', {
            details: { retryAfterSeconds: 120 },
          });
        }
        return undefined;
      }),
    );
    await renderAuth('/login');
    fillLogin('sara@campus.ac.ir', 'wrong-pass-1');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(rateLimitMessage(2)).toBe('تلاش‌های زیاد؛ ۲ دقیقه دیگر دوباره امتحان کنید');
    expect(within(alert).getByText(rateLimitMessage(2))).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL })).toBeDisabled();
  });

  it('keeps submit locked until Retry-After elapses, then allows a retry that succeeds', async () => {
    let attempts = 0;
    const fetchMock = mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          attempts += 1;
          if (attempts === 1) {
            return errorResponse(
              429,
              'RATE_LIMITED',
              'تلاش‌های زیاد؛ کمی بعد دوباره امتحان کنید.',
              {},
              { 'Retry-After': '1' },
            );
          }
          return json(authResponse(STUDENT));
        }
        return undefined;
      }),
    );
    const { router } = await renderAuth('/login');
    fillLogin('sara@campus.ac.ir', 'wrong-pass-1');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(rateLimitMessage(1))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL })).toBeDisabled();

    await waitFor(
      () => {
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL })).toBeEnabled();
      },
      { timeout: 4000 },
    );

    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'));
    expect(postsTo(fetchMock, '/api/auth/login')).toHaveLength(2);
  });

  it('shows an offline alert on network failure and recovers when the user retries', async () => {
    let attempts = 0;
    const fetchMock = mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          attempts += 1;
          if (attempts === 1) throw new TypeError('Failed to fetch');
          return json(authResponse(STUDENT));
        }
        return undefined;
      }),
    );
    const { router } = await renderAuth('/login');
    fillLogin('sara@campus.ac.ir', 'Secret123');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(NETWORK_ERROR_MESSAGE)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(postsTo(fetchMock, '/api/auth/login')).toHaveLength(1);

    fireEvent.click(within(alert).getByRole('button', { name: 'تلاش دوباره' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'));
    expect(postsTo(fetchMock, '/api/auth/login')).toHaveLength(2);
  });
});

describe('LoginPage — success and redirects (@R4, @R5, @R50, @R53)', () => {
  it('announces success, posts a normalized body and redirects to the sanitized next target', async () => {
    const fetchMock = mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          return json(authResponse(STUDENT));
        }
        return undefined;
      }),
    );
    const { router } = await renderAuth(EVENT_LOGIN_PATH);

    fillLogin('  Sara@Campus.ac.ir  ', 'Secret123');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/events/e-1'));
    expect(router.state.location.search).toBe('?seats=s-a-1');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(liveRegionText()).toBe(LOGIN_SUCCESS_MESSAGE);
    expect(postsTo(fetchMock, '/api/auth/login')).toEqual([
      { email: 'sara@campus.ac.ir', password: 'Secret123' },
    ]);
  });

  it.each([
    { role: 'student', user: STUDENT, destination: '/tickets' },
    { role: 'admin', user: ADMIN, destination: '/admin/events' },
  ])(
    'sends a $role without ?next to the role home ($destination)',
    async ({ user, destination }) => {
      mockFetch(
        guestHandler((url, init) => {
          if (url.pathname === '/api/auth/login' && init.method === 'POST') {
            return json(authResponse(user));
          }
          return undefined;
        }),
      );
      const { router } = await renderAuth('/login');
      fillLogin('sara@campus.ac.ir', 'Secret123');
      fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

      await waitFor(() => expect(router.state.location.pathname).toBe(destination));
      expect(router.state.location.search).toBe('');
    },
  );

  it.each([
    '//evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    '/login',
    '/register',
    '/register?next=/x',
    '/\\evil.com',
  ])('ignores an unsafe ?next=%s and falls back to the role home', async (unsafeNext) => {
    mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/login' && init.method === 'POST') {
          return json(authResponse(STUDENT));
        }
        return undefined;
      }),
    );
    const { router } = await renderAuth(`/login?next=${encodeURIComponent(unsafeNext)}`);
    fillLogin('sara@campus.ac.ir', 'Secret123');
    fireEvent.click(screen.getByRole('button', { name: LOGIN_SUBMIT_LABEL }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'));
    expect(router.state.location.search).toBe('');
    expect(postAuthDestination(unsafeNext, 'student')).toBe('/tickets');
  });

  it('redirects an already signed-in visitor immediately (replace) to the next target', async () => {
    mockFetch((url) => {
      if (url.pathname === '/api/auth/me') return json(authResponse(STUDENT));
      return undefined;
    });
    const { router } = await renderAuth(EVENT_LOGIN_PATH);

    await waitFor(() => expect(router.state.location.pathname).toBe('/events/e-1'));
    expect(router.state.location.search).toBe('?seats=s-a-1');
    expect(router.state.historyAction).toBe('REPLACE');
  });

  it('redirects an already signed-in admin away from /register to /admin/events', async () => {
    mockFetch((url) => {
      if (url.pathname === '/api/auth/me') return json(authResponse(ADMIN));
      return undefined;
    });
    const { router } = await renderAuth('/register');

    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/events'));
    expect(router.state.historyAction).toBe('REPLACE');
  });
});

// ---------------------------------------------------------------------------
// register — structure, validation, errors, success
// ---------------------------------------------------------------------------

describe('RegisterPage — layout and fields (@R1, @R2, @R5, @R53, @R54)', () => {
  it('renders name, email and password fields with hints, tabs preserving ?next and a notice', async () => {
    mockFetch(guestHandler(() => undefined));
    await renderAuth(EVENT_REGISTER_PATH);

    expect(screen.getByRole('heading', { level: 1, name: REGISTER_HEADING })).toBeInTheDocument();
    const notice = screen.getByText(AUTH_SESSION_EXPIRED_TITLE);
    expect(notice.closest('.alert')).toHaveAttribute('role', 'status');

    const tabs = screen.getByRole('navigation', { name: AUTH_TABS_LABEL });
    expect(within(tabs).getByRole('link', { name: 'ثبت‌نام' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(tabs).getByRole('link', { name: 'ورود' })).toHaveAttribute(
      'href',
      authHref('/login', EVENT_NEXT),
    );
    expect(within(tabs).getByRole('link', { name: 'ثبت‌نام' })).toHaveAttribute(
      'href',
      authHref('/register', EVENT_NEXT),
    );

    const name = getField('نام و نام خانوادگی');
    expect(name).toHaveAttribute('type', 'text');
    expect(name).toHaveAttribute('name', 'name');
    expect(name).toHaveAttribute('autocomplete', 'name');
    expect(name).toBeRequired();

    const email = getField('ایمیل');
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(email).toBeRequired();

    const password = getField('رمز عبور');
    expect(password).toHaveAttribute('type', 'password');
    expect(password).toHaveAttribute('name', 'password');
    expect(password).toHaveAttribute('autocomplete', 'new-password');
    expect(password).toBeRequired();
    expect(password).toHaveAccessibleDescription(PASSWORD_HINT);
    expect(screen.getByText(PASSWORD_HINT)).toHaveAttribute('id', 'register-password-hint');

    expect(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL })).toHaveAttribute(
      'type',
      'submit',
    );
    expect(screen.getByRole('link', { name: 'ورود به حساب' })).toHaveAttribute(
      'href',
      authHref('/login', EVENT_NEXT),
    );
  });

  it('validates name, email and password on submit/blur, focuses the summary and sends nothing', async () => {
    const fetchMock = mockFetch(guestHandler(() => undefined));
    await renderAuth('/register');

    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));

    const summary = screen.getByRole('alert');
    expect(summary).toHaveAttribute('id', 'error-summary');
    expect(within(summary).getByRole('link', { name: AUTH_MESSAGES.name })).toHaveAttribute(
      'href',
      '#register-name',
    );
    expect(
      within(summary).getByRole('link', { name: AUTH_MESSAGES.emailRequired }),
    ).toHaveAttribute('href', '#register-email');
    expect(within(summary).getByRole('link', { name: AUTH_MESSAGES.password })).toHaveAttribute(
      'href',
      '#register-password',
    );
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(document.getElementById('register-name-error')).toHaveTextContent(AUTH_MESSAGES.name);
    expect(postsTo(fetchMock, '/api/auth/register')).toHaveLength(0);

    const name = getField('نام و نام خانوادگی');
    const email = getField('ایمیل');
    const password = getField('رمز عبور');

    fireEvent.change(name, { target: { value: 'س' } });
    fireEvent.blur(name);
    expect(document.getElementById('register-name-error')).toHaveTextContent(AUTH_MESSAGES.name);
    fireEvent.change(name, { target: { value: 'سارا محمدی' } });
    expect(name).not.toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(email, { target: { value: 'sara@campus.ac.ir' } });
    fireEvent.change(password, { target: { value: 'abcdefgh' } });
    fireEvent.blur(password);
    expect(document.getElementById('register-password-error')).toHaveTextContent(
      AUTH_MESSAGES.password,
    );

    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));
    const retrySummary = await screen.findByRole('alert');
    expect(
      within(retrySummary).getByRole('link', { name: AUTH_MESSAGES.password }),
    ).toBeInTheDocument();
    expect(
      within(retrySummary).queryByRole('link', { name: AUTH_MESSAGES.name }),
    ).not.toBeInTheDocument();
    expect(postsTo(fetchMock, '/api/auth/register')).toHaveLength(0);
  });

  it('on 409 EMAIL_TAKEN shows a focused alert with a login link that keeps ?next', async () => {
    mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/register' && init.method === 'POST') {
          return errorResponse(409, 'EMAIL_TAKEN', 'این ایمیل قبلاً ثبت شده است.');
        }
        return undefined;
      }),
    );
    await renderAuth(EVENT_REGISTER_PATH);
    fillRegister('سارا محمدی', 'sara@campus.ac.ir', 'Ticket123');
    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(EMAIL_TAKEN_MESSAGE)).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(within(alert).getByRole('link', { name: 'ورود به حساب' })).toHaveAttribute(
      'href',
      authHref('/login', EVENT_NEXT),
    );
  });

  it('on 429 shows the remaining minutes, disables submit and focuses the alert', async () => {
    mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/register' && init.method === 'POST') {
          return errorResponse(429, 'RATE_LIMITED', 'تلاش‌های زیاد؛ کمی بعد دوباره امتحان کنید.', {
            details: { retryAfterSeconds: 120 },
          });
        }
        return undefined;
      }),
    );
    await renderAuth(EVENT_REGISTER_PATH);
    fillRegister('سارا محمدی', 'sara@campus.ac.ir', 'Ticket123');
    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveClass('auth-alert');
    expect(within(alert).getByText(RATE_LIMIT_TITLE)).toBeInTheDocument();
    expect(rateLimitMessage(2)).toBe('تلاش‌های زیاد؛ ۲ دقیقه دیگر دوباره امتحان کنید');
    expect(within(alert).getByText(rateLimitMessage(2))).toBeInTheDocument();
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL })).toBeDisabled();
    expect(screen.queryByText(ERROR_SUMMARY_TITLE)).not.toBeInTheDocument();
  });

  it('keeps register submit locked until Retry-After elapses, then allows a retry that succeeds', async () => {
    let attempts = 0;
    const fetchMock = mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/register' && init.method === 'POST') {
          attempts += 1;
          if (attempts === 1) {
            return errorResponse(
              429,
              'RATE_LIMITED',
              'تلاش‌های زیاد؛ کمی بعد دوباره امتحان کنید.',
              {},
              { 'Retry-After': '1' },
            );
          }
          return json(authResponse(STUDENT), 201);
        }
        return undefined;
      }),
    );
    const { router } = await renderAuth('/register');
    fillRegister('سارا محمدی', 'sara@campus.ac.ir', 'Ticket123');
    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(rateLimitMessage(1))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL })).toBeDisabled();

    // Clicking while locked must not fire another request.
    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));
    expect(postsTo(fetchMock, '/api/auth/register')).toHaveLength(1);

    await waitFor(
      () => {
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL })).toBeEnabled();
      },
      { timeout: 4000 },
    );

    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'));
    expect(postsTo(fetchMock, '/api/auth/register')).toHaveLength(2);
  });

  it('announces account creation, posts a trimmed payload and redirects to the next target', async () => {
    const fetchMock = mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/register' && init.method === 'POST') {
          return json(authResponse(STUDENT), 201);
        }
        return undefined;
      }),
    );
    const { router } = await renderAuth(EVENT_REGISTER_PATH);

    fillRegister('  سارا محمدی  ', ' Sara@Campus.ac.ir ', 'Ticket123');
    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/events/e-1'));
    expect(router.state.location.search).toBe('?seats=s-a-1');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(liveRegionText()).toBe(REGISTER_SUCCESS_MESSAGE);
    expect(postsTo(fetchMock, '/api/auth/register')).toEqual([
      { name: 'سارا محمدی', email: 'sara@campus.ac.ir', password: 'Ticket123' },
    ]);
  });

  it('sends a new student without ?next to /tickets and shows busy state while pending', async () => {
    let resolveRegister!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      resolveRegister = resolve;
    });
    mockFetch(
      guestHandler((url, init) => {
        if (url.pathname === '/api/auth/register' && init.method === 'POST') return pending;
        return undefined;
      }),
    );
    const { router } = await renderAuth('/register');
    fillRegister('سارا محمدی', 'sara@campus.ac.ir', 'Ticket123');
    fireEvent.click(screen.getByRole('button', { name: REGISTER_SUBMIT_LABEL }));

    const busy = await screen.findByRole('button', { name: 'در حال ثبت‌نام…' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');

    resolveRegister(json(authResponse(STUDENT), 201));
    await waitFor(() => expect(router.state.location.pathname).toBe('/tickets'));
    expect(router.state.location.search).toBe('');
  });
});
