// Pure Persian digit / Toman formatting helpers (design §10, R50). No Intl, no DOM, no Node APIs.

export const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
export const THOUSANDS_SEPARATOR = '\u066C'; // ٬ Arabic thousands separator
export const TOMAN_SUFFIX = ' تومان';

const LATIN_DIGIT_RE = /[0-9]/g;
const NON_LATIN_DIGITS_RE = /[\u06F0-\u06F9\u0660-\u0669]/g;

/** Maps Latin digits 0-9 in a string or number to Persian digits ۰-۹. */
export function toPersianDigits(input: string | number): string {
  return String(input).replace(LATIN_DIGIT_RE, (digit) => PERSIAN_DIGITS[digit.charCodeAt(0) - 48] ?? digit);
}

/** Maps Persian (۰-۹) and Arabic-Indic (٠-٩) digits to Latin digits; other characters are untouched. */
export function normalizeDigits(input: string): string {
  return input.replace(NON_LATIN_DIGITS_RE, (char) => {
    const code = char.charCodeAt(0);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    return String(code - 0x0660);
  });
}

/** Formats a whole-Toman amount as e.g. "۱۲۰٬۰۰۰ تومان" (U+066C group separator, Persian digits). */
export function formatToman(amountToman: number): string {
  const value = Math.trunc(amountToman);
  const sign = value < 0 ? '-' : '';
  const grouped = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS_SEPARATOR);
  return `${sign}${toPersianDigits(grouped)}${TOMAN_SUFFIX}`;
}
