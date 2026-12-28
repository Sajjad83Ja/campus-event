// Persian / RTL presentation across every page: <html lang="fa" dir="rtl">, no untranslated
// English text, Persian-digit prices/counts/dates, Jalali display while the API stays ISO UTC.
// Covers R49, R50, R51.
import { test, expect } from './support/fixtures';
import { assertPersianRtl } from './support/persian';
import {
  JALALI_DATETIME_RE,
  cancelOnGateway,
  getSeededEvents,
  holdSelectedSeats,
  loginAsAdmin,
  newUser,
  openEvent,
  proceedToGateway,
  registerViaUi,
  selectAvailableSeats,
} from './support/helpers';
import { TXT } from './support/text';

const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

test.describe('Persian and RTL presentation', () => {
  test('@R49 @R50 @R51 public, student and error pages are Persian RTL with Persian digits, Jalali dates and ISO UTC behind the API', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const events = await getSeededEvents(page);

    // API stays ISO-8601 UTC; the UI renders Jalali dates with Persian digits instead.
    const detailResponse = await page.request.get(`/api/events/${events.ai.id}`);
    expect(detailResponse.ok()).toBeTruthy();
    const detail = (await detailResponse.json()) as { startAt: string; endAt: string };
    expect(detail.startAt).toMatch(ISO_UTC_RE);
    expect(detail.endAt).toMatch(ISO_UTC_RE);

    // --- events list -------------------------------------------------------------------
    await page.goto('/');
    await assertPersianRtl(page, 'events list');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
    const list = page.getByRole('list', { name: TXT.eventsListLabel });
    await expect(list.getByText(TXT.priceUi)).toBeVisible();
    await expect(list.getByText(TXT.priceFree)).toBeVisible();
    await expect(list).toContainText(JALALI_DATETIME_RE);
    await expect(list).toContainText(/[۰-۹]+ صندلی موجود/);
    const listText = await page.locator('body').innerText();
    expect(listText).not.toContain(detail.startAt);
    expect(listText).not.toMatch(/T\d{2}:\d{2}:\d{2}/);

    // --- event detail + seat map ---------------------------------------------------------
    await page.goto(`/events/${events.ai.id}`);
    await assertPersianRtl(page, 'event detail');
    await expect(page.getByRole('heading', { name: TXT.eventAi, level: 1 })).toBeVisible();
    await expect(page.locator('.playbill')).toContainText(TXT.priceAi);
    await expect(page.locator('.playbill')).toContainText(JALALI_DATETIME_RE);
    await expect(page.getByRole('rowheader', { name: 'ردیف ۱' })).toBeVisible();
    const firstSeatLabel = await page
      .locator('button[data-seat-id]')
      .first()
      .getAttribute('aria-label');
    expect(firstSeatLabel).toMatch(/^ردیف [۰-۹]+، صندلی [۰-۹]+، /);
    await expect(page.locator('.playbill')).not.toContainText(detail.startAt);

    // --- auth pages and 404 ----------------------------------------------------------------
    await page.goto('/login');
    await assertPersianRtl(page, 'login');
    await page.goto('/register');
    await assertPersianRtl(page, 'register');
    await page.goto('/this-page-does-not-exist');
    await expect(page.getByRole('heading', { name: TXT.notFoundTitle, level: 1 })).toBeVisible();
    await assertPersianRtl(page, '404');

    // --- student pages: tickets, checkout, gateway, cancelled result, 403 ------------------
    const student = newUser('persian');
    await registerViaUi(page, student);
    await expect(page.getByRole('heading', { name: TXT.ticketsEmptyTitle })).toBeVisible();
    await assertPersianRtl(page, 'tickets empty');

    await openEvent(page, events.ui.id);
    await selectAvailableSeats(page, 2);
    await holdSelectedSeats(page);
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
    await assertPersianRtl(page, 'checkout');
    await expect(page.getByRole('timer')).toContainText(/[۰-۹]/);

    await proceedToGateway(page);
    await expect(page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 })).toBeVisible();
    await assertPersianRtl(page, 'gateway');
    await expect(page.locator('.gateway-head__amount')).toHaveText(TXT.gatewayAmount2SeatsUi);

    await cancelOnGateway(page);
    await expect(page.getByRole('heading', { name: TXT.resultCancelledTitle })).toBeVisible();
    await assertPersianRtl(page, 'result cancelled');

    await page.goto('/admin/events');
    await expect(page.getByRole('heading', { name: TXT.forbiddenTitle, level: 1 })).toBeVisible();
    await assertPersianRtl(page, '403');

    // --- error state (API unreachable) ------------------------------------------------------
    await page.route('**/api/events**', (route) => route.abort('failed'));
    await page.goto('/');
    await expect(
      page.getByRole('alert').filter({ hasText: TXT.eventsErrorTitle }),
    ).toBeVisible({ timeout: 25_000 });
    await assertPersianRtl(page, 'events error state');
    await page.unroute('**/api/events**');
  });

  test('@R49 @R50 @R51 admin pages are Persian RTL with Persian digits and Jalali dates', async ({
    page,
    admin,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    await loginAsAdmin(page, admin);

    await expect(
      page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 }),
    ).toBeVisible();
    await assertPersianRtl(page, 'admin events');
    const firstRow = page.locator('tr[data-event-id]').first();
    await expect(firstRow).toContainText(JALALI_DATETIME_RE);
    await expect(firstRow).toContainText(/[۰-۹٬]+ تومان/);

    await page.goto('/admin/events/new');
    await expect(page.getByRole('heading', { name: TXT.adminNewEventTitle, level: 1 })).toBeVisible();
    await assertPersianRtl(page, 'admin event new');

    await page.goto(`/admin/events/${events.ai.id}/edit`);
    await expect(
      page.getByRole('heading', { name: TXT.adminEditEventTitle, level: 1 }),
    ).toBeVisible();
    await assertPersianRtl(page, 'admin event edit');

    await page.goto('/admin/reservations');
    await expect(
      page.getByRole('heading', { name: TXT.adminReservationsTitle, level: 1 }),
    ).toBeVisible();
    await assertPersianRtl(page, 'admin reservations');

    // Admin error state: the Persian error title with a retry button.
    await page.route('**/api/admin/reservations**', (route) => route.abort('failed'));
    await page.goto('/admin/reservations');
    await expect(
      page.getByRole('alert').filter({ hasText: TXT.adminReservationsErrorTitle }),
    ).toBeVisible({ timeout: 25_000 });
    await assertPersianRtl(page, 'admin reservations error state');
    await page.unroute('**/api/admin/reservations**');
  });
});
