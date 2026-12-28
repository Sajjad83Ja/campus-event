// Failed payment outcomes on the default profile: declined card (4000 0000 0000 0002) and
// cancelling on the gateway. Both must show the Persian result page, issue no ticket and
// release the held seats back to the seat map. Covers R27, R28, R29, R50.
import { test, expect } from './support/fixtures';
import {
  CARD_DECLINED,
  cancelOnGateway,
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

test.describe('payment outcomes', () => {
  test('@R27 @R29 @R50 declined card shows the failed result page, issues no ticket and releases the seats', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    const user = newUser('declined');
    await registerViaUi(page, user);

    await openEvent(page, events.ai.id);
    const seats = await selectAvailableSeats(page, 2);
    await holdSelectedSeats(page);
    await proceedToGateway(page);
    await payWithCard(page, CARD_DECLINED);

    // Result page: Persian declined copy in an alert region, no ticket codes.
    await expect(page.getByRole('heading', { name: TXT.resultTitle, level: 1 })).toBeVisible();
    const result = page.locator('.result.result--declined');
    await expect(result).toBeVisible();
    await expect(result).toHaveAttribute('role', 'alert');
    await expect(page.getByRole('heading', { name: TXT.resultDeclinedTitle })).toBeVisible();
    await expect(result).toContainText(TXT.resultDeclinedBadge);
    await expect(page.locator('.result__code')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: TXT.resultTicketsHeading })).toHaveCount(0);

    // Back to the event: the two seats are available again.
    await page.getByRole('link', { name: TXT.resultBackToEvent }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${events.ai.id}`));
    await expect(seatMap(page)).toBeVisible();
    for (const seat of seats) {
      const button = seatButton(page, seat.id);
      await expect(button).toHaveAttribute('aria-label', `${seat.baseLabel}، ${TXT.seatAvailable}`);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
    }

    // No ticket was issued for this student.
    await page.goto('/tickets');
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();
    await expect(page.getByText(TXT.ticketsEmptyTitle)).toBeVisible();
  });

  test('@R28 @R29 @R50 cancelling on the gateway shows the cancelled result page, issues no ticket and releases the seats', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    const user = newUser('cancelled');
    await registerViaUi(page, user);

    await openEvent(page, events.ai.id);
    const [seat] = await selectAvailableSeats(page, 1);
    await holdSelectedSeats(page);
    await proceedToGateway(page);
    await cancelOnGateway(page);

    // Result page: Persian cancelled copy in an alert region, no ticket codes.
    await expect(page.getByRole('heading', { name: TXT.resultTitle, level: 1 })).toBeVisible();
    const result = page.locator('.result.result--cancelled');
    await expect(result).toBeVisible();
    await expect(result).toHaveAttribute('role', 'alert');
    await expect(page.getByRole('heading', { name: TXT.resultCancelledTitle })).toBeVisible();
    await expect(result).toContainText(TXT.resultCancelledBadge);
    await expect(page.locator('.result__code')).toHaveCount(0);

    // Back to the event: the seat is available again.
    await page.getByRole('link', { name: TXT.resultBackToEvent }).click();
    await expect(page).toHaveURL(new RegExp(`/events/${events.ai.id}`));
    await expect(seatMap(page)).toBeVisible();
    const button = seatButton(page, seat!.id);
    await expect(button).toHaveAttribute('aria-label', `${seat!.baseLabel}، ${TXT.seatAvailable}`);
    await expect(button).toHaveAttribute('aria-pressed', 'false');

    // No ticket was issued for this student.
    await page.goto('/tickets');
    await expect(page.getByText(TXT.ticketsEmptyTitle)).toBeVisible();
  });
});
