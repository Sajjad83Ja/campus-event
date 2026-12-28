// Persian/RTL presentation checks (R49–R51): every rendered page must declare
// <html lang="fa" dir="rtl">, and visible text outside explicit LTR tokens (card numbers,
// emails, ticket codes, order ids, `code` elements) must not contain untranslated Latin words.
// Only documented technical tokens (CVV/CVV2) are allow-listed.
//
// Latin digits outside LTR tokens are collected separately as triage findings (R50's concrete
// list — prices, dates, counts, countdowns, totals — is asserted explicitly in the specs); they
// are reported for review instead of failing, because documented LTR format examples such as
// the card expiry «12/34» intentionally mirror the value the LTR input expects.
import { expect, type Page } from '@playwright/test';

const DEFAULT_ALLOWED_LATIN = ['CVV2', 'CVV'];

export interface LatinFinding {
  kind: 'word' | 'digit';
  token: string;
  context: string;
}

export async function findLatinText(
  page: Page,
  allowed: readonly string[] = DEFAULT_ALLOWED_LATIN,
): Promise<LatinFinding[]> {
  return page.evaluate((allowList) => {
    const findings: LatinFinding[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const text = (node.textContent ?? '').trim();
      const parent = node.parentElement;
      if (text && parent && parent.getClientRects().length > 0) {
        const ltrScoped = parent.closest('code, [dir="ltr"], script, style, noscript, textarea');
        if (!ltrScoped) {
          let cleaned = text;
          for (const token of allowList) cleaned = cleaned.split(token).join('');
          cleaned = cleaned.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '');
          const word = /[A-Za-z]{2,}/.exec(cleaned);
          const digit = /[0-9]/.exec(cleaned);
          if (word) {
            findings.push({ kind: 'word', token: word[0], context: text.slice(0, 80) });
          } else if (digit) {
            findings.push({ kind: 'digit', token: digit[0], context: text.slice(0, 80) });
          }
        }
      }
      node = walker.nextNode();
    }
    return findings;
  }, [...allowed]);
}

/**
 * Asserts the Persian RTL shell and that no untranslated Latin words are visible. Returns any
 * Latin-digit triage findings so the caller can log them.
 */
export async function assertPersianRtl(
  page: Page,
  label: string,
): Promise<{ latinDigits: LatinFinding[] }> {
  await expect(page.locator('html'), `${label}: <html lang>`).toHaveAttribute('lang', 'fa');
  await expect(page.locator('html'), `${label}: <html dir>`).toHaveAttribute('dir', 'rtl');
  const findings = await findLatinText(page);
  const words = findings.filter((finding) => finding.kind === 'word');
  expect(
    words,
    `${label}: untranslated Latin text outside LTR tokens: ${JSON.stringify(words)}`,
  ).toEqual([]);
  const latinDigits = findings.filter((finding) => finding.kind === 'digit');
  if (latinDigits.length > 0) {
    console.log(`[persian:triage] ${label}: Latin digits in visible text: ${JSON.stringify(latinDigits)}`);
  }
  return { latinDigits };
}
