// Hold expiry on the SHORT profile (HOLD_TTL_SECONDS=5, PAYMENT_TIMEOUT_SECONDS=1): the checkout
// countdown reaches zero, the Persian expired alert appears, and the seat map shows the seats
// available again. This is one of the two specs allowed to rely on real time. Covers R55, R19.
import { test, expect } from './support/fixtures';
import { SHORT_BASE_URL } from './support/state';
import {
  getSeededEvents,
  holdSelectedSeats,
  newUser,
  openEvent,
  registerViaUi,
  seatButton,
  seatMap,
  selectAvailableSeats,
} from './support/helpers';
import { TXT } from './support/text';

test.use({ baseURL: SHORT_BASE_URL });

test.describe('hold expiry countdown', () => {
  test('@R55 @R19 checkout countdown expires into the Persian alert and the seats return to the seat map', async ({
    page,
  }) => {
    // Generous bound: the hold TTL is 5 s, so the countdown must hit zero well inside this.
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    const user = newUser('expiry');
    await registerViaUi(page, user);

    await openEvent(page, events.ai.id);
    const seats = await selectAvailableSeats(page, 2);

    // Hold -> checkout: the countdown timer is running.
    await holdSelectedSeats(page);
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
    const timer = page.getByRole('timer');
    await expect(timer).toBeVisible();
    await expect(timer).toHaveAttribute('aria-label', /زمان باقی‌مانده/);

    // The countdown reaches zero: the expired alert replaces the active state.
    const expiredAlert = page.locator('.checkout-alert--expired');
    await expect(expiredAlert).toBeVisible({ timeout: 20_000 });
    await expect(expiredAlert).toHaveAttribute('role', 'alert');
    await expect(expiredAlert).toContainText(TXT.checkoutExpiredTitle);
    await expect(page.getByRole('timer')).toHaveCount(0);

    // Follow the alert's back link: the event page loads a fresh seat map with both seats free.
    await expiredAlert.getByRole('link', { name: TXT.checkoutBackToEvent }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${events.ai.id}`));
    await expect(seatMap(page)).toBeVisible({ timeout: 15_000 });
    for (const seat of seats) {
      const button = seatButton(page, seat.id);
      await expect(button).toHaveAttribute('aria-label', `${seat.baseLabel}، ${TXT.seatAvailable}`);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
    }

    // An explicit map refresh keeps the seats available (the hold is no longer active).
    const [refreshResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url().includes(`/api/events/${events.ai.id}`) && response.request().method() === 'GET',
        { timeout: 15_000 },
      ),
      page.getByRole('button', { name: TXT.refreshMap }).click(),
    ]);
    expect(refreshResponse.ok()).toBeTruthy();
    for (const seat of seats) {
      const button = seatButton(page, seat.id);
      await expect(button).toHaveAttribute('aria-label', `${seat.baseLabel}، ${TXT.seatAvailable}`);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
    }
  });
});
