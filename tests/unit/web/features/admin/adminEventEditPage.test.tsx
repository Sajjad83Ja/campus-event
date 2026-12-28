// @vitest-environment jsdom
// @R39 @R50 @R51 @R53 @R56 — admin edit event (/admin/events/:id/edit): finds the event by
// walking the admin list (pageSize 50), prefills Jalali date + Tehran time + Persian-digit price,
// shows the read-only layout formula + seat stats, appends rows (addRows, merged total ≤ 500),
// PATCHes only changed fields (no rows/seatsPerRow keys), disables save when unchanged, maps
// 422 fields and handles 409 SEAT_IN_USE / 409 EVENT_CANCELLED / 404, shows cancelled events
// read-only, and renders the static h1 in every state (loading, error, not found, 404 API).
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AdminEventEditPage, {
  ADMIN_EDIT_EVENT_TITLE,
} from '../../../../../src/web/src/features/admin/AdminEventEditPage';
import {
  CANCELLED_EVENT_TITLE,
  CANCELLED_STATUS_LOCKED_NOTE,
  EVENT_CANCELLED_MESSAGE,
  EVENT_CANCELLED_TITLE,
  EVENT_FORM_TEXT,
  EVENT_STATUS_LABELS,
  SEAT_IN_USE_MESSAGE,
  SEAT_IN_USE_TITLE,
} from '../../../../../src/web/src/features/admin/labels';
import {
  EVENT_ID_A,
  EVENT_ID_B,
  PINNED_NOW_ISO,
  bodyOf,
  callsTo,
  deferred,
  errorResponse,
  eventsResponse,
  firstOf,
  getField,
  json,
  lastOf,
  makeAdminEvent,
  mockApi,
  renderRoutes,
} from './_helpers';
import type { AdminEventRow } from '../../../../../src/web/src/api/types.gen';

const ROUTES = [
  { path: '/', element: <div data-testid="home-stub" /> },
  { path: '/admin/events', element: <div data-testid="events-stub" /> },
  { path: '/admin/events/:id/edit', element: <AdminEventEditPage /> },
  { path: '/admin/reservations', element: <div data-testid="reservations-stub" /> },
];

const EDIT_PATH = `/admin/events/${EVENT_ID_A}/edit`;

const EVENT = makeAdminEvent({
  id: EVENT_ID_A,
  title: 'همایش سالانه هوش مصنوعی',
  description: 'برنامه کامل همایش و سخنرانان.',
  venue: 'تالار اجتماعات دانشگاه',
  status: 'published',
  startAt: '2027-01-02T15:30:00.000Z', // 19:00 Tehran, Saturday 12 Dey 1405
  endAt: '2027-01-02T18:00:00.000Z', // 21:30 Tehran
  priceToman: 120_000,
  rows: 12,
  seatsPerRow: 10,
  totalSeats: 120,
  heldSeats: 4,
  soldSeats: 48,
  availableSeats: 68,
  simulatedRevenueToman: 5_760_000,
});

const LABELS = {
  title: 'عنوان رویداد',
  description: 'توضیحات',
  venue: 'محل برگزاری',
  startDate: 'تاریخ شروع (شمسی)',
  startTime: 'ساعت شروع',
  endDate: 'تاریخ پایان (شمسی)',
  endTime: 'ساعت پایان',
  priceToman: 'قیمت هر صندلی (تومان)',
  addRows: 'افزودن ردیف جدید',
} as const;

const PATCH_PATH = `/api/admin/events/${EVENT_ID_A}`;

