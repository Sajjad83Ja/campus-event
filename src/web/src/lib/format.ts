// Display formatting for the SPA (design §10, ADR 0005). All user-visible numbers use Persian
// digits; all dates use the Jalali calendar in Asia/Tehran. API/DB stay ISO-8601 UTC.
import type { SeatStatus } from '@shared/constants';
import { THOUSANDS_SEPARATOR, toPersianDigits } from '@shared/format';
import { formatJalaliDate, formatJalaliDateTime, formatJalaliTime, toJalaliParts } from './jalali';

export {
  ARABIC_INDIC_DIGITS,
  PERSIAN_DIGITS,
  THOUSANDS_SEPARATOR,
  TOMAN_SUFFIX,
  formatToman,
  normalizeDigits,
  toPersianDigits,
} from '@shared/format';
export {
  JALALI_MONTH_NAMES,
  JALALI_WEEKDAY_NAMES,
  formatJalaliDate,
  formatJalaliDateTime,
  formatJalaliTime,
  normalizeDateFilter,
  tehranDayBounds,
  toJalaliParts,
} from './jalali';

/** Groups a number with the Persian thousands separator (U+066C) and Persian digits: 120000 → «۱۲۰٬۰۰۰». */
export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '';
  const truncated = Math.trunc(value);
  const sign = truncated < 0 ? '-' : '';
  const grouped = String(Math.abs(truncated)).replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS_SEPARATOR);
  return `${sign}${toPersianDigits(grouped)}`;
}

/** Alias of formatJalaliDateTime for page code: «شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰». */
export function formatDateTime(iso: string | Date | number): string {
  return formatJalaliDateTime(iso);
}

/** Alias of formatJalaliDate: «شنبه ۱۲ دی ۱۴۰۵». */
export function formatDate(iso: string | Date | number): string {
  return formatJalaliDate(iso);
}

/** «۱۹:۰۰» in Asia/Tehran. */
export function formatTime(iso: string | Date | number): string {
  return formatJalaliTime(iso);
}

/** «۱۲ دی ۱۴۰۵» — date without weekday (compact meta lines). */
export function formatJalaliShortDate(iso: string | Date | number): string {
  const parts = toJalaliParts(iso);
  if (!parts) return '';
  return `${toPersianDigits(parts.day)} ${parts.monthName} ${toPersianDigits(parts.year)}`;
}

// ---------------------------------------------------------------------------
// Seat label helpers
// ---------------------------------------------------------------------------

/** Legend / status words for seats (art direction §6, design §10). */
export const SEAT_STATUS_LABELS: Record<SeatStatus, string> = {
  available: 'در دسترس',
  held: 'رزروشده',
  sold: 'فروخته‌شده',
};

/**
 * Row labels are stored as ASCII letters ('A', 'B', …). For display they map to 1-based Persian
 * numbers (A → ۱, B → ۲, …, Z → ۲۶, AA → ۲۷) so the UI reads «ردیف ۱، صندلی ۵» (design §3).
 * Non-letter labels (e.g. 'الف') are returned unchanged.
 */
export function formatRowLabel(rowLabel: string): string {
  const trimmed = rowLabel.trim();
  if (!/^[A-Za-z]+$/.test(trimmed)) return trimmed;
  let index = 0;
  for (const char of trimmed.toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return toPersianDigits(index);
}

/** «ردیف ۱، صندلی ۵» from a seat's row label and number. */
export function formatSeatLabel(rowLabel: string, seatNumber: number): string {
  return `ردیف ${formatRowLabel(rowLabel)}، صندلی ${toPersianDigits(seatNumber)}`;
}

export interface SeatLabelInput {
  rowLabel: string;
  seatNumber: number;
  status?: SeatStatus;
}

/** Accessible seat label for SeatMap buttons: «ردیف ۲، صندلی ۵، در دسترس». */
export function formatSeatAriaLabel(seat: SeatLabelInput, selected = false): string {
  const base = formatSeatLabel(seat.rowLabel, seat.seatNumber);
  if (selected) return `${base}، انتخاب شما`;
  if (seat.status) return `${base}، ${SEAT_STATUS_LABELS[seat.status]}`;
  return base;
}

/** Renders a stored seat label like 'A-12' as «ردیف ۱، صندلی ۱۲»; unknown formats are returned as-is. */
export function formatSeatLabelFromCode(label: string): string {
  const match = /^([A-Za-z]+)-(\d+)$/.exec(label.trim());
  if (!match) return label;
  return formatSeatLabel(match[1] ?? '', Number(match[2]));
}
