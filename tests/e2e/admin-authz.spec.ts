// Admin authorization: guests are redirected to login (401), students see the Persian 403 page
// for every admin route, and the seeded admin gets the admin pages (200). The API is checked
// with the same session cookies so both the route guard and the server enforcement are covered.
// Covers R42, R56.
import { test, expect } from './support/fixtures';
import { loginAsAdmin, registerViaUi, newUser } from './support/helpers';
import { TXT } from './support/text';

const ADMIN_ROUTES = ['/admin/events', '/admin/events/new', '/admin/reservations'];

test.describe('admin route authorization', () => {
  test('@R42 @R56 guest is redirected to login with next and the admin API answers 401', async ({
    page,
  }) => {
    for (const route of ADMIN_ROUTES) {
      await page.goto(route);
      await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(route)}$`), {
        timeout: 15_000,
      });
      await expect(page.getByRole('heading', { name: TXT.loginHeading, level: 1 })).toBeVisible();
    }
    const api = await page.request.get('/api/admin/events');
    expect(api.status()).toBe(401);
  });

  test('@R42 @R56 student sees the Persian 403 page on admin routes and the admin API answers 403', async ({
    page,
  }) => {
    const student = newUser('student403');
    await registerViaUi(page, student);

    for (const route of ADMIN_ROUTES) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: TXT.forbiddenTitle, level: 1 })).toBeVisible({
        timeout: 15_000,
      });
      await expect(page.getByText(TXT.forbiddenCode)).toBeVisible();
      await expect(page.getByText(TXT.forbiddenDescription)).toBeVisible();
      // The admin table must never render for a student.
      await expect(page.getByRole('table')).toHaveCount(0);
    }

    // The 403 CTA returns to the public programme.
    await page.getByRole('link', { name: TXT.backToEvents }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();

    const api = await page.request.get('/api/admin/events');
    expect(api.status()).toBe(403);
  });

  test('@R42 @R38 admin reaches every admin page (200) and the admin API answers 200', async ({
    page,
    admin,
  }) => {
    await loginAsAdmin(page, admin);

    await expect(
      page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 }),
    ).toBeVisible();
    await page.goto('/admin/events/new');
    await expect(page.getByRole('heading', { name: TXT.adminNewEventTitle, level: 1 })).toBeVisible();
    await page.goto('/admin/reservations');
    await expect(
      page.getByRole('heading', { name: TXT.adminReservationsTitle, level: 1 }),
    ).toBeVisible();

    const api = await page.request.get('/api/admin/events');
    expect(api.status()).toBe(200);
  });
});