beforeEach(() => {
  // Pin only Date so FUTURE_* stays in the future whatever the real clock says; real timers
  // remain in place for waitFor.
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

describe('admin edit event — loading + prefill (@R39 @R50 @R51)', () => {
  it('keeps the static h1 while loading and finds the event across admin list pages', async () => {
    const pending = deferred<Response>();
    const firstPageItems = Array.from({ length: 50 }, (_, index) =>
      makeAdminEvent({ id: `other-${index}`, title: `رویداد دیگر ${index}` }),
    );
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        const page = Number(url.searchParams.get('page') ?? '1');
        if (page === 1) return pending.promise;
        if (page === 2) return json(eventsResponse([EVENT], { page: 2, pageSize: 50, total: 51, totalPages: 2 }));
        return undefined;
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EDIT_EVENT_TITLE })).toBeInTheDocument();
    expect(screen.getByText('در حال بارگذاری رویداد…')).toBeInTheDocument();

    pending.resolve(json(eventsResponse(firstPageItems, { page: 1, pageSize: 50, total: 51, totalPages: 2 })));

    // Prefilled values: Persian-digit Jalali date/time/price, published radio checked.
    await waitFor(() => {
      expect(getField(LABELS.title)).toHaveValue('همایش سالانه هوش مصنوعی');
    });
    expect(getField(LABELS.description)).toHaveValue('برنامه کامل همایش و سخنرانان.');
    expect(getField(LABELS.venue)).toHaveValue('تالار اجتماعات دانشگاه');
    expect(getField(LABELS.startDate)).toHaveValue('۱۴۰۵/۱۰/۱۲');
    expect(getField(LABELS.startTime)).toHaveValue('۱۹:۰۰');
    expect(getField(LABELS.endDate)).toHaveValue('۱۴۰۵/۱۰/۱۲');
    expect(getField(LABELS.endTime)).toHaveValue('۲۱:۳۰');
    expect(getField(LABELS.priceToman)).toHaveValue('۱۲۰۰۰۰');
    expect(screen.getByRole('radio', { name: /منتشرشده/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /پیش‌نویس/ })).not.toBeChecked();

    // The lookup walks the list with pageSize 50.
    const listCalls = callsTo(fetchMock, 'GET', '/api/admin/events');
    expect(listCalls.length).toBe(2);
    expect(firstOf(listCalls).url.searchParams.get('page')).toBe('1');
    expect(firstOf(listCalls).url.searchParams.get('pageSize')).toBe('50');
    expect(lastOf(listCalls).url.searchParams.get('page')).toBe('2');
    expect(lastOf(listCalls).url.searchParams.get('pageSize')).toBe('50');

    // Read-only layout formula + seat stats in Persian digits.
    expect(screen.getByText('۱۲ ردیف × ۱۰ صندلی = ۱۲۰ صندلی')).toBeInTheDocument();
    const stats = screen.getByText('ظرفیت کل').closest('dl') as HTMLElement;
    expect(within(stats).getByText('ظرفیت کل').nextElementSibling).toHaveTextContent('۱۲۰');
    expect(within(stats).getByText('رزرو موقت').nextElementSibling).toHaveTextContent('۴');
    expect(within(stats).getByText('فروخته‌شده').nextElementSibling).toHaveTextContent('۴۸');
    expect(within(stats).getByText('آزاد').nextElementSibling).toHaveTextContent('۶۸');
    expect(screen.getByText('۵٬۷۶۰٬۰۰۰ تومان')).toBeInTheDocument();

    // Default addRows is empty (meaning 0) and save is disabled because nothing changed.
    expect(getField(LABELS.addRows)).toHaveValue('');
    expect(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit })).toBeDisabled();
    expect(screen.getByText(EVENT_FORM_TEXT.editNoChanges)).toBeInTheDocument();
  });

  it('shows a not-found state with a back link when the event is absent from every page', async () => {
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([makeAdminEvent({ id: EVENT_ID_B, title: 'رویداد دیگر' })]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    expect(await screen.findByText('رویداد پیدا نشد')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EDIT_EVENT_TITLE })).toBeInTheDocument();
    const backLinks = screen.getAllByRole('link', { name: 'بازگشت به فهرست رویدادها' });
    expect(backLinks.some((link) => link.getAttribute('href') === '/admin/events')).toBe(true);
    expect(screen.queryByRole('button', { name: EVENT_FORM_TEXT.submitEdit })).not.toBeInTheDocument();
  });

  it('renders the static h1 and a not-found state when every API call 404s', async () => {
    mockApi(() => undefined); // 404 NOT_FOUND everywhere
    renderRoutes(ROUTES, ['/admin/events/e-9/edit']);
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EDIT_EVENT_TITLE })).toBeInTheDocument();
    expect(await screen.findByText('رویداد پیدا نشد')).toBeInTheDocument();
  });

  it('shows an error state with retry for non-404 failures', async () => {
    let fail = true;
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        if (fail) return errorResponse(403, 'FORBIDDEN', 'دسترسی مجاز نیست.');
        return json(eventsResponse([EVENT]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    expect(await screen.findByText('اطلاعات رویداد دریافت نشد')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EDIT_EVENT_TITLE })).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'تلاش دوباره' }));
    expect(await screen.findByDisplayValue('همایش سالانه هوش مصنوعی')).toBeInTheDocument();
  });
});

