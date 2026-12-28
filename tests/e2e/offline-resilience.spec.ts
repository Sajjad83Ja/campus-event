// Resilience states (R56): when the API is unreachable the event list, the seat map and
// My tickets show a Persian error state with a working retry; empty API responses render the
// Persian empty states. Network failures are simulated with page.route abort/fulfill.
import { test, expect } from './support/fixtures';
import { getSeededEvents, newUser, registerViaUi, seatMap } from './support/helpers';
import { TXT } from './support/text';

const EMPTY_PAGE = { items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 } };

test.describe('offline and empty states', () => {
  test('@R56 @R49 unreachable API shows Persian error states with retry on the event list, seat map and My tickets, and each recovers', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);

    // --- event list -------------------------------------------------------------------
    const eventsRoute = '**/api/events**';
    await page.route(eventsRoute, (route) => route.abort('failed'));
    await page.goto('/');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
    const listAlert = page.getByRole('alert').filter({ hasText: TXT.eventsErrorTitle });
    await expect(listAlert).toBeVisible({ timeout: 25_000 });
    await expect(listAlert).toContainText('اتصال به سرور برقرار نیست');
    await expect(page.getByRole('list', { name: TXT.eventsListLabel })).toHaveCount(0);

    await page.unroute(eventsRoute);
    await page.getByRole('button', { name: TXT.retry, exact: true }).click();
    await expect(page.getByRole('list', { name: TXT.eventsListLabel })).toBeVisible({
      timeout: 15_000,
    });

    // --- seat map (event detail) --------------------------------------------------------
    // DEF-01: the event-detail HTML now inlines the event JSON as #event-preload, so a direct
    // document load renders the seat map without any GET /api/events/:id call — even when API
    // requests fail there is no blank screen (R56). The Persian error + retry state is still
    // exercised on the client-side navigation path, which does fetch GET /api/events/:id.
    await page.route(eventsRoute, (route) => route.abort('failed'));
    await page.goto(`/events/${events.ai.id}`);
    await expect(seatMap(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.eventAi, level: 1 })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: TXT.eventErrorTitle })).toHaveCount(0);

    // Open the list (API restored), then navigate to the event inside the SPA with the events
    // API unreachable: the detail view must show the Persian error message and a retry button.
    await page.unroute(eventsRoute);
    await page.goto('/');
    await expect(page.getByRole('list', { name: TXT.eventsListLabel })).toBeVisible({
      timeout: 15_000,
    });
    await page.route(eventsRoute, (route) => route.abort('failed'));
    await page.locator(`a[href="/events/${events.ai.id}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/events/${events.ai.id}`));
    const detailAlert = page.getByRole('alert').filter({ hasText: TXT.eventErrorTitle });
    await expect(detailAlert).toBeVisible({ timeout: 25_000 });
    await expect(detailAlert).toContainText('اتصال به سرور برقرار نیست');
    await expect(page.getByRole('grid', { name: TXT.seatMapLabel })).toHaveCount(0);

    await page.unroute(eventsRoute);
    await page.getByRole('button', { name: TXT.retry, exact: true }).click();
    await expect(seatMap(page)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.eventAi, level: 1 })).toBeVisible();

    // --- My tickets ---------------------------------------------------------------------
    const student = newUser('offline');
    await registerViaUi(page, student);
    const ticketsRoute = '**/api/tickets**';
    await page.route(ticketsRoute, (route) => route.abort('failed'));
    await page.goto('/tickets');
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();
    const ticketsAlert = page.getByRole('alert').filter({ hasText: TXT.ticketsErrorTitle });
    await expect(ticketsAlert).toBeVisible({ timeout: 25_000 });
    await expect(ticketsAlert).toContainText('اتصال به سرور برقرار نیست');

    await page.unroute(ticketsRoute);
    await page.getByRole('button', { name: TXT.retry, exact: true }).click();
    await expect(page.getByRole('heading', { name: TXT.ticketsEmptyTitle })).toBeVisible({
      timeout: 15_000,
    });
  });

  test('@R56 @R49 empty API responses render the Persian empty states for the event list and My tickets', async ({
    page,
  }) => {
    const eventsRoute = '**/api/events**';
    await page.route(eventsRoute, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(EMPTY_PAGE),
      }),
    );
    await page.goto('/');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: TXT.emptyTitle })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('list', { name: TXT.eventsListLabel })).toHaveCount(0);
    await page.unroute(eventsRoute);

    // A brand-new student receives an empty tickets payload: Persian empty state + CTA.
    const student = newUser('empty');
    await registerViaUi(page, student);
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: TXT.ticketsEmptyTitle })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('link', { name: TXT.ticketsEmptyCta }).first()).toBeVisible();
  });
});
