// Full happy path: register -> pick 2 seats -> hold -> countdown -> checkout -> gateway
// (240,000 Toman, LTR card inputs) -> success card -> result page with 2 ticket codes ->
// My tickets shows them; the two seats are then shown as sold on the seat map.
// Covers R1, R15, R23, R24, R26, R34, R50, R52.
import { test, expect } from './support/fixtures';
import {
  CARD_SUCCESS,
  gatewaySubmitButton,
  getSeededEvents,
  holdSelectedSeats,
  openEvent,
  payWithCard,
  proceedToGateway,
  registerViaUi,
  seatButton,
  selectAvailableSeats,
  newUser,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('ticket purchase happy path', () => {
  test('@smoke @R1 @R15 @R23 @R24 @R26 @R34 @R50 @R52 register, hold two seats, pay 240,000 Toman with the success card, receive two tickets and see them in My tickets', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    const user = newUser('happy');

    // Register (auto signs in) and land on the empty My tickets page.
    await registerViaUi(page, user, /\/tickets$/);
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();
    await expect(page.getByText(TXT.ticketsEmptyTitle)).toBeVisible();

    // Pick two seats on the AI conference (120,000 Toman each).
    await openEvent(page, events.ai.id);
    const seats = await selectAvailableSeats(page, 2);
    expect(seats).toHaveLength(2);

    const aside = page.locator('aside.selection-panel');
    await expect(aside).toContainText('جمع (۲ صندلی)');
    await expect(aside).toContainText(TXT.gatewayAmount2SeatsAi);

    // Hold -> checkout with a visible countdown.
    await holdSelectedSeats(page);
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();
    const timer = page.getByRole('timer');
    await expect(timer).toBeVisible();
    await expect(timer).toHaveAttribute('aria-label', /زمان باقی‌مانده/);
    await expect(timer).toContainText(/(?:[۰-۹]{2}:)?[۰-۹]{2}:[۰-۹]{2}/);
    await expect(page.locator('.countdown')).toHaveAttribute('data-urgency', /normal|warning/);

    // Checkout -> gateway: 240,000 Toman, LTR card inputs.
    await proceedToGateway(page);
    await expect(page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 })).toBeVisible();
    const amount = page.locator('.gateway-head__amount');
    await expect(amount).toHaveText(TXT.gatewayAmount2SeatsAi);
    await expect(amount).toHaveAttribute(
      'aria-label',
      `${TXT.gatewayAmountLabelPrefix}${TXT.gatewayAmount2SeatsAi}`,
    );
    await expect(gatewaySubmitButton(page)).toContainText(
      `${TXT.gatewaySubmitPrefix} ${TXT.gatewayAmount2SeatsAi}`,
    );
    for (const id of ['#cardNumber', '#expiry', '#cvv2', '#cardholderName']) {
      await expect(page.locator(id)).toHaveAttribute('dir', 'ltr');
    }

    // Success card -> result page with two ticket codes.
    await payWithCard(page, CARD_SUCCESS);
    await expect(page.getByRole('heading', { name: TXT.resultTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: TXT.resultSuccessTitle })).toBeVisible();
    await expect(page.getByText(TXT.resultSuccessBadge).first()).toBeVisible();

    const codeLocator = page.locator('.result__code');
    await expect(codeLocator).toHaveCount(2);
    const codes = (await codeLocator.allTextContents()).map((code) => code.trim());
    for (const code of codes) expect(code.length).toBeGreaterThan(3);

    // Result -> My tickets shows both codes.
    await page.getByRole('link', { name: TXT.resultGoToTickets }).click();
    await expect(page).toHaveURL(/\/tickets$/);
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();
    const ticketCodes = page.locator('code.ticket__code');
    await expect(ticketCodes).toHaveCount(2);
    const ticketCodeTexts = await ticketCodes.allTextContents();
    expect(new Set(ticketCodeTexts.map((text) => text.trim()))).toEqual(new Set(codes));
    await expect(page.getByText(TXT.ticketCodeLabel).first()).toBeVisible();

    // Back on the seat map both seats are sold: aria-disabled + sold label + × glyph.
    await openEvent(page, events.ai.id);
    for (const seat of seats) {
      const button = seatButton(page, seat.id);
      await expect(button).toHaveAttribute('aria-label', `${seat.baseLabel}، ${TXT.seatSold}`);
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(button).not.toHaveAttribute('aria-pressed', /.*/);
      await expect(button).toContainText('×');
    }
  });
});
