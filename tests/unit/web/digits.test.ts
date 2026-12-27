// @R50 — Persian digits, digit normalisation and Toman formatting (web re-exports + web-only helpers).
import { describe, expect, it } from 'vitest';

import {
  ARABIC_INDIC_DIGITS,
  PERSIAN_DIGITS,
  THOUSANDS_SEPARATOR,
  TOMAN_SUFFIX,
  formatToman,
  normalizeDigits,
  toPersianDigits,
} from '../../../src/web/src/lib/digits';
import { formatNumber } from '../../../src/web/src/lib/format';

describe('digits (@R50)', () => {
  it('exposes the canonical digit alphabets and separators', () => {
    expect(PERSIAN_DIGITS).toBe('۰۱۲۳۴۵۶۷۸۹');
    expect(ARABIC_INDIC_DIGITS).toBe('٠١٢٣٤٥٦٧٨٩');
    expect(THOUSANDS_SEPARATOR).toBe('\u066C');
    expect(TOMAN_SUFFIX).toBe(' تومان');
  });

  it('toPersianDigits maps every Latin digit and leaves other characters alone', () => {
    expect(toPersianDigits('0123456789')).toBe('۰۱۲۳۴۵۶۷۸۹');
    expect(toPersianDigits(1405)).toBe('۱۴۰۵');
    expect(toPersianDigits('A-12 / 19:00')).toBe('A-۱۲ / ۱۹:۰۰');
    expect(toPersianDigits('')).toBe('');
  });

  it('normalizeDigits converts Persian and Arabic-Indic digits to Latin', () => {
    expect(normalizeDigits('۱۴۰۵/۱۰/۱۲')).toBe('1405/10/12');
    expect(normalizeDigits('١٢٣٤٥٦٧٨٩٠')).toBe('1234567890');
    expect(normalizeDigits('مبلغ ۲۵۰٬۰۰۰ تومان')).toBe('مبلغ 250٬000 تومان');
    expect(normalizeDigits('abc')).toBe('abc');
  });

  it('toPersianDigits and normalizeDigits round-trip Latin digits', () => {
    expect(normalizeDigits(toPersianDigits('2026-12-27'))).toBe('2026-12-27');
  });

  it('formatToman groups with U+066C and Persian digits', () => {
    expect(formatToman(120000)).toBe('۱۲۰٬۰۰۰ تومان');
    expect(formatToman(0)).toBe('۰ تومان');
    expect(formatToman(999)).toBe('۹۹۹ تومان');
    expect(formatToman(1000)).toBe('۱٬۰۰۰ تومان');
    expect(formatToman(1234567)).toBe('۱٬۲۳۴٬۵۶۷ تومان');
    expect(formatToman(-5000)).toBe('-۵٬۰۰۰ تومان');
    expect(formatToman(120000.9)).toBe('۱۲۰٬۰۰۰ تومان');
    // No Latin digits or ASCII commas may leak into user-facing amounts.
    expect(formatToman(1234567)).not.toMatch(/[0-9,]/);
  });

  it('formatNumber groups without the Toman suffix', () => {
    expect(formatNumber(120000)).toBe('۱۲۰٬۰۰۰');
    expect(formatNumber(42)).toBe('۴۲');
    expect(formatNumber(-1500)).toBe('-۱٬۵۰۰');
    expect(formatNumber(Number.NaN)).toBe('');
  });
});
