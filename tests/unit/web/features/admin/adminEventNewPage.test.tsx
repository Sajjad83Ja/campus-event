// @vitest-environment jsdom
// @R38 @R50 @R51 @R53 @R56 — admin create event (/admin/events/new): live seat-count preview
// with inline range warning, client validation (ErrorSummary focus + aria-invalid), Persian
// digits normalized, Jalali date + Tehran time → exact ISO UTC in the create payload (only
// schema keys), 422 fields mapped back to inputs, server errors as a form alert, 201 navigates
// to /admin/events with a success toast, and the static h1 in every state (incl. 404).
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminEventNewPage, {
  ADMIN_NEW_EVENT_TITLE,
} from '../../../../../src/web/src/features/admin/AdminEventNewPage';
import AdminEventsPage from '../../../../../src/web/src/features/admin/AdminEventsPage';
import { isoToJalaliInputs } from '../../../../../src/web/src/features/admin/schedule';
import { newEventSuccessMessage } from '../../../../../src/web/src/features/admin/labels';
import {
  EVENT_ID_A,
  PINNED_NOW_ISO,
  bodyOf,
  callsTo,
  deferred,
  errorResponse,
  eventsResponse,
  firstOf,
  getField,
  json,
  makeAdminEvent,
  mockApi,
  renderRoutes,
} from './_helpers';

const ROUTES = [
  { path: '/', element: <div data-testid="home-stub" /> },
  { path: '/admin/events', element: <AdminEventsPage /> },
  { path: '/admin/events/new', element: <AdminEventNewPage /> },
  { path: '/admin/reservations', element: <div data-testid="reservations-stub" /> },
];

const VALID_FORM = {
  title: 'همایش سالانه هوش مصنوعی',
  description: 'برنامه کامل همایش و سخنرانان.',
  venue: 'تالار اجتماعات دانشگاه',
  startDate: '۱۴۰۵/۱۰/۱۲',
  startTime: '۱۹:۰۰',
  endDate: '۱۴۰۵/۱۰/۱۲',
  endTime: '۲۱:۳۰',
  priceToman: '۱۲۰۰۰۰',
  rows: '۱۲',
  seatsPerRow: '۱۰',
};

const INPUT_LABELS = {
  title: 'عنوان رویداد',
  description: 'توضیحات',
  venue: 'محل برگزاری',
  startDate: 'تاریخ شروع (شمسی)',
  startTime: 'ساعت شروع',
  endDate: 'تاریخ پایان (شمسی)',
  endTime: 'ساعت پایان',
  priceToman: 'قیمت هر صندلی (تومان)',
  rows: 'تعداد ردیف‌ها',
  seatsPerRow: 'صندلی در هر ردیف',
} as const;

function fillForm(values: Partial<Record<keyof typeof INPUT_LABELS, string>>) {
  for (const [key, value] of Object.entries(values) as Array<[keyof typeof INPUT_LABELS, string]>) {
    fireEvent.change(getField(INPUT_LABELS[key]), { target: { value } });
  }
}

function submit() {
  fireEvent.click(screen.getByRole('button', { name: 'ثبت رویداد' }));
}

