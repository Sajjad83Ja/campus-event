// Reduced motion (R58, Should): with `prefers-reduced-motion: reduce` the UI drops its
// transitions/animations (base.css sets 0.01ms globally, payment/admin add `animation: none` /
// `transition: none`) and smooth scrolling is disabled. The same properties are measured first
// under `no-preference` to prove the override is real.
import { test, expect } from './support/fixtures';
import type { Page } from '@playwright/test';
import { getSeededEvents, loginAsAdmin, openEvent, seatButton, selectAvailableSeats } from './support/helpers';
import { TXT } from './support/text';

const FILTER_SUBMIT = 'form.filter-panel__form button[type="submit"]';

async function motionSnapshot(
  page: Page,
  selector: string,
): Promise<{ transitionSeconds: number; animationSeconds: number; scrollBehavior: string }> {
  return page.evaluate((target) => {
    const element = document.querySelector(target);
    if (!element) throw new Error(`motion snapshot target not found: ${target}`);
    const style = window.getComputedStyle(element);
    const html = window.getComputedStyle(document.documentElement);
    const maxSeconds = (value: string): number =>
      Math.max(
        0,
        ...value
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => {
            const numeric = Number.parseFloat(part);
            if (Number.isNaN(numeric)) return 0;
            return part.endsWith('ms') ? numeric / 1000 : numeric;
          }),
      );
    return {
      transitionSeconds: maxSeconds(style.transitionDuration),
      animationSeconds: maxSeconds(style.animationDuration),
      scrollBehavior: html.scrollBehavior,
    };
  }, selector);
}

test.describe('prefers-reduced-motion', () => {
  test('@R58 reduce disables transitions/animations and smooth scrolling across events, seat map and admin', async ({
    page,
    admin,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);

    // --- baseline: normal motion has real transitions -------------------------------------
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await expect(page.locator('section.featured')).toBeVisible();
    expect(
      await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches),
    ).toBe(false);
    const normalButton = await motionSnapshot(page, FILTER_SUBMIT);
    expect(
      normalButton.transitionSeconds,
      'the primary button should animate under no-preference',
    ).toBeGreaterThan(0.05);

    // --- reduced motion on the events list ------------------------------------------------
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect
      .poll(() => page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches))
      .toBe(true);
    const reducedButton = await motionSnapshot(page, FILTER_SUBMIT);
    expect(reducedButton.transitionSeconds).toBeLessThanOrEqual(0.001);
    expect(reducedButton.animationSeconds).toBeLessThanOrEqual(0.001);
    expect(reducedButton.scrollBehavior).toBe('auto');

    // --- reduced motion on the seat map ---------------------------------------------------
    await openEvent(page, events.ui.id);
    // Select via the shared helper: it pins the seat id before clicking, so the assertion targets
    // that seat instead of re-resolving `[aria-pressed="false"]` onto the next unselected seat.
    const [pickedSeat] = await selectAvailableSeats(page, 1);
    await expect(seatButton(page, pickedSeat!.id)).toHaveAttribute('aria-pressed', 'true');
    const reducedSeat = await motionSnapshot(page, '.seat');
    expect(reducedSeat.transitionSeconds).toBeLessThanOrEqual(0.001);
    expect(reducedSeat.animationSeconds).toBeLessThanOrEqual(0.001);

    // --- reduced motion on the admin pages (admin.css sets transition: none) --------------
    await page.context().clearCookies();
    await loginAsAdmin(page, admin);
    await expect(
      page.getByRole('heading', { name: TXT.adminEventsTitle, level: 1 }),
    ).toBeVisible();
    const reducedNav = await motionSnapshot(page, '.admin-nav__link');
    // base.css applies `transition-duration: 0.01ms !important` to `*`, which wins the cascade
    // over admin.css's non-important `transition: none`, so the computed value is 0.00001s
    // rather than a literal 0. Both are visually instantaneous; assert the reduced threshold.
    expect(reducedNav.transitionSeconds).toBeLessThanOrEqual(0.001);
    expect(reducedNav.animationSeconds).toBeLessThanOrEqual(0.001);

    // Leaving reduced motion restores the normal transition duration.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect
      .poll(async () => (await motionSnapshot(page, '.admin-nav__link')).transitionSeconds)
      .toBeGreaterThan(0.05);
  });
});
