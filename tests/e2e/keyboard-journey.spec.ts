// Keyboard-only journeys: every step is driven by real Tab / Shift+Tab / arrow / Enter /
// Space key presses (no clicks). First the full student purchase (register -> browse -> pick
// a seat -> hold -> pay -> tickets), then the admin create -> edit -> cancel flow.
// Covers R1, R15, R23, R24, R26, R34, R38–R42, R52, R53.
import { test, expect } from './support/fixtures';
import {
  CARD_EXPIRY,
  CARD_HOLDER,
  CARD_SUCCESS,
  CARD_CVV,
  USER_NAME,
  getSeededEvents,
  jalaliDateString,
  newUser,
  readFocus,
  shiftTabTo,
  tabTo,
  tabType,
  toPersianDigits,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('keyboard-only journeys', () => {
  test('@R1 @R15 @R23 @R24 @R26 @R34 @R52 @R53 keyboard-only student journey: register, browse, pick a seat, hold, pay and open My tickets', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const events = await getSeededEvents(page);
    const user = newUser('kbd');

    // --- register with the keyboard -------------------------------------------------------
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: TXT.registerHeading, level: 1 })).toBeVisible();
    await tabType(page, 'register-name', USER_NAME);
    await tabType(page, 'register-email', user.email);
    await tabType(page, 'register-password', user.password);
    await tabTo(
      page,
      'register submit button',
      (info) => info.isSubmit && info.text === TXT.registerSubmit,
      6,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/tickets$/, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.ticketsEmptyTitle })).toBeVisible();

    // --- header nav: رویدادها -> events list ---------------------------------------------
    await tabTo(
      page,
      'header events link',
      (info) => info.tag === 'A' && info.text === TXT.navEvents && info.href === '/',
      10,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();

    // --- featured event CTA -> event detail -----------------------------------------------
    const cta = await tabTo(
      page,
      'featured event CTA link',
      (info) => info.tag === 'A' && info.text === TXT.featuredCta,
      40,
    );
    expect(cta.href).toBe(`/events/${events.ai.id}`);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/events/${events.ai.id}$`));
    await expect(page.getByRole('grid', { name: TXT.seatMapLabel })).toBeVisible({ timeout: 15_000 });

    // --- seat grid: Tab into the grid, Enter selects a seat -------------------------------
    const seatFocus = await tabTo(page, 'first seat in the grid', (info) => info.dataSeatId !== null, 40);
    const seatId = seatFocus.dataSeatId as string;
    await page.keyboard.press('Enter');
    const seatButton = page.locator(`button[data-seat-id="${seatId}"]`);
    await expect(seatButton).toHaveAttribute('aria-pressed', 'true');

    // Tab on to the hold button and activate it.
    await tabTo(
      page,
      'hold button',
      (info) => info.tag === 'BUTTON' && info.text === TXT.holdButton,
      8,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/checkout\/[0-9a-z-]+/i, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();

    // --- checkout: Tab to «پرداخت» and activate it ----------------------------------------
    await tabTo(
      page,
      'checkout pay button',
      (info) => info.tag === 'BUTTON' && info.text === TXT.checkoutPay,
      40,
    );
    await expect(page.getByRole('button', { name: TXT.checkoutPay, exact: true })).toBeEnabled({
      timeout: 15_000,
    });
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/payment\/[0-9a-z-]+\/?$/i, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.gatewayTitle, level: 1 })).toBeVisible();

    // --- gateway: type the success card with the keyboard and submit ----------------------
    await tabType(page, 'cardNumber', CARD_SUCCESS);
    await tabType(page, 'expiry', CARD_EXPIRY);
    await tabType(page, 'cvv2', CARD_CVV);
    await tabType(page, 'cardholderName', CARD_HOLDER);
    await expect(page.locator('#cardNumber')).toHaveValue('4242 4242 4242 4242');
    await tabTo(page, 'gateway submit button', (info) => info.isSubmit, 12);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/payment\/[0-9a-z-]+\/result\/?$/i, { timeout: 30_000 });

    // --- result: success, one ticket code, keyboard link to My tickets --------------------
    await expect(page.getByRole('heading', { name: TXT.resultTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: TXT.resultSuccessTitle })).toBeVisible();
    await expect(page.locator('.result__code')).toHaveCount(1);
    const code = ((await page.locator('.result__code').first().textContent()) ?? '').trim();
    expect(code.length).toBeGreaterThan(3);

    await tabTo(
      page,
      'result link to My tickets',
      (info) => info.tag === 'A' && info.text === TXT.resultGoToTickets,
      30,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/tickets$/);
    await expect(page.locator('code.ticket__code')).toHaveCount(1);
    await expect(page.locator('code.ticket__code').first()).toHaveText(code);
    await expect(page.getByText(TXT.ticketsValidBadge).first()).toBeVisible();
  });

  test('@R38 @R39 @R40 @R41 @R42 @R52 @R53 keyboard-only admin journey: log in, create an event, edit it, then cancel it through the dialog', async ({
    page,
    admin,
  }) => {
    test.setTimeout(150_000);
    const suffix = toPersianDigits((Date.now() + 7) % 100000);
    const title = `کارگاه آزمون کیبورد ${suffix}`;
    const editedTitle = `${title} ویرایش‌شده`;
    const startDate = jalaliDateString(9);

    // --- admin login with the keyboard ------------------------------------------------------
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: TXT.loginHeading, level: 1 })).toBeVisible();
    await tabType(page, 'login-email', admin.email);
    await tabType(page, 'login-password', admin.password);
    await tabTo(
      page,
      'login submit button',
      (info) => info.isSubmit && info.text === TXT.loginSubmit,
      6,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/admin\/events$/, { timeout: 15_000 });

    // The admin list renders a skeleton while the first query is pending, and every «رویداد جدید»
    // LinkButton lives in a post-load branch. Wait for the real content before spending the tab
    // budget, otherwise the Tabs cycle header/footer and never reach a CTA that is not in the DOM.
    await expect(
      page.getByRole('link', { name: TXT.adminNewEventCta }).first(),
    ).toBeVisible();

    // --- create: open the form and fill it field by field ------------------------------------
    await tabTo(
      page,
      'new event link',
      (info) => info.tag === 'A' && info.text === TXT.adminNewEventCta,
      40,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/admin\/events\/new$/);
    await expect(page.getByRole('heading', { name: TXT.adminNewEventTitle, level: 1 })).toBeVisible();

    await tabType(page, 'event-title', title);
    await tabType(page, 'event-description', 'توضیح کوتاه آزمون کیبورد برای رویداد جدید.');
    await tabType(page, 'event-venue', 'سالن کیبورد');
    await tabType(page, 'event-start-date', startDate);
    await tabType(page, 'event-start-time', '18:00');
    await tabType(page, 'event-end-date', startDate);
    await tabType(page, 'event-end-time', '20:00');
    await tabType(page, 'event-price', '40000');

    // Publish status: the checked radio is the tab stop; ArrowDown selects «منتشرشده».
    await tabTo(page, 'status radio group', (info) => info.id === 'event-status-draft', 5);
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#event-status-published')).toBeChecked();

    await tabType(page, 'event-rows', '1');
    await tabType(page, 'event-seats-per-row', '4');
    await tabTo(
      page,
      'create event submit button',
      (info) => info.isSubmit && info.text === TXT.adminSubmitEvent,
      6,
    );
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/admin\/events$/, { timeout: 15_000 });
    await expect(page.getByText(TXT.adminEventCreatedFlash(title))).toBeVisible();
    const createdRow = page.locator('tr[data-event-id]').filter({ hasText: title });
    await expect(createdRow).toBeVisible();

    // --- edit: Tab to the new row's «ویرایش» link, change the title, save ------------------
    await tabTo(
      page,
      'edit link of the new event row',
      (info) =>
        info.tag === 'A' &&
        info.text === TXT.adminEditLabel &&
        (info.rowText ?? '').includes(title),
      80,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/admin\/events\/[0-9a-z-]+\/edit$/i);
    await expect(page.getByRole('heading', { name: TXT.adminEditEventTitle, level: 1 })).toBeVisible();

    await tabTo(page, 'edit title input', (info) => info.id === 'event-title', 60);
    await page.keyboard.press('Control+A');
    await page.keyboard.type(editedTitle);
    await expect(page.locator('#event-title')).toHaveValue(editedTitle);

    await tabTo(
      page,
      'save changes button',
      (info) => info.isSubmit && info.text === TXT.adminSaveChanges,
      40,
    );
    await page.keyboard.press('Enter');
    await expect(page.getByText(TXT.adminSavedAlert)).toBeVisible({ timeout: 15_000 });

    // The saved alert takes focus; Shift+Tab walks back to the «بازگشت به فهرست رویدادها» link.
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.className ?? ''))
      .toContain('admin-alert-focus');
    await shiftTabTo(
      page,
      'back to events list link',
      (info) => info.tag === 'A' && info.text === TXT.adminBackToEvents,
      12,
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/admin\/events$/);
    const editedRow = page.locator('tr[data-event-id]').filter({ hasText: editedTitle });
    await expect(editedRow).toBeVisible();

    // --- cancel: Tab to the row's «لغو رویداد» button, confirm in the dialog ---------------
    await tabTo(
      page,
      'cancel button of the edited event row',
      (info) =>
        info.tag === 'BUTTON' &&
        info.text === TXT.adminCancelEventLabel &&
        (info.rowText ?? '').includes(editedTitle),
      80,
    );
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: TXT.adminCancelEventLabel });
    await expect(dialog).toBeVisible();

    await tabTo(
      page,
      'confirm cancel button in dialog',
      (info) => info.tag === 'BUTTON' && info.text === TXT.adminCancelConfirm,
      6,
    );
    await page.keyboard.press('Enter');
    await expect(page.getByText(TXT.adminEventCancelledFlash(editedTitle))).toBeVisible({
      timeout: 15_000,
    });
    await expect(editedRow).toContainText(TXT.adminStatusCancelled);
    const focusedAfter = await readFocus(page);
    expect(focusedAfter.isBody).toBe(false);
  });
});
