// Seat-map keyboard and ARIA contract (R52) on the poetry-night event (6 x 10 seats, not used
// by the purchase specs): Tab reaches the grid, arrow keys move focus in RTL order with a
// visible focus ring, seats are at least 24x24 CSS px, the accessible name is
// «ردیف ۲، صندلی ۵، در دسترس», Enter/Space toggle aria-pressed, and a held seat becomes
// aria-disabled="true" named «…، رزروشده». Uses real Tab/arrow/Enter/Space key presses.
import { test, expect } from './support/fixtures';
import {
  getSeededEvents,
  newUser,
  openEvent,
  readFocus,
  registerViaUi,
  seatButton,
  seatMap,
  tabTo,
} from './support/helpers';
import { TXT } from './support/text';

test.describe('seat map keyboard interaction', () => {
  test('@R52 @R50 @R15 seats expose the documented accessible names, sizes, roving focus, arrow navigation, toggle keys and held state', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const events = await getSeededEvents(page);
    const user = newUser('seats');
    await registerViaUi(page, user);

    await openEvent(page, events.poetry.id);
    await expect(page.getByRole('heading', { name: TXT.eventPoetry, level: 1 })).toBeVisible();

    // Documented accessible name for an available seat.
    const target = page.getByRole('button', {
      name: `ردیف ۲، صندلی ۵، ${TXT.seatAvailable}`,
      exact: true,
    });
    await expect(target).toBeVisible();
    const targetId = await target.getAttribute('data-seat-id');
    expect(targetId).toBeTruthy();

    // Every seat button is at least 24x24 CSS px (WCAG 2.5.8 target size).
    const seats = page.locator('button[data-seat-id]');
    await expect(seats).toHaveCount(60);
    const sizes = await seats.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          label: element.getAttribute('aria-label') ?? '',
          width: rect.width,
          height: rect.height,
        };
      }),
    );
    const tooSmall = sizes.filter((size) => size.width < 24 || size.height < 24);
    expect(tooSmall, `seats smaller than 24x24 CSS px: ${JSON.stringify(tooSmall)}`).toEqual([]);

    // Tab from the map toolbar reaches the first available seat (roving tabindex).
    await page.getByRole('button', { name: TXT.refreshMap }).focus();
    const first = await tabTo(page, 'first seat in the grid', (info) => info.dataSeatId !== null, 5);
    expect(first.ariaLabel).toBe(`ردیف ۱، صندلی ۱، ${TXT.seatAvailable}`);

    // Visible focus ring on the keyboard-focused seat.
    const ring = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement;
      const style = window.getComputedStyle(element);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: Number.parseFloat(style.outlineWidth),
        outlineColor: style.outlineColor,
        boxShadow: style.boxShadow,
      };
    });
    expect(ring.outlineStyle).toBe('solid');
    expect(ring.outlineWidth).toBeGreaterThanOrEqual(2);
    expect(ring.outlineColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(ring.boxShadow).not.toBe('none');

    const focusedLabel = async (): Promise<string> => (await readFocus(page)).ariaLabel;
    const arrow = async (key: string, expectedLabel: string): Promise<void> => {
      await page.keyboard.press(key);
      await expect
        .poll(focusedLabel, { message: `after ${key}` })
        .toBe(expectedLabel);
    };

    // RTL arrow semantics: ArrowLeft = next seat, ArrowRight = previous; Up/Down same column.
    await arrow('ArrowLeft', `ردیف ۱، صندلی ۲، ${TXT.seatAvailable}`);
    await arrow('ArrowRight', `ردیف ۱، صندلی ۱، ${TXT.seatAvailable}`);
    await arrow('ArrowDown', `ردیف ۲، صندلی ۱، ${TXT.seatAvailable}`);
    await arrow('ArrowUp', `ردیف ۱، صندلی ۱، ${TXT.seatAvailable}`);
    await arrow('End', `ردیف ۱، صندلی ۱۰، ${TXT.seatAvailable}`);
    await arrow('Home', `ردیف ۱، صندلی ۱، ${TXT.seatAvailable}`);
    await arrow('ArrowDown', `ردیف ۲، صندلی ۱، ${TXT.seatAvailable}`);
    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('ArrowLeft');
    }
    await expect.poll(focusedLabel).toBe(`ردیف ۲، صندلی ۵، ${TXT.seatAvailable}`);

    // Enter selects, Space deselects, Enter selects again (aria-pressed + label change).
    const targetButton = seatButton(page, targetId as string);
    await page.keyboard.press('Enter');
    await expect(targetButton).toHaveAttribute('aria-pressed', 'true');
    await expect(targetButton).toHaveAttribute('aria-label', `ردیف ۲، صندلی ۵، ${TXT.seatSelected}`);

    await page.keyboard.press('Space');
    await expect(targetButton).toHaveAttribute('aria-pressed', 'false');
    await expect(targetButton).toHaveAttribute('aria-label', `ردیف ۲، صندلی ۵، ${TXT.seatAvailable}`);

    await page.keyboard.press('Enter');
    await expect(targetButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('aside.selection-panel')).toContainText('جمع (۱ صندلی)');

    // Tab on to the hold button and activate it with Enter.
    const holdButton = await tabTo(
      page,
      'hold button',
      (info) => info.tag === 'BUTTON' && info.text === TXT.holdButton,
      8,
    );
    expect(holdButton.tag).toBe('BUTTON');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/checkout\/[0-9a-z-]+/i, { timeout: 15_000 });
    await expect(page.getByRole('heading', { name: TXT.checkoutTitle, level: 1 })).toBeVisible();

    // Back on the seat map the held seat is aria-disabled and named «…، رزروشده».
    await openEvent(page, events.poetry.id);
    const held = page.getByRole('button', { name: `ردیف ۲، صندلی ۵، ${TXT.seatHeld}`, exact: true });
    await expect(held).toBeVisible();
    await expect(held).toHaveAttribute('aria-disabled', 'true');
    await expect(held).not.toHaveAttribute('aria-pressed', /.*/);
    await expect(seatMap(page)).toBeVisible();
  });
});
