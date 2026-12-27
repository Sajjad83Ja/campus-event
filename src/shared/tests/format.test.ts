import { describe, expect, it } from 'vitest';
import { THOUSANDS_SEPARATOR, formatToman, normalizeDigits, toPersianDigits } from '@shared/index';

describe('Persian digits and Toman formatting @R50', () => {
  it('@R50 toPersianDigits maps 0-9 to ۰-۹ for strings and numbers', () => {
    expect(toPersianDigits('0123456789')).toBe('۰۱۲۳۴۵۶۷۸۹');
    expect(toPersianDigits(120000)).toBe('۱۲۰۰۰۰');
    expect(toPersianDigits('ردیف 2 صندلی 15')).toBe('ردیف ۲ صندلی ۱۵');
  });

  it('@R50 normalizeDigits maps Persian and Arabic-Indic digits to Latin and leaves text alone', () => {
    expect(normalizeDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
    expect(normalizeDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
    expect(normalizeDigits('صندلی ۵ ردیف 2')).toBe('صندلی 5 ردیف 2');
    expect(normalizeDigits('abc-xyz')).toBe('abc-xyz');
    expect(normalizeDigits('۱۲۳/۴۵')).toBe('123/45');
  });

  it('@R50 toPersianDigits and normalizeDigits round-trip', () => {
    expect(normalizeDigits(toPersianDigits('1405/10/12'))).toBe('1405/10/12');
    expect(normalizeDigits(toPersianDigits(9876543210))).toBe('9876543210');
  });

  it('@R50 formatToman groups thousands with U+066C and appends تومان', () => {
    expect(formatToman(120000)).toBe('۱۲۰٬۰۰۰ تومان');
    expect(formatToman(120000).includes(THOUSANDS_SEPARATOR)).toBe(true);
    expect(THOUSANDS_SEPARATOR).toBe('\u066C');
    expect(formatToman(0)).toBe('۰ تومان');
    expect(formatToman(500)).toBe('۵۰۰ تومان');
    expect(formatToman(1000)).toBe('۱٬۰۰۰ تومان');
    expect(formatToman(1234567)).toBe('۱٬۲۳۴٬۵۶۷ تومان');
  });

  it('@R50 formatToman output contains no Latin digits', () => {
    for (const amount of [0, 7, 1000, 120000, 999999999]) {
      expect(formatToman(amount)).not.toMatch(/[0-9]/);
    }
  });
});
