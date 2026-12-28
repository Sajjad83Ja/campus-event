// Admin journeys: login with the runtime-seeded admin, create an event, edit its title/price,
// cancel it through the confirmation dialog, and filter reservations by event and status.
// Covers R38–R41, R50, R51.
import { test, expect } from './support/fixtures';
import {
  CARD_SUCCESS,
  JALALI_DATETIME_RE,
  adminEventRow,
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
  USER_NAME,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('admin event management', () => {
  test('@R38 @R39 @R40 @R50 @R51 admin creates an event, edits its title and price, then cancels it with confirmation', async ({
    page,
    admin,
  }) => {
    test.setTimeout(120_000);
    const suffix = toPersianDigits(Date.now() % 100000);
    const title = `کارگاه آزمون سرتاسری ${suffix}`;
    const editedTitle = `${title} ویرایش‌شده`;

    // Seeded admin logs in and lands on the admin events table.
    await loginAsAdmin(page, admin);
    await expect(
      page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole('table', { name: TXT.adminEventsCaption })).toBeVisible();

    // Create: open the new-event form and fill every required field.
    await page.getByRole('link', { name: TXT.adminNewEventCta }).click();
    await expect(page).toHaveURL(/\/admin\/events\/new$/);
    await expect(page.getByRole('heading', { name: TXT.adminNewEventTitle, level: 1 })).toBeVisible();

    const startDate = jalaliDateString(7);
    await page.locator('#event-title').fill(title);
    await page.locator('#event-description').fill('توضیح کوتاه برای آزمون سرتاسری مدیریت رویداد.');
    await page.locator('#event-venue').fill('سالن آزمون');
    await page.locator('#event-start-date').fill(startDate);
    await page.locator('#event-start-time').fill('19:00');
    await page.locator('#event-end-date').fill(startDate);
    await page.locator('#event-end-time').fill('21:00');
    await page.locator('#event-price').fill('50000');
    await page.locator('#event-rows').fill('2');
    await page.locator('#event-seats-per-row').fill('5');
    await page.locator('#event-status-published').check();

    await page.getByRole('button', { name: TXT.adminSubmitEvent, exact: true }).click();

    // Back on the list with the Persian flash toast and the new row (published).
    await expect(page).toHaveURL(/\/admin\/events$/, { timeout: 15_000 });
    await expect(page.getByText(TXT.adminEventCreatedFlash(title))).toBeVisible();
    const createdRow = adminEventRow(page, title);
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText(TXT.adminEventPublishedBadge);
    // The last numeric column is simulated revenue (sum of paid orders for the event), not the
    // per-seat price: a brand-new event has no paid orders, so it shows «۰ تومان».
    const zeroToman = `${toPersianDigits(0)} تومان`;
    await expect(createdRow).toContainText(zeroToman);
    const eventId = await createdRow.getAttribute('data-event-id');
    expect(eventId).toBeTruthy();

    // Edit: change the title and the price per seat, then save.
    await createdRow.getByRole('link', { name: TXT.adminEditLabel, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/events/${eventId}/edit$`));
    await expect(page.getByRole('heading', { name: TXT.adminEditEventTitle, level: 1 })).toBeVisible();
    await expect(page.locator('#event-title')).toHaveValue(title);
    // The edit form is where the per-seat price is shown (Persian digits): 50,000 Toman.
    await expect(page.locator('#event-price')).toHaveValue(toPersianDigits(50000));

    await page.locator('#event-title').fill(editedTitle);
    await page.locator('#event-price').fill('75000');
    const saveButton = page.getByRole('button', { name: TXT.adminSaveChanges, exact: true });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(page.getByText(TXT.adminSavedAlert)).toBeVisible({ timeout: 15_000 });

    // Back on the list the row shows the edited title and still-zero revenue (no paid orders).
    await page.getByRole('link', { name: TXT.adminBackToEvents }).click();
    await expect(page).toHaveURL(/\/admin\/events$/);
    const editedRow = adminEventRow(page, editedTitle);
    await expect(editedRow).toBeVisible();
    await expect(editedRow).toContainText(zeroToman);
    // The edited title contains the original as a substring, so match the exact title cell.
    const originalTitleRows = page
      .locator('tr[data-event-id]')
      .filter({ has: page.getByText(title, { exact: true }) });
    await expect(originalTitleRows).toHaveCount(0);

    // Cancel: confirmation dialog first, then the Persian toast + cancelled badge.
    await editedRow.getByRole('button', { name: TXT.adminCancelEventLabel, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: TXT.adminCancelEventLabel });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(editedTitle);
    await dialog.getByRole('button', { name: TXT.adminCancelConfirm, exact: true }).click();

    await expect(page.getByText(TXT.adminEventCancelledFlash(editedTitle))).toBeVisible({
      timeout: 15_000,
    });
    const cancelledRow = adminEventRow(page, editedTitle);
    await expect(cancelledRow).toContainText(TXT.adminStatusCancelled);
    const cancelButton = cancelledRow.getByRole('button', {
      name: TXT.adminCancelEventLabel,
      exact: true,
    });
    await expect(cancelButton).toBeDisabled();
    await expect(cancelledRow).toContainText(TXT.adminCancelDisabled);
  });

  test('@R41 @R38 @R50 @R51 admin filters reservations by event and order status, including the empty filtered state', async ({
    page,
    admin,
  }) => {
    test.setTimeout(120_000);
    const events = await getSeededEvents(page);

    // A student buys one seat on the UI workshop (85,000 Toman) so a paid reservation exists.
    const student = newUser('resv');
    await registerViaUi(page, student);
    await openEvent(page, events.ui.id);
    await selectAvailableSeats(page, 1);
    await holdSelectedSeats(page);
    await proceedToGateway(page);
    await payWithCard(page, CARD_SUCCESS);
    await expect(page.getByRole('heading', { name: TXT.resultSuccessTitle })).toBeVisible();

    // Swap the student session for the seeded admin session.
    await page.context().clearCookies();
    await loginAsAdmin(page, admin);

    // Admin navigation -> reservations table with the read-only note.
    await page.getByRole('link', { name: TXT.adminReservationsTitle, exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/reservations$/);
    await expect(page.getByRole('heading', { name: TXT.adminReservationsTitle, level: 1 })).toBeVisible();
    await expect(page.getByRole('table', { name: TXT.adminReservationsCaption })).toBeVisible();
    await expect(page.getByText(TXT.adminReadonlyNote)).toBeVisible();

    // Filter by the UI workshop and paid status: the student's paid reservation is listed.
    const eventFilter = page.locator('#admin-reservation-event-filter');
    const statusFilter = page.locator('#admin-reservation-status-filter');
    await eventFilter.selectOption(events.ui.id);
    await statusFilter.selectOption('paid');
    await expect(page).toHaveURL(/eventId=/);
    await expect(page).toHaveURL(/status=paid/);

    const rows = page.locator('tr[data-order-id]');
    await expect(rows.first()).toBeVisible({ timeout: 15_000 });
    const paidRow = rows.filter({ hasText: student.email });
    await expect(paidRow).toHaveCount(1);
    await expect(paidRow).toContainText(USER_NAME);
    await expect(paidRow).toContainText(TXT.eventUi);
    await expect(paidRow).toContainText(TXT.adminOrderStatusPaid);
    await expect(paidRow).toContainText(TXT.priceUi);
    await expect(paidRow).toContainText(JALALI_DATETIME_RE);
    const rowCount = await rows.count();
    expect(rowCount).toBeGreaterThanOrEqual(1);
    await expect(
      page.getByText(`${toPersianDigits(rowCount)} ${TXT.adminReservationCountSuffix}`),
    ).toBeVisible();

    // A different event with no paid reservations shows the Persian empty filtered state.
    await eventFilter.selectOption(events.poetry.id);
    await expect(page.getByText(TXT.adminReservationsEmptyFiltered)).toBeVisible({
      timeout: 15_000,
    });
    await expect(rows).toHaveCount(0);

    // Clearing the filters restores the unfiltered list (the paid row is back).
    // Two «پاک‌کردن فیلترها» buttons exist (the filter bar and the empty-state StateView), so
    // scope the click to the empty state that is currently shown.
    const emptyState = page.locator('.state-view--empty');
    await expect(emptyState).toContainText(TXT.adminReservationsEmptyFiltered);
    await emptyState.getByRole('button', { name: TXT.adminClearFilters, exact: true }).click();
    await expect(page).not.toHaveURL(/eventId=/);
    await expect(page).not.toHaveURL(/status=/);
    await expect(rows.filter({ hasText: student.email })).toHaveCount(1);
  });
});
