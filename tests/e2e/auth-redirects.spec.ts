// Session expiry mid-checkout and the unknown-route page: losing the session while paying
// redirects to /login?next=/checkout/<id> with the Persian expired-session notice, and after
// signing in again the user returns to the same checkout; unknown URLs render the Persian 404.
// Covers R56 (401 redirect with next) and R9 (404).
import { test, expect } from './support/fixtures';
import {
  fillLoginForm,
  getSeededEvents,
  holdSelectedSeats,
  newUser,
  openEvent,
  registerViaUi,
  selectAvailableSeats,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('session expiry and unknown routes', () => {
  test('@R56 @R9 a 401 while paying redirects to login with next, returns to checkout after login, and unknown routes show the Persian 404', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    const user = newUser('expire');
    await registerViaUi(page, user);

    // Student holds two seats and reaches checkout.
    await openEvent(page, events.ai.id);
    await selectAvailableSeats(page, 2);
    const holdId = await holdSelectedSeats(page);
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();

    // The session disappears while the checkout page is open (only the sid cookie is dropped,
    // so the next unsafe request reaches the API with a valid CSRF token and gets a 401).
    await page.context().clearCookies({ name: 'sid' });
    await page.getByRole('button', { name: TXT.checkoutPay, exact: true }).click();

    // Redirected to /login?next=<encoded /checkout/<holdId>> with the expired-session notice.
    const encodedNext = encodeURIComponent(`/checkout/${holdId}`);
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodedNext}$`), {
      timeout: 15_000,
    });
    await expect(page.getByRole('heading', { name: TXT.loginHeading, level: 1 })).toBeVisible();
    await expect(page.getByText(TXT.loginNoticeTitle)).toBeVisible();

    // Signing in again returns to the same checkout page (the hold is still active).
    await fillLoginForm(page, user.email, user.password);
    await expect(page).toHaveURL(new RegExp(`/checkout/${holdId}$`), { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('timer')).toBeVisible();

    // Unknown route: Persian 404 page with the documented copy and CTA back to the events list.
    await page.goto('/this-route-does-not-exist');
    await expect(page.getByRole('heading', { name: TXT.notFoundTitle, level: 1 })).toBeVisible();
    await expect(page.getByText(TXT.notFoundCode)).toBeVisible();
    await expect(page.getByText(TXT.notFoundDescription)).toBeVisible();
    await page.getByRole('link', { name: TXT.notFoundCta }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
  });
});
