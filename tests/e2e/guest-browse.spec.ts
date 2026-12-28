// Guest browsing: published event list, search and Jalali date filters (Persian + Latin digits),
// empty state and Persian/RTL presentation. Covers R10–R13, R49–R51.
import { test, expect } from './support/fixtures';
import {
  JALALI_DATETIME_RE,
  getSeededEvents,
  jalaliDateString,
  toPersianDigits,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('guest browse and discovery', () => {
  test('@smoke @R10 @R49 @R50 @R51 guest sees the published programme in a Persian RTL shell with Persian prices and Jalali dates', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.locator('html')).toHaveAttribute('lang', 'fa');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { name: TXT.eventsTitle, level: 1 })).toBeVisible();

    // The soonest event is promoted to the featured playbill with its price in Persian digits.
    const featured = page.locator('section.featured');
    await expect(featured.getByRole('heading', { name: TXT.eventAi })).toBeVisible();
    await expect(featured.getByText(TXT.priceAi).first()).toBeVisible();
    await expect(featured.getByRole('link', { name: new RegExp(TXT.featuredCta) })).toBeVisible();

    // The ruled list shows the remaining published events with prices and Jalali date-times.
    const list = page.getByRole('list', { name: TXT.eventsListLabel });
    await expect(list).toBeVisible();

    const uiRow = list.getByRole('listitem').filter({ hasText: TXT.eventUi });
    await expect(uiRow).toBeVisible();
    await expect(uiRow.getByText(TXT.priceUi)).toBeVisible();
    await expect(uiRow).toContainText(JALALI_DATETIME_RE);

    const poetryRow = list.getByRole('listitem').filter({ hasText: TXT.eventPoetry });
    await expect(poetryRow).toBeVisible();
    await expect(poetryRow.getByText(TXT.priceFree)).toBeVisible();
    await expect(poetryRow).toContainText(JALALI_DATETIME_RE);

    // Seat counts are rendered with Persian digits only.
    await expect(uiRow).toContainText(/[۰-۹]+ صندلی موجود/);
  });

  test('@R10 @R11 @R50 @R51 search, Persian-digit and Latin-digit date ranges filter the list; unknown query shows the empty state', async ({
    page,
  }) => {
    await page.goto('/');
    const list = page.getByRole('list', { name: TXT.eventsListLabel });
    const filterButton = page.getByRole('button', { name: TXT.applyFilters, exact: true });
    const fromInput = page.locator('#filter-from');
    const toInput = page.locator('#filter-to');
    const qInput = page.locator('#filter-q');

    // Search «هوش» narrows the list to the AI conference.
    await qInput.fill(TXT.searchTermAi);
    await filterButton.click();
    await expect(page).toHaveURL(/[?&]q=/);
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventAi })).toBeVisible();
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventUi })).toHaveCount(0);

    // Clearing filters restores the programme.
    await page.getByRole('button', { name: TXT.clearFilters, exact: true }).click();
    await expect(page).not.toHaveURL(/[?&]q=/);
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventUi })).toBeVisible();

    // Persian-digit Jalali range around the AI conference (today+3): today+1 .. today+6.
    const fromLatin = jalaliDateString(1);
    const toLatin = jalaliDateString(6);
    await fromInput.fill(toPersianDigits(fromLatin));
    await toInput.fill(toPersianDigits(toLatin));
    await filterButton.click();
    await expect(page).toHaveURL(/[?&]from=/);
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventAi })).toBeVisible();
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventUi })).toHaveCount(0);
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventPoetry })).toHaveCount(0);

    // Latin digits in the same numeric date fields are accepted and normalised for the query.
    await fromInput.fill(fromLatin);
    await toInput.fill(toLatin);
    await filterButton.click();
    await expect(page).toHaveURL(/[?&]from=/);
    const aiRow = list.getByRole('listitem').filter({ hasText: TXT.eventAi });
    await expect(aiRow).toBeVisible();
    await expect(list.getByRole('listitem').filter({ hasText: TXT.eventUi })).toHaveCount(0);
    // Displayed date/time still uses Persian digits.
    await expect(aiRow).toContainText(JALALI_DATETIME_RE);

    // A query that matches nothing shows the Persian filtered empty state.
    await page.getByRole('button', { name: TXT.clearFilters, exact: true }).click();
    // Wait until the unfiltered URL state has fully rendered (the form syncs from the URL in an
    // effect, so typing before this settles would be overwritten by that sync).
    await expect(page.locator('section.featured')).toBeVisible();
    await expect(qInput).toHaveValue('');
    await qInput.fill('رویداد-ناموجود-xyz');
    await filterButton.click();
    await expect(page.getByText(TXT.emptyFilteredTitle)).toBeVisible();
    await expect(list).toHaveCount(0);
  });

  test('@smoke @R10 @R51 guest opens an event detail page and sees the seat map legend and Jalali schedule', async ({
    page,
  }) => {
    const events = await getSeededEvents(page);
    await page.goto(`/events/${events.ai.id}`);

    await expect(page.getByRole('heading', { name: TXT.eventAi, level: 1 })).toBeVisible();
    await expect(page.getByRole('grid', { name: TXT.seatMapLabel })).toBeVisible();
    await expect(page.getByText(TXT.priceAi).first()).toBeVisible();

    // Jalali schedule on the playbill header (date + time in Persian digits).
    await expect(page.locator('.event-hero, .playbill').first()).toContainText(JALALI_DATETIME_RE);

    // Legend names every seat status in Persian (not colour alone).
    const legend = page.getByRole('list', { name: TXT.seatLegendLabel });
    await expect(legend).toContainText(TXT.seatAvailable);
    await expect(legend).toContainText(TXT.seatSelected);
    await expect(legend).toContainText(TXT.seatLegendHeld);
    await expect(legend).toContainText(TXT.seatSold);

    // Rows are labelled with Persian ordinals; available seats use the documented accessible
    // name «ردیف ۲، صندلی ۵، در دسترس» (R52). Earlier specs share the seeded database and may
    // hold or sell early seats, so assert the shape on the first seat that is actually available.
    await expect(page.getByRole('rowheader', { name: 'ردیف ۱' })).toBeVisible();
    const availableSeat = page.locator('button[data-seat-id][aria-pressed="false"]').first();
    await expect(availableSeat).toBeVisible();
    const seatAriaLabel = await availableSeat.getAttribute('aria-label');
    expect(seatAriaLabel).toMatch(
      new RegExp(`^ردیف [۰-۹]+، صندلی [۰-۹]+، ${TXT.seatAvailable}$`),
    );
  });
});