beforeEach(() => {
  // Pin only Date so the fixed «future» Jalali dates stay in the future whatever the real clock
  // says; real timers remain in place for waitFor.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(PINNED_NOW_ISO));
  window.scrollTo = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('admin new event — static shell + seat preview (@R38 @R50)', () => {
  it('renders the static h1 immediately, even when every API call 404s', () => {
    mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/events/new']);

    expect(screen.getByRole('heading', { level: 1, name: ADMIN_NEW_EVENT_TITLE })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'بخش‌های پنل مدیریت' });
    expect(within(nav).getByRole('link', { name: 'رویدادها' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ثبت رویداد' })).toBeInTheDocument();
    expect(getField(INPUT_LABELS.title)).toBeInTheDocument();
  });

  it('shows a live seat-count preview in Persian digits and an inline warning when out of range', () => {
    mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/events/new']);

    expect(
      screen.getByText(
        'با واردکردن تعداد ردیف‌ها و صندلی هر ردیف، ظرفیت کل اینجا نمایش داده می‌شود.',
      ),
    ).toBeInTheDocument();

    fillForm({ rows: '۱۲', seatsPerRow: '۱۰' });
    const preview = screen.getByText('۱۲ ردیف × ۱۰ صندلی = ۱۲۰ صندلی');
    expect(preview).toBeInTheDocument();
    expect(preview).toHaveAttribute('role', 'status');
    expect(screen.queryByText(/تعداد کل صندلی‌ها باید بین/)).not.toBeInTheDocument();

    // Latin digits typed into the seats field update the preview too.
    fillForm({ seatsPerRow: '20' });
    expect(screen.getByText('۱۲ ردیف × ۲۰ صندلی = ۲۴۰ صندلی')).toBeInTheDocument();

    // 50 × 20 = 1000 seats → out of 1–500: preview keeps the formula and shows a warning.
    fillForm({ rows: '۵۰' });
    expect(screen.getByText('۵۰ ردیف × ۲۰ صندلی = ۱۰۰۰ صندلی')).toBeInTheDocument();
    expect(
      screen.getByText(
        'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد و هر ردیف بین ۱ تا ۵۰۰ صندلی داشته باشد.',
      ),
    ).toBeInTheDocument();

    // Zero rows is also out of range.
    fillForm({ rows: '۰', seatsPerRow: '۱۰' });
    expect(
      screen.getByText(
        'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد و هر ردیف بین ۱ تا ۵۰۰ صندلی داشته باشد.',
      ),
    ).toBeInTheDocument();
  });
});

describe('admin new event — client validation (@R38 @R53)', () => {
  it('blocks an empty submit, shows the ErrorSummary focused with links to invalid fields', () => {
    const fetchMock = mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/events/new']);

    submit();

    const summary = document.getElementById('error-summary');
    expect(summary).not.toBeNull();
    expect(summary).toHaveAttribute('role', 'alert');
    expect(summary).toHaveFocus();

    // Summary links point at the invalid inputs.
    const links = within(summary as HTMLElement).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      expect.arrayContaining([
        '#event-title',
        '#event-description',
        '#event-venue',
        '#event-start-date',
        '#event-start-time',
        '#event-end-date',
        '#event-end-time',
        '#event-price',
        '#event-rows',
        '#event-seats-per-row',
      ]),
    );

    // aria-invalid + aria-describedby on the fields.
    const title = getField(INPUT_LABELS.title);
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title.getAttribute('aria-describedby') ?? '').not.toBe('');
    expect(getField(INPUT_LABELS.seatsPerRow)).toHaveAttribute('aria-invalid', 'true');
    expect(getField(INPUT_LABELS.description)).toHaveAttribute('aria-invalid', 'true');

    // No request was sent.
    expect(callsTo(fetchMock, 'POST', '/api/admin/events')).toHaveLength(0);
  });

  it('rejects end at or before start (attached to the end date field)', () => {
    mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/events/new']);

    fillForm({ ...VALID_FORM, endDate: '۱۴۰۵/۱۰/۱۱', endTime: '۲۳:۰۰' });
    submit();

    const summary = document.getElementById('error-summary') as HTMLElement;
    expect(within(summary).getByRole('link', { name: 'زمان پایان باید بعد از زمان شروع باشد.' })).toHaveAttribute(
      'href',
      '#event-end-date',
    );
    // Also rendered inline as the field error.
    expect(screen.getAllByText('زمان پایان باید بعد از زمان شروع باشد.').length).toBeGreaterThanOrEqual(2);
    expect(getField(INPUT_LABELS.endDate)).toHaveAttribute('aria-invalid', 'true');
    expect(getField(INPUT_LABELS.startDate)).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('rejects a total seat count above 500 on seatsPerRow (server parity)', () => {
    mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/events/new']);

    fillForm({ ...VALID_FORM, rows: '۵۰', seatsPerRow: '۲۰' });
    submit();

    const summary = document.getElementById('error-summary') as HTMLElement;
    expect(within(summary).getByRole('link', { name: 'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد.' })).toHaveAttribute(
      'href',
      '#event-seats-per-row',
    );
    expect(getField(INPUT_LABELS.seatsPerRow)).toHaveAttribute('aria-invalid', 'true');
    expect(getField(INPUT_LABELS.rows)).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('rejects publishing an event whose start is in the past', () => {
    mockApi(() => undefined);
    renderRoutes(ROUTES, ['/admin/events/new']);

    // 1–2 Farvardin 1400 (March 2021) is always in the past.
    fillForm({ ...VALID_FORM, startDate: '۱۴۰۰/۰۱/۰۱', startTime: '۱۹:۰۰', endDate: '۱۴۰۰/۰۱/۰۲', endTime: '۲۱:۰۰' });
    fireEvent.click(screen.getByRole('radio', { name: /منتشرشده/ }));
    submit();

    const summary = document.getElementById('error-summary') as HTMLElement;
    expect(within(summary).getByRole('link', { name: 'زمان شروع باید در آینده باشد.' })).toHaveAttribute(
      'href',
      '#event-start-date',
    );
    expect(getField(INPUT_LABELS.startDate)).toHaveAttribute('aria-invalid', 'true');

    // The same schedule as a draft is accepted by the client validator (no future rule).
    fireEvent.click(screen.getByRole('radio', { name: /پیش‌نویس/ }));
    fireEvent.change(getField(INPUT_LABELS.title), { target: { value: 'x' } });
    submit();
    expect(screen.queryAllByText('زمان شروع باید در آینده باشد.')).toHaveLength(0);
    expect(screen.getAllByText('عنوان باید بین ۳ تا ۱۲۰ نویسه باشد.').length).toBeGreaterThanOrEqual(1);
  });
});

describe('admin new event — submit payload + success (@R38 @R50 @R51)', () => {
  it('POSTs exactly the EventCreateRequest keys with ISO UTC instants converted from Tehran time', async () => {
    const created = makeAdminEvent({ id: EVENT_ID_A, status: 'draft' });
    const pending = deferred<Response>();
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'POST') return pending.promise;
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([created]));
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events/new']);
    // Title typed with surrounding spaces is trimmed before sending.
    fillForm({ ...VALID_FORM, title: '  همایش سالانه هوش مصنوعی  ' });

    submit();

    // Pending state: button disabled + busy label, inputs disabled.
    const busy = await screen.findByRole('button', { name: 'در حال ذخیره…' });
    expect(busy).toBeDisabled();
    expect(getField(INPUT_LABELS.title)).toBeDisabled();

    const posts = callsTo(fetchMock, 'POST', '/api/admin/events');
    expect(posts).toHaveLength(1);
    const body = bodyOf(firstOf(posts, 'POST call'));
    expect(body).toEqual({
      title: 'همایش سالانه هوش مصنوعی',
      description: 'برنامه کامل همایش و سخنرانان.',
      venue: 'تالار اجتماعات دانشگاه',
      // 19:00–21:30 Asia/Tehran (+03:30) on Saturday 12 Dey 1405.
      startAt: '2027-01-02T15:30:00.000Z',
      endAt: '2027-01-02T18:00:00.000Z',
      priceToman: 120_000,
      status: 'draft',
      rows: 12,
      seatsPerRow: 10,
    });
    expect(Object.keys(body).sort()).toEqual(
      ['title', 'description', 'venue', 'startAt', 'endAt', 'priceToman', 'status', 'rows', 'seatsPerRow'].sort(),
    );

    pending.resolve(json(created, 201));
    expect(await screen.findByRole('table', { name: 'فهرست رویدادها' })).toBeInTheDocument();
  });

  it('navigates to /admin/events with a success toast after 201 and invalidates the lists', async () => {
    const created = makeAdminEvent({ id: EVENT_ID_A, title: 'کارگاه عکاسی نجومی', status: 'published' });
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'POST') return json(created, 201);
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([created]));
      return undefined;
    });

    // Use a real «future» schedule relative to the test clock, converted through the helper.
    const future = new Date(Date.now() + 400 * 86_400_000);
    future.setUTCSeconds(0, 0);
    const futureIso = future.toISOString();
    const jalali = isoToJalaliInputs(futureIso)!;
    const endIso = new Date(Date.parse(futureIso) + 2 * 3_600_000).toISOString();
    const endJalali = isoToJalaliInputs(endIso)!;

    const { router } = renderRoutes(ROUTES, ['/admin/events/new']);
    fillForm({
      ...VALID_FORM,
      title: 'کارگاه عکاسی نجومی',
      startDate: jalali.date,
      startTime: jalali.time,
      endDate: endJalali.date,
      endTime: endJalali.time,
    });
    fireEvent.click(screen.getByRole('radio', { name: /منتشرشده/ }));
    submit();

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/admin/events');
    });

    const posts = callsTo(fetchMock, 'POST', '/api/admin/events');
    expect(posts).toHaveLength(1);
    const body = bodyOf(firstOf(posts, 'POST call'));
    expect(body.status).toBe('published');
    expect(body.startAt).toBe(futureIso);
    expect(body.endAt).toBe(endIso);
    expect(body.priceToman).toBe(120_000);

    // The events list is fetched fresh on /admin/events and the flash toast is shown.
    expect(await screen.findByRole('table', { name: 'فهرست رویدادها' })).toBeInTheDocument();
    expect(
      await screen.findByText(newEventSuccessMessage('کارگاه عکاسی نجومی')),
    ).toBeInTheDocument();
    expect(callsTo(fetchMock, 'GET', '/api/admin/events').length).toBeGreaterThanOrEqual(1);
  });
});