describe('admin edit event — diff-only PATCH (@R39 @R50)', () => {
  it('enables save only after a change, PATCHes only the changed field and stays with refreshed values', async () => {
    let current: AdminEventRow = EVENT;
    const pending = deferred<Response>();
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([current]));
      if (url.pathname === PATCH_PATH && method === 'PATCH') return pending.promise;
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    const titleInput = await screen.findByDisplayValue('همایش سالانه هوش مصنوعی');
    const save = screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit });
    expect(save).toBeDisabled();

    fireEvent.change(titleInput, { target: { value: 'همایش بین‌المللی هوش مصنوعی' } });
    expect(save).toBeEnabled();

    fireEvent.click(save);

    await waitFor(() => {
      expect(callsTo(fetchMock, 'PATCH', PATCH_PATH)).toHaveLength(1);
    });
    const patchCall = firstOf(callsTo(fetchMock, 'PATCH', PATCH_PATH), 'PATCH call');
    const body = bodyOf(patchCall);
    expect(body).toEqual({ title: 'همایش بین‌المللی هوش مصنوعی' });
    expect(Object.keys(body)).not.toContain('rows');
    expect(Object.keys(body)).not.toContain('seatsPerRow');
    expect(Object.keys(body)).not.toContain('addRows');

    // Pending: save button disabled with busy label.
    expect(await screen.findByRole('button', { name: 'در حال ذخیره…' })).toBeDisabled();

    current = { ...EVENT, title: 'همایش بین‌المللی هوش مصنوعی' };
    pending.resolve(json(current));

    // Stays on the edit page with a status success alert and a new baseline.
    const saved = await screen.findByText(EVENT_FORM_TEXT.editSaved);
    expect(saved.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByText(EVENT_FORM_TEXT.editSavedHint)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ADMIN_EDIT_EVENT_TITLE })).toBeInTheDocument();
    expect(getField(LABELS.title)).toHaveValue('همایش بین‌المللی هوش مصنوعی');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit })).toBeDisabled();
    });
    // Lists were invalidated → the list query is refetched.
    await waitFor(() => {
      expect(callsTo(fetchMock, 'GET', '/api/admin/events').length).toBeGreaterThanOrEqual(2);
    });
  });

  it('sends addRows only when > 0 together with other changed fields, and previews the merged layout', async () => {
    const fetchMock = mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT]));
      if (url.pathname === PATCH_PATH && method === 'PATCH') {
        return json({ ...EVENT, title: 'عنوان تازه', priceToman: 150_000, rows: 17, totalSeats: 170, availableSeats: 118 });
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    const titleInput = await screen.findByDisplayValue('همایش سالانه هوش مصنوعی');

    // Zero / empty addRows does not make the form dirty.
    fireEvent.change(getField(LABELS.addRows), { target: { value: '۰' } });
    expect(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit })).toBeDisabled();
    expect(screen.queryByText('چیدمان پس از افزودن')).not.toBeInTheDocument();

    fireEvent.change(titleInput, { target: { value: 'عنوان تازه' } });
    fireEvent.change(getField(LABELS.priceToman), { target: { value: '۱۵۰۰۰۰' } });
    fireEvent.change(getField(LABELS.addRows), { target: { value: '۵' } });

    // Live merged preview: (12 + 5) × 10 = 170 seats.
    expect(screen.getByText('چیدمان پس از افزودن')).toBeInTheDocument();
    expect(screen.getByText('۱۷ ردیف × ۱۰ صندلی = ۱۷۰ صندلی')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    await waitFor(() => {
      expect(callsTo(fetchMock, 'PATCH', PATCH_PATH)).toHaveLength(1);
    });
    const body = bodyOf(firstOf(callsTo(fetchMock, 'PATCH', PATCH_PATH), 'PATCH call'));
    expect(body).toEqual({ title: 'عنوان تازه', priceToman: 150_000, addRows: 5 });
    expect(Object.keys(body).sort()).toEqual(['addRows', 'priceToman', 'title']);

    // Refreshed read-only layout after the server response.
    expect(await screen.findByText('۱۷ ردیف × ۱۰ صندلی = ۱۷۰ صندلی')).toBeInTheDocument();
  });

  it('validates merged schedule order and the 500-seat cap client-side without sending a PATCH', async () => {
    const fetchMock = mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([EVENT]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    await screen.findByDisplayValue('همایش سالانه هوش مصنوعی');

    // 12 + 39 = 51 rows × 10 = 510 seats → over the 500 cap.
    fireEvent.change(getField(LABELS.addRows), { target: { value: '۳۹' } });
    expect(
      screen.getByText('تعداد کل صندلی‌ها پس از افزودن نباید از ۵۰۰ بیشتر شود.'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    const summary = document.getElementById('error-summary') as HTMLElement;
    expect(summary).not.toBeNull();
    expect(summary).toHaveFocus();
    expect(
      within(summary).getByRole('link', { name: 'تعداد کل صندلی‌ها پس از افزودن نباید از ۵۰۰ بیشتر شود.' }),
    ).toHaveAttribute('href', '#event-add-rows');
    expect(getField(LABELS.addRows)).toHaveAttribute('aria-invalid', 'true');
    expect(callsTo(fetchMock, 'PATCH', PATCH_PATH)).toHaveLength(0);

    // Now make the end time earlier than the start → end-order error on the end date.
    fireEvent.change(getField(LABELS.addRows), { target: { value: '' } });
    fireEvent.change(getField(LABELS.endTime), { target: { value: '۱۸:۰۰' } });
    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    const summary2 = document.getElementById('error-summary') as HTMLElement;
    expect(within(summary2).getByRole('link', { name: 'زمان پایان باید بعد از زمان شروع باشد.' })).toHaveAttribute(
      'href',
      '#event-end-date',
    );
    expect(getField(LABELS.endDate)).toHaveAttribute('aria-invalid', 'true');
    expect(callsTo(fetchMock, 'PATCH', PATCH_PATH)).toHaveLength(0);
  });
});

describe('admin edit event — server errors (@R39 @R53)', () => {
  async function renderAndChangeTitle() {
    renderRoutes(ROUTES, [EDIT_PATH]);
    const titleInput = await screen.findByDisplayValue('همایش سالانه هوش مصنوعی');
    fireEvent.change(titleInput, { target: { value: 'عنوان تازه همایش' } });
    return titleInput;
  }

  it('shows the SEAT_IN_USE alert on 409', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT]));
      if (url.pathname === PATCH_PATH && method === 'PATCH') {
        return errorResponse(409, 'SEAT_IN_USE', 'صندلی فروخته‌شده یا رزروشده قابل حذف نیست.');
      }
      return undefined;
    });

    await renderAndChangeTitle();
    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(SEAT_IN_USE_TITLE)).toBeInTheDocument();
    expect(within(alert).getByText(SEAT_IN_USE_MESSAGE)).toBeInTheDocument();
    // Still on the edit page with the typed value preserved.
    expect(getField(LABELS.title)).toHaveValue('عنوان تازه همایش');
    expect(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit })).toBeEnabled();
  });

  it('shows the EVENT_CANCELLED alert with a link back to /admin/events on 409', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT]));
      if (url.pathname === PATCH_PATH && method === 'PATCH') {
        return errorResponse(409, 'EVENT_CANCELLED', 'رویداد لغو شده قابل ویرایش نیست.');
      }
      return undefined;
    });

    await renderAndChangeTitle();
    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(EVENT_CANCELLED_TITLE)).toBeInTheDocument();
    expect(within(alert).getByText(EVENT_CANCELLED_MESSAGE)).toBeInTheDocument();
    expect(within(alert).getByRole('link', { name: 'بازگشت به فهرست رویدادها' })).toHaveAttribute(
      'href',
      '/admin/events',
    );
  });

  it('maps 422 fields back to inputs and focuses the ErrorSummary', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT]));
      if (url.pathname === PATCH_PATH && method === 'PATCH') {
        return errorResponse(422, 'VALIDATION_FAILED', 'داده‌های ورودی نامعتبر است.', {
          fields: [
            { field: 'addRows', message: 'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد.' },
            { field: 'startAt', message: 'زمان شروع باید در آینده باشد.' },
          ],
        });
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);
    await screen.findByDisplayValue('همایش سالانه هوش مصنوعی');
    fireEvent.change(getField(LABELS.addRows), { target: { value: '۳' } });
    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    await waitFor(() => {
      expect(document.getElementById('error-summary')).not.toBeNull();
    });
    const summary = document.getElementById('error-summary') as HTMLElement;
    expect(summary).toHaveFocus();
    expect(within(summary).getByRole('link', { name: 'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد.' })).toHaveAttribute(
      'href',
      '#event-add-rows',
    );
    expect(within(summary).getByRole('link', { name: 'زمان شروع باید در آینده باشد.' })).toHaveAttribute(
      'href',
      '#event-start-date',
    );
    expect(getField(LABELS.addRows)).toHaveAttribute('aria-invalid', 'true');
    expect(getField(LABELS.startDate)).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows a form-level alert for 500 errors', async () => {
    mockApi((url, init) => {
      const method = (init.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/events' && method === 'GET') return json(eventsResponse([EVENT]));
      if (url.pathname === PATCH_PATH && method === 'PATCH') {
        return errorResponse(500, 'INTERNAL_ERROR', 'خطای داخلی سرور');
      }
      return undefined;
    });

    await renderAndChangeTitle();
    fireEvent.click(screen.getByRole('button', { name: EVENT_FORM_TEXT.submitEdit }));

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText(EVENT_FORM_TEXT.editErrorTitle)).toBeInTheDocument();
    expect(within(alert).getByText(EVENT_FORM_TEXT.editErrorFallback)).toBeInTheDocument();
  });
});

