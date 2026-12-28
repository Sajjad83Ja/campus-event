// Admin cancel -> refunded ticket (R40, R36): an admin creates a fresh published event through the
// admin UI, a brand-new student finds it, holds one seat and pays with the success card, the admin
// cancels the event through the confirmation dialog, and the student's «بلیت‌های من» shows the
// ticket as a refunded stub with the simulated refund amount in Persian digits. Afterwards the
// cancelled event is no longer bookable (public detail 404, no seat map, hold rejected with 409
// EVENT_CANCELLED) and the sold seat stays sold on the admin row.
// Covers R40, R36, R49, R38, R26, R34.
import { test, expect } from './support/fixtures';
import {
  CARD_SUCCESS,
  USER_NAME,
  adminEventRow,
  holdSelectedSeats,
  jalaliDateString,
  loginAsAdmin,
  loginViaUi,
  newUser,
  openEvent,
  payWithCard,
  proceedToGateway,
  registerViaUi,
  selectAvailableSeats,
  toPersianDigits,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('admin cancel and refunded tickets', () => {
  test('@R40 @R36 @R49 @R38 @R26 @R34 admin creates a published event, a student pays, admin cancels it, and the student sees the refunded ticket', async ({
    page,
    admin,
    state,
  }) => {
    test.setTimeout(180_000);
    // Unique per run so the shared E2E database never collides with seeded or earlier events.
    const suffix = `${toPersianDigits(Date.now() % 1_000_000)}${toPersianDigits(
      Math.floor(Math.random() * 1000),
    )}`;
    const title = `کارگاه بازپرداخت بلیت ${suffix}`;

    // --- 1. Admin creates a new published event (2 rows x 5 seats, 50,000 Toman per seat) -----
    await loginAsAdmin(page, admin);
    await expect(page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 })).toBeVisible();
    await page.getByRole('link', { name: TXT.adminNewEventCta }).click();
    await expect(page).toHaveURL(/\/admin\/events\/new$/);
    await expect(page.getByRole('heading', { name: TXT.adminNewEventTitle, level: 1 })).toBeVisible();

    const startDate = jalaliDateString(9);
    await page.locator('#event-title').fill(title);
    await page
      .locator('#event-description')
      .fill('توضیح کوتاه برای آزمون سرتاسری لغو رویداد و بازپرداخت بلیت.');
    await page.locator('#event-venue').fill('سالن آزمون بازپرداخت');
    await page.locator('#event-start-date').fill(startDate);
    await page.locator('#event-start-time').fill('18:00');
    await page.locator('#event-end-date').fill(startDate);
    await page.locator('#event-end-time').fill('20:00');
    await page.locator('#event-price').fill('50000');
    await page.locator('#event-rows').fill('2');
    await page.locator('#event-seats-per-row').fill('5');
    await page.locator('#event-status-published').check();
    await page.getByRole('button', { name: TXT.adminSubmitEvent, exact: true }).click();

    await expect(page).toHaveURL(/\/admin\/events$/, { timeout: 15_000 });
    await expect(page.getByText(TXT.adminEventCreatedFlash(title))).toBeVisible();
    const createdRow = adminEventRow(page, title);
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText(TXT.adminEventPublishedBadge);
    const eventId = await createdRow.getAttribute('data-event-id');
    expect(eventId).toBeTruthy();
    const eventPath = `/events/${encodeURIComponent(eventId as string)}`;

    // --- 2. A fresh student finds the event, holds one seat and pays successfully -------------
    await page.context().clearCookies();
    const student = newUser('refund');
    await registerViaUi(page, student, /\/tickets$/);
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();

    // The freshly published event is offered on the public events page.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
    const publicList = page.getByRole('list', { name: TXT.eventsListLabel });
    await expect(publicList).toBeVisible();
    await expect(publicList).toContainText(title);

    await openEvent(page, eventId as string);
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    const seats = await selectAvailableSeats(page, 1);
    expect(seats).toHaveLength(1);
    const seatId = seats[0]?.id;
    expect(seatId).toBeTruthy();
    await holdSelectedSeats(page);
    await proceedToGateway(page);
    await payWithCard(page, CARD_SUCCESS);
    await expect(page.getByRole('heading', { name: TXT.resultSuccessTitle })).toBeVisible({
      timeout: 20_000,
    });
    // The success result page issues exactly one ticket code for the single seat.
    const resultCodes = page.locator('.result__code');
    await expect(resultCodes).toHaveCount(1);
    const ticketCode = (await resultCodes.first().innerText()).trim();
    expect(ticketCode.length).toBeGreaterThan(3);

    // --- 3. Admin cancels that event through the confirmation dialog --------------------------
    await page.context().clearCookies();
    await loginAsAdmin(page, admin);
    await expect(page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 })).toBeVisible();
    const rowBeforeCancel = adminEventRow(page, title);
    await expect(rowBeforeCancel).toBeVisible();
    await expect(rowBeforeCancel).not.toContainText(TXT.adminStatusCancelled);
    await rowBeforeCancel
      .getByRole('button', { name: TXT.adminCancelEventLabel, exact: true })
      .click();
    const dialog = page.getByRole('dialog', { name: TXT.adminCancelEventLabel });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(title);
    await dialog.getByRole('button', { name: TXT.adminCancelConfirm, exact: true }).click();

    await expect(page.getByText(TXT.adminEventCancelledFlash(title))).toBeVisible({
      timeout: 15_000,
    });
    const cancelledRow = adminEventRow(page, title);
    await expect(cancelledRow).toContainText(TXT.adminStatusCancelled);
    await expect(
      cancelledRow.getByRole('button', { name: TXT.adminCancelEventLabel, exact: true }),
    ).toBeDisabled();
    // R40: the sold seat stays sold after cancellation (1 sold, 9 still available of 10).
    const seatStats = cancelledRow.locator('.admin-seat-stats > div');
    await expect(seatStats.filter({ hasText: TXT.seatSold }).locator('dd')).toHaveText(
      toPersianDigits(1),
    );
    await expect(seatStats.filter({ hasText: TXT.adminSeatStatAvailable }).locator('dd')).toHaveText(
      toPersianDigits(9),
    );

    // R40: the paid order became a simulated refund on the admin reservations page.
    await page.getByRole('link', { name: TXT.adminReservationsTitle, exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/reservations$/);
    await expect(
      page.getByRole('heading', { name: TXT.adminReservationsTitle, level: 1 }),
    ).toBeVisible();
    await page.locator('#admin-reservation-event-filter').selectOption(eventId as string);
    await page.locator('#admin-reservation-status-filter').selectOption('refunded');
    await expect(page).toHaveURL(/status=refunded/);
    const refundedOrder = page.locator('tr[data-order-id]').filter({ hasText: student.email });
    await expect(refundedOrder).toHaveCount(1, { timeout: 15_000 });
    await expect(refundedOrder).toContainText(USER_NAME);
    await expect(refundedOrder).toContainText(title);
    await expect(refundedOrder).toContainText(TXT.adminOrderStatusRefunded);
    await expect(refundedOrder).toContainText(TXT.priceRefundEvent);

    // --- 4. Student's «بلیت‌های من» shows the ticket as a refunded stub (R36) ------------------
    await page.context().clearCookies();
    await loginViaUi(page, student.email, student.password, /\/tickets$/);
    await expect(page.getByRole('heading', { name: TXT.ticketsTitle, level: 1 })).toBeVisible();

    const refundedTicket = page.locator('article.ticket--refunded').filter({ hasText: title });
    await expect(refundedTicket).toHaveCount(1, { timeout: 15_000 });
    await expect(refundedTicket).toBeVisible();
    await expect(refundedTicket.getByRole('heading', { name: title, exact: true })).toBeVisible();
    // Refunded badge + invalidity note + simulated-refund stub label.
    await expect(refundedTicket.locator('.badge--refunded')).toHaveText(TXT.ticketsRefundedBadge);
    await expect(refundedTicket.locator('.ticket__refund-note')).toContainText(
      TXT.ticketsRefundedNote,
    );
    await expect(refundedTicket.locator('.ticket__stub-label')).toHaveText(
      TXT.ticketsRefundedStubLabel,
    );
    // Refunded amount: «مبلغ بازپرداخت:» + the paid price in Persian digits «۵۰٬۰۰۰ تومان».
    const refundAmount = refundedTicket.locator('.ticket__refund-amount');
    await expect(refundAmount).toContainText(TXT.ticketRefundAmountLabel);
    await expect(refundAmount.locator('b')).toHaveText(TXT.priceRefundEvent);
    expect(await refundAmount.locator('b').innerText()).toMatch(/^[۰-۹٬]+ تومان$/);
    // The ticket is no longer a valid one: no paid badge and the same code issued on the result page.
    await expect(refundedTicket.locator('.badge--paid')).toHaveCount(0);
    const ticketCodeCell = refundedTicket.locator('code.ticket__code');
    await expect(ticketCodeCell).toHaveText(ticketCode);
    await expect(ticketCodeCell).toHaveAttribute('dir', 'ltr');
    // R49: everything in the stub outside the LTR-isolated code is Persian text/digits (no Latin).
    const stubText = (await refundedTicket.innerText()).replace(ticketCode, '');
    expect(stubText).not.toMatch(/[A-Za-z0-9]/);

    // --- 5. The cancelled event is no longer bookable (R40) -----------------------------------
    // Public detail answers 404 for cancelled events: the UI shows «رویداد پیدا نشد», no seat map.
    await page.goto(eventPath);
    await expect(page.getByRole('heading', { name: TXT.eventNotFound, level: 1 })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('button[data-seat-id]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: TXT.holdButton, exact: true })).toHaveCount(0);

    // The public events list no longer offers the cancelled event.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();
    const publicListAfterCancel = page.getByRole('list', { name: TXT.eventsListLabel });
    await expect(publicListAfterCancel).toBeVisible();
    await expect(publicListAfterCancel).not.toContainText(title);

    // A new hold for the cancelled event is rejected with 409 EVENT_CANCELLED and a Persian
    // message. The student session is still active, so this reuses its cookies from the browser
    // context plus the CSRF double-submit token the SPA itself sends (negative check only).
    const csrfCookie = (await page.context().cookies()).find((cookie) => cookie.name === 'csrf');
    expect(csrfCookie, 'csrf cookie should exist for the signed-in student').toBeTruthy();
    const holdAttempt = await page.request.post('/api/holds', {
      headers: { Origin: state.defaultBaseUrl, 'X-CSRF-Token': csrfCookie?.value ?? '' },
      data: { eventId, seatIds: [seatId] },
    });
    expect(holdAttempt.status()).toBe(409);
    const holdError = (await holdAttempt.json()) as {
      error: { code: string; message: string };
    };
    expect(holdError.error.code).toBe('EVENT_CANCELLED');
    expect(holdError.error.message).toBe(TXT.apiEventCancelled);
  });
});
