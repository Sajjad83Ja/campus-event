// Automated accessibility scans (axe-core, WCAG 2.2 AA tags) across every route and key state:
// public pages, student purchase states, payment results, error/empty states, 403/404 and the
// admin area. Serious/critical violations fail the test; moderate/minor are logged for triage.
// The evidence reporter aggregates all scans into reports/e2e/axe-summary.json.
import { randomUUID } from 'node:crypto';
import { test, expect } from './support/fixtures';
import { runAxe } from './support/axe';
import {
  CARD_DECLINED,
  CARD_SUCCESS,
  adminEventRow,
  cancelOnGateway,
  getSeededEvents,
  holdSelectedSeats,
  jalaliDateString,
  loginAsAdmin,
  newUser,
  openEvent,
  payWithCard,
  proceedToGateway,
  registerViaUi,
  selectAvailableSeats,
  toPersianDigits,
} from './support/helpers';
import { TXT } from './support/text';

const EMPTY_PAGE = { items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } };

test.describe('axe WCAG 2.2 AA scans', () => {
  test('@R49 @R52 @R53 @R54 @R58 public routes: event list, seat map, login, register, 404 and missing event', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const events = await getSeededEvents(page);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('list', { name: TXT.eventsListLabel })).toBeVisible();
    await runAxe(page, 'events-list', testInfo);

    await openEvent(page, events.ai.id);
    await expect(page.getByRole('heading', { name: TXT.eventAi, level: 1 })).toBeVisible();
    await runAxe(page, 'event-detail-seat-map', testInfo);

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: TXT.loginHeading, level: 1 })).toBeVisible();
    await runAxe(page, 'login', testInfo);

    await page.goto('/register');
    await expect(page.getByRole('heading', { name: TXT.registerHeading, level: 1 })).toBeVisible();
    await runAxe(page, 'register', testInfo);

    // Validation state: error summary + inline errors on the register form.
    await page.getByRole('button', { name: TXT.registerSubmit, exact: true }).click();
    await expect(page.locator('#error-summary')).toBeVisible();
    await runAxe(page, 'register-validation-errors', testInfo);

    await page.goto('/this-route-does-not-exist');
    await expect(page.getByRole('heading', { name: TXT.notFoundTitle, level: 1 })).toBeVisible();
    await runAxe(page, 'not-found-404', testInfo);

    // Unknown but valid UUID v4: non-UUID path ids are rejected with 422 (R44), while a valid
    // unknown id makes the API answer 404 and the event detail page render its not-found state.
    await page.goto(`/events/${randomUUID()}`);
    await expect(page.getByRole('heading', { name: TXT.eventNotFound, level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'event-not-found', testInfo);
  });

  test('@R49 @R52 @R53 @R54 @R56 student states: empty tickets, checkout, gateway, cancelled result, 403, error and empty states', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const events = await getSeededEvents(page);
    const user = newUser('axe-student');

    // Register -> empty My tickets.
    await registerViaUi(page, user);
    await expect(page.getByRole('heading', { name: TXT.ticketsEmptyTitle })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'tickets-empty', testInfo);

    // Pick a seat -> hold -> checkout -> gateway -> cancel on gateway -> cancelled result.
    await openEvent(page, events.ui.id);
    await selectAvailableSeats(page, 1);
    await holdSelectedSeats(page);
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();
    await runAxe(page, 'checkout', testInfo);

    await proceedToGateway(page);
    await expect(page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 })).toBeVisible();
    await runAxe(page, 'gateway', testInfo);

    await cancelOnGateway(page);
    const cancelled = page.locator('.result.result--cancelled');
    await expect(cancelled).toBeVisible({ timeout: 20_000 });
    await runAxe(page, 'result-cancelled', testInfo);

    // Student visiting the admin area sees the 403 page.
    await page.goto('/admin/events');
    await expect(page.getByRole('heading', { name: TXT.forbiddenTitle, level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'forbidden-403', testInfo);

    // Error state: unreachable events API.
    const eventsRoute = '**/api/events**';
    await page.route(eventsRoute, (route) => route.abort('failed'));
    await page.goto('/');
    await expect(
      page.getByRole('alert').filter({ hasText: TXT.eventsErrorTitle }),
    ).toBeVisible({ timeout: 25_000 });
    await runAxe(page, 'events-list-error', testInfo);
    await page.unroute(eventsRoute);

    // Empty list state.
    await page.route(eventsRoute, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(EMPTY_PAGE),
      }),
    );
    await page.goto('/');
    await expect(page.getByRole('heading', { name: TXT.emptyTitle })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'events-list-empty', testInfo);
    await page.unroute(eventsRoute);

    // My tickets error state.
    const ticketsRoute = '**/api/tickets**';
    await page.route(ticketsRoute, (route) => route.abort('failed'));
    await page.goto('/tickets');
    await expect(
      page.getByRole('alert').filter({ hasText: TXT.ticketsErrorTitle }),
    ).toBeVisible({ timeout: 25_000 });
    await runAxe(page, 'tickets-error', testInfo);
    await page.unroute(ticketsRoute);
  });

  test('@R26 @R27 @R29 @R49 @R52 payment results and issued tickets: declined, success, tickets list', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const events = await getSeededEvents(page);
    const user = newUser('axe-pay');
    await registerViaUi(page, user);

    // Declined card -> declined result page.
    await openEvent(page, events.ui.id);
    await selectAvailableSeats(page, 1);
    await holdSelectedSeats(page);
    await proceedToGateway(page);
    await payWithCard(page, CARD_DECLINED);
    await expect(page.locator('.result.result--declined')).toBeVisible({ timeout: 20_000 });
    await runAxe(page, 'result-declined', testInfo);

    // Back to the event: success card -> success result page -> My tickets with a ticket.
    await page.getByRole('link', { name: TXT.resultBackToEvent }).click();
    await expect(page.getByRole('grid', { name: TXT.seatMapLabel })).toBeVisible({
      timeout: 15_000,
    });
    await selectAvailableSeats(page, 1);
    await holdSelectedSeats(page);
    await proceedToGateway(page);
    await payWithCard(page, CARD_SUCCESS);
    await expect(page.locator('.result.result--success')).toBeVisible({ timeout: 20_000 });
    await runAxe(page, 'result-success', testInfo);

    await page.getByRole('link', { name: TXT.resultGoToTickets }).click();
    await expect(page.locator('code.ticket__code').first()).toBeVisible({ timeout: 15_000 });
    await runAxe(page, 'tickets-with-ticket', testInfo);
  });

  test('@R38 @R39 @R40 @R41 @R49 @R52 admin routes: events list, new event, edit event, cancel dialog, reservations', async ({
    page,
    admin,
  }, testInfo) => {
    test.setTimeout(150_000);
    const events = await getSeededEvents(page);
    await loginAsAdmin(page, admin);

    await expect(page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('table', { name: TXT.adminEventsCaption })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'admin-events-list', testInfo);

    await page.goto('/admin/events/new');
    await expect(page.getByRole('heading', { name: TXT.adminNewEventTitle, level: 1 })).toBeVisible();
    await runAxe(page, 'admin-event-new', testInfo);

    // Validation errors on the admin form (empty submit).
    await page.getByRole('button', { name: TXT.adminSubmitEvent, exact: true }).click();
    await expect(page.locator('#error-summary')).toBeVisible({ timeout: 10_000 });
    await runAxe(page, 'admin-event-new-validation-errors', testInfo);

    await page.goto(`/admin/events/${encodeURIComponent(events.ai.id)}/edit`);
    await expect(page.getByRole('heading', { name: TXT.adminEditEventTitle, level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'admin-event-edit', testInfo);

    // Create a throwaway event so the cancel dialog can be scanned, then cancel it for cleanup.
    await page.goto('/admin/events/new');
    const title = `رویداد آزمون دسترس‌پذیری ${toPersianDigits(Date.now() % 100000)}`;
    const startDate = jalaliDateString(8);
    await page.locator('#event-title').fill(title);
    await page.locator('#event-description').fill('توضیح کوتاه برای آزمون دسترس‌پذیری.');
    await page.locator('#event-venue').fill('سالن آزمون');
    await page.locator('#event-start-date').fill(startDate);
    await page.locator('#event-start-time').fill('18:00');
    await page.locator('#event-end-date').fill(startDate);
    await page.locator('#event-end-time').fill('20:00');
    await page.locator('#event-price').fill('0');
    await page.locator('#event-rows').fill('1');
    await page.locator('#event-seats-per-row').fill('4');
    await page.locator('#event-status-draft').check();
    await page.getByRole('button', { name: TXT.adminSubmitEvent, exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/events$/, { timeout: 15_000 });
    const row = adminEventRow(page, title);
    await expect(row).toBeVisible({ timeout: 15_000 });

    await row.getByRole('button', { name: TXT.adminCancelEventLabel, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: TXT.adminCancelEventLabel });
    await expect(dialog).toBeVisible();
    await runAxe(page, 'admin-event-cancel-dialog', testInfo);
    await dialog.getByRole('button', { name: TXT.adminCancelConfirm, exact: true }).click();
    await expect(page.getByText(TXT.adminEventCancelledFlash(title))).toBeVisible({
      timeout: 15_000,
    });

    // Reservations page.
    await page.goto('/admin/reservations');
    await expect(page.getByRole('heading', { name: TXT.adminReservationsTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('table', { name: TXT.adminReservationsCaption })).toBeVisible({
      timeout: 15_000,
    });
    await runAxe(page, 'admin-reservations', testInfo);
  });
});