describe('admin new event — server errors (@R38 @R53)', () => {
  it('maps 422 field errors back to the inputs, shows the ErrorSummary and focuses it', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'POST') {
        return errorResponse(422, 'VALIDATION_FAILED', 'داده‌های ورودی نامعتبر است.', {
          fields: [
            { field: 'startAt', message: 'زمان شروع باید در آینده باشد.' },
            { field: 'title', message: 'عنوان تکراری است.' },
          ],
        });
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events/new']);
    fillForm(VALID_FORM);
    submit();

    await waitFor(() => {
      expect(document.getElementById('error-summary')).not.toBeNull();
    });
    const summary = document.getElementById('error-summary') as HTMLElement;
    expect(summary).toHaveFocus();
    expect(within(summary).getByRole('link', { name: 'عنوان تکراری است.' })).toHaveAttribute(
      'href',
      '#event-title',
    );
    expect(within(summary).getByRole('link', { name: 'زمان شروع باید در آینده باشد.' })).toHaveAttribute(
      'href',
      '#event-start-date',
    );
    expect(getField(INPUT_LABELS.startDate)).toHaveAttribute('aria-invalid', 'true');
    expect(getField(INPUT_LABELS.title)).toHaveAttribute('aria-invalid', 'true');
    // No form-level alert for purely field-level 422s.
    expect(screen.queryByText('رویداد ثبت نشد')).not.toBeInTheDocument();
    expect(callsTo(fetchMock, 'POST', '/api/admin/events')).toHaveLength(1);
  });

  it('shows a form-level alert (role=alert) for 500 and keeps the typed values', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'POST') {
        return errorResponse(500, 'INTERNAL_ERROR', 'خطای داخلی سرور');
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events/new']);
    fillForm(VALID_FORM);
    submit();

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('رویداد ثبت نشد')).toBeInTheDocument();
    expect(within(alert).getByText('ثبت رویداد انجام نشد. دوباره تلاش کنید.')).toBeInTheDocument();
    expect(getField(INPUT_LABELS.title)).toHaveValue(VALID_FORM.title);
    expect(screen.getByRole('button', { name: 'ثبت رویداد' })).toBeEnabled();
    // Stayed on the create page.
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_NEW_EVENT_TITLE })).toBeInTheDocument();
  });

  it('shows the server message for a 400 error as a form-level alert', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'POST') {
        return errorResponse(400, 'BAD_REQUEST', 'درخواست نامعتبر است.');
      }
      return undefined;
    });

    renderRoutes(ROUTES, ['/admin/events/new']);
    fillForm(VALID_FORM);
    submit();

    expect(await screen.findByText('درخواست نامعتبر است.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_NEW_EVENT_TITLE })).toBeInTheDocument();
  });
});
