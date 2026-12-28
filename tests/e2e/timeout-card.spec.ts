// Timeout card (4000 0000 0000 9995) on the SHORT profile (HOLD_TTL_SECONDS=5,
// PAYMENT_TIMEOUT_SECONDS=1): the gateway does not answer in time, the order fails with
// gateway_timeout, the result page shows the Persian timeout copy and the seats are released.
// This is one of the two specs allowed to rely on real time. Covers R29, R27, R50.
import { test, expect } from './support/fixtures';
import { SHORT_BASE_URL } from './support/state';
import { runAxe } from './support/axe';
import {
  CARD_TIMEOUT,
  getSeededEvents,
  holdSelectedSeats,
  newUser,
  openEvent,
  payWithCard,
  proceedToGateway,
  registerViaUi,
  seatButton,
  seatMap,
  selectAvailableSeats,
} from './support/helpers';
import { TXT } from './support/text';

test.use({ baseURL: SHORT_BASE_URL });

test.describe('timeout card on the short profile', () => {
  test('@R29 @R27 @R50 timeout card shows the Persian gateway-timeout result page and releases the seats', async ({
    page,
  }, testInfo) => {
    // Generous bounds: the hold lives 5 s and the payment deadline is 1 s; the gateway page
    // polls until the order leaves pending_payment.
    test.setTimeout(120_000);
    const events = await getSeededEvents(page);
    const user = newUser('timeout');
    await registerViaUi(page, user);

    await openEvent(page, events.ui.id);
    const seats = await selectAvailableSeats(page, 2);
    // Hold -> checkout -> gateway must happen inside the 5 s hold TTL.
    await holdSelectedSeats(page);
    await proceedToGateway(page);

    // The timeout card is accepted for a while and then the gateway never confirms.
    await payWithCard(page, CARD_TIMEOUT);
    await expect(page.getByRole('heading', { name: TXT.resultTitle, level: 1 })).toBeVisible();
    const result = page.locator('.result.result--timeout');
    await expect(result).toBeVisible({ timeout: 20_000 });
    await expect(result).toHaveAttribute('role', 'alert');
    await expect(page.getByRole('heading', { name: TXT.resultTimeoutTitle })).toBeVisible();
    await expect(result).toContainText(TXT.resultTimeoutBadge);
    await expect(page.locator('.result__code')).toHaveCount(0);

    // Accessibility scan of the timeout result state (WCAG 2.2 AA).
    await runAxe(page, 'result-timeout', testInfo);

    // Back to the event: both seats are available again.
    await page.getByRole('link', { name: TXT.resultBackToEvent }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${events.ui.id}`));
    await expect(seatMap(page)).toBeVisible();
    for (const seat of seats) {
      const button = seatButton(page, seat.id);
      await expect(button).toHaveAttribute('aria-label', `${seat.baseLabel}، ${TXT.seatAvailable}`);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
    }
  });
});
