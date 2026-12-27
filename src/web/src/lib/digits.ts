// Persian / Arabic-Indic digit helpers (R50). Single source of truth lives in @shared/format
// so the API and the SPA agree; this module only re-exports for the web app.
export {
  ARABIC_INDIC_DIGITS,
  PERSIAN_DIGITS,
  THOUSANDS_SEPARATOR,
  TOMAN_SUFFIX,
  formatToman,
  normalizeDigits,
  toPersianDigits,
} from '@shared/format';
