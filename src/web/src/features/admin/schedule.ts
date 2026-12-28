// Jalali date + Tehran wall-clock time <-> ISO-8601 UTC conversion for the admin event forms
// (R38, R50, R51). Asia/Tehran is fixed at UTC+03:30 (no DST since 2022), matching lib/jalali.
//
// Pure functions only (no DOM, no React) so the conversion is unit-tested directly.
import {
  TEHRAN_OFFSET_MINUTES,
  isValidJalaliDate,
  jalaliToGregorian,
  toJalaliParts,
} from '../../lib/jalali';
import { normalizeDigits, toPersianDigits } from '../../lib/format';

export interface JalaliDateParts {
  jy: number;
  jm: number;
  jd: number;
}

export interface TimeParts {
  hh: number;
  mm: number;
}

export interface JalaliInputs {
  /** `YYYY/MM/DD` (Persian digits when produced by isoToJalaliInputs). */
  date: string;
  /** `HH:MM` 24-hour Tehran wall clock (Persian digits when produced by isoToJalaliInputs). */
  time: string;
}

const JALALI_INPUT_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;
const TIME_INPUT_RE = /^(\d{1,2}):(\d{2})$/;
const INTEGER_RE = /^-?\d+$/;

/**
 * Parses an integer typed with Persian (۰-۹), Arabic-Indic (٠-٩) or Latin digits (R50).
 * Returns null for anything that is not an integer within the safe range.
 */
export function parseIntegerInput(value: string): number | null {
  if (typeof value !== 'string') return null;
  const normalized = normalizeDigits(value).trim();
  if (!INTEGER_RE.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Parses a Jalali `YYYY/MM/DD` date (Persian/Arabic/Latin digits accepted); null if not a real date. */
export function parseJalaliDateInput(value: string): JalaliDateParts | null {
  if (typeof value !== 'string') return null;
  const match = JALALI_INPUT_RE.exec(normalizeDigits(value).trim());
  if (!match) return null;
  const jy = Number(match[1]);
  const jm = Number(match[2]);
  const jd = Number(match[3]);
  if (!isValidJalaliDate(jy, jm, jd)) return null;
  const gregorian = jalaliToGregorian(jy, jm, jd);
  // Keep the instant inside the 4-digit-year range accepted by the API (ISO-8601 `YYYY`).
  if (!gregorian || gregorian.gy < 100 || gregorian.gy > 9999) return null;
  return { jy, jm, jd };
}

/** Parses a 24-hour `HH:MM` time (Persian/Arabic/Latin digits accepted); null when out of range. */
export function parseTehranTimeInput(value: string): TimeParts | null {
  if (typeof value !== 'string') return null;
  const match = TIME_INPUT_RE.exec(normalizeDigits(value).trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return { hh, mm };
}

/**
 * Converts a Jalali date (`YYYY/MM/DD`) + Tehran wall-clock time (`HH:MM`) into an ISO-8601 UTC
 * instant in `toISOString()` form, e.g. «۱۴۰۵/۱۰/۱۲» + «۱۹:۰۰» -> `2027-01-02T15:30:00.000Z`.
 * Returns null when either input is invalid or the date does not exist.
 */
export function jalaliTehranToIso(dateValue: string, timeValue: string): string | null {
  const date = parseJalaliDateInput(dateValue);
  const time = parseTehranTimeInput(timeValue);
  if (!date || !time) return null;
  const gregorian = jalaliToGregorian(date.jy, date.jm, date.jd);
  if (!gregorian) return null;
  const utcMs =
    Date.UTC(gregorian.gy, gregorian.gm - 1, gregorian.gd, time.hh, time.mm, 0, 0) -
    TEHRAN_OFFSET_MINUTES * 60_000;
  const instant = new Date(utcMs);
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString();
}

/**
 * Formats an ISO instant as Jalali date + Tehran time input strings prefilled with Persian digits
 * (e.g. `۱۴۰۵/۱۰/۱۲` and `۱۹:۰۰`). Returns null for invalid input.
 */
export function isoToJalaliInputs(iso: string): JalaliInputs | null {
  const parts = toJalaliParts(iso);
  if (!parts) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: toPersianDigits(`${parts.year}/${pad(parts.month)}/${pad(parts.day)}`),
    time: toPersianDigits(`${pad(parts.hour)}:${pad(parts.minute)}`),
  };
}