describe('admin edit event — cancelled read-only mode (@R39)', () => {
  it('disables the form, hides add-rows/save and shows the read-only notice', async () => {
    const cancelled = { ...EVENT, status: 'cancelled' as const };
    mockApi((url, init) => {
      if (url.pathname === '/api/admin/events' && (init.method ?? 'GET') === 'GET') {
        return json(eventsResponse([cancelled]));
      }
      return undefined;
    });

    renderRoutes(ROUTES, [EDIT_PATH]);

    expect(await screen.findByText(CANCELLED_EVENT_TITLE)).toBeInTheDocument();
    expect(screen.getByText(/رویداد لغوشده قابل ویرایش نیست/)).toBeInTheDocument();
    expect(getField(LABELS.title)).toBeDisabled();
    expect(getField(LABELS.description)).toBeDisabled();
    expect(getField(LABELS.venue)).toBeDisabled();
    expect(getField(LABELS.priceToman)).toBeDisabled();
    // The status radios are replaced by a read-only «لغوشده» line — never a checked «پیش‌نویس».
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
    const lockedStatus = screen.getByText(EVENT_STATUS_LABELS.cancelled);
    expect(lockedStatus.tagName).toBe('STRONG');
    expect(lockedStatus.closest('fieldset')).toHaveTextContent(CANCELLED_STATUS_LOCKED_NOTE);
    expect(screen.queryByText(EVENT_STATUS_LABELS.draft)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(LABELS.addRows)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: EVENT_FORM_TEXT.submitEdit })).not.toBeInTheDocument();
    // Layout summary stays visible.
    expect(screen.getByText('۱۲ ردیف × ۱۰ صندلی = ۱۲۰ صندلی')).toBeInTheDocument();
    const backLinks = screen.getAllByRole('link', { name: 'بازگشت به فهرست رویدادها' });
    expect(backLinks.some((link) => link.getAttribute('href') === '/admin/events')).toBe(true);
  });
});
