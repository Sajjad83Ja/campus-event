// Form accessibility and usability (R53, R54): submitting an empty registration shows a
// role="alert" error summary at the top (focused), marks every invalid field with
// aria-invalid + aria-describedby pointing at a Persian error message, the password
// show/hide toggle is an accessible button, paste and password managers work (autocomplete
// hints), and there is no CAPTCHA. The login form mirrors the summary/alert behaviour.
import { test, expect } from './support/fixtures';
import { uniqueEmail } from './support/helpers';
import { TXT } from './support/text';
import type { Page } from '@playwright/test';

async function describedByText(page: Page, fieldId: string): Promise<string[]> {
  const ids = (await page.locator(`#${fieldId}`).getAttribute('aria-describedby')) ?? '';
  const idList = ids.split(/\s+/).filter(Boolean);
  expect(idList.length, `#${fieldId} should have aria-describedby ids`).toBeGreaterThan(0);
  const texts: string[] = [];
  for (const id of idList) {
    const target = page.locator(`[id="${id}"]`);
    await expect(target, `aria-describedby target #${id} should exist`).toHaveCount(1);
    texts.push(((await target.textContent()) ?? '').trim());
  }
  return texts;
}

test.describe('form validation and accessibility', () => {
  test('@R53 @R54 empty registration submit shows a focused alert summary at the top, invalid fields with described-by errors, a working password toggle and no CAPTCHA', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: TXT.registerHeading, level: 1 })).toBeVisible();

    // Submit with every field empty.
    await page.getByRole('button', { name: TXT.registerSubmit, exact: true }).click();

    const summary = page.locator('#error-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveAttribute('role', 'alert');
    await expect(summary).toContainText(TXT.errorSummaryTitle);

    // The summary sits above the first field and receives focus after the failed submit.
    const summaryBox = await summary.boundingBox();
    const firstFieldBox = await page.locator('#register-name').boundingBox();
    expect(summaryBox, 'error summary bounding box').not.toBeNull();
    expect(firstFieldBox, 'first field bounding box').not.toBeNull();
    expect(summaryBox!.y).toBeLessThan(firstFieldBox!.y);
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
      .toBe('error-summary');

    // Each error summary link points at its field.
    for (const fieldId of ['register-name', 'register-email', 'register-password']) {
      await expect(summary.locator(`a[href="#${fieldId}"]`)).toHaveCount(1);
    }

    // Every invalid field is marked aria-invalid and described by a Persian error message.
    for (const fieldId of ['register-name', 'register-email', 'register-password']) {
      const field = page.locator(`#${fieldId}`);
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      const descriptions = await describedByText(page, fieldId);
      const errorText = descriptions.join(' ');
      expect(errorText.length, `#${fieldId} described-by text`).toBeGreaterThan(0);
      expect(errorText, `#${fieldId} error should be Persian`).toMatch(/[\u0600-\u06FF]/);
    }
    await expect(page.locator('#register-name-error')).toBeVisible();

    // Password show/hide toggle: accessible name, aria-controls, aria-pressed, type switch.
    const password = page.locator('#register-password');
    const showToggle = page.getByRole('button', { name: TXT.showPassword, exact: true });
    await expect(password).toHaveAttribute('type', 'password');
    await expect(showToggle).toHaveAttribute('aria-controls', 'register-password');
    await expect(showToggle).toHaveAttribute('aria-pressed', 'false');
    await password.fill('E2ePass1234');
    await showToggle.click();
    await expect(password).toHaveAttribute('type', 'text');
    const hideToggle = page.getByRole('button', { name: TXT.hidePassword, exact: true });
    await expect(hideToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(password).toHaveValue('E2ePass1234');
    await hideToggle.click();
    await expect(password).toHaveAttribute('type', 'password');
    await expect(showToggle).toHaveAttribute('aria-pressed', 'false');

    // Password-manager friendly autocomplete hints.
    await expect(page.locator('#register-name')).toHaveAttribute('autocomplete', 'name');
    await expect(page.locator('#register-email')).toHaveAttribute('autocomplete', 'email');
    await expect(page.locator('#register-password')).toHaveAttribute('autocomplete', 'new-password');

    // Paste is not blocked: the clipboard content lands in the name field.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => navigator.clipboard.writeText('سارا محمدی'));
    await page.locator('#register-name').fill('');
    await page.locator('#register-name').click();
    await page.keyboard.press('Control+V');
    await expect(page.locator('#register-name')).toHaveValue('سارا محمدی');

    // No CAPTCHA of any kind on the registration page.
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(
      page.locator('[class*="captcha" i], [id*="captcha" i], [name*="captcha" i], [data-sitekey]'),
    ).toHaveCount(0);
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toMatch(/کپچا|captcha|recaptcha|hcaptcha|turnstile/i);
  });

  test('@R53 @R3 empty login submit shows the error summary and wrong credentials show the Persian invalid-credentials alert', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: TXT.loginHeading, level: 1 })).toBeVisible();

    // Empty submit -> error summary + aria-invalid on both fields.
    await page.getByRole('button', { name: TXT.loginSubmit, exact: true }).click();
    const summary = page.locator('#error-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toHaveAttribute('role', 'alert');
    await expect(summary).toContainText(TXT.errorSummaryTitle);
    await expect(page.locator('#login-email')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#login-password')).toHaveAttribute('aria-invalid', 'true');
    await expect.poll(() => page.evaluate(() => document.activeElement?.id ?? '')).toBe('error-summary');

    // Wrong credentials -> Persian alert (role="alert") with the documented copy.
    await page.locator('#login-email').fill(uniqueEmail('nobody'));
    await page.locator('#login-password').fill('WrongPass1234');
    await page.getByRole('button', { name: TXT.loginSubmit, exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: TXT.invalidCredentials });
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await expect(page).toHaveURL(/\/login$/);
  });
});
