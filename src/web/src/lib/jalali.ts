// Jalali (Persian) calendar formatting in Asia/Tehran (ADR 0005, design §10, R11, R51).
//
// Primary path: `Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran' })`, used only
// after a one-time capability probe (`resolvedOptions().calendar === 'persian'`).
// Fallback path: `jalaali-js` is loaded with a dynamic `import()` ONLY when the probe fails, so the
// main bundle never statically includes it. Call `ensureJalaliReady()` once before rendering on such
// engines (main.tsx does this) — the formatting helpers are synchronous after that.
//
// All display goes through the explicit Persian month/weekday tables below, so the Intl path and
// the jalaali-js fallback produce byte-identical strings.
import { normalizeDigits, toPersianDigits } from '@shared/format';

export const TEHRAN_TIME_ZONE = 'Asia/Tehran';
/** Iran abolished DST in 2022; design §11 fixes Asia/Tehran at UTC+03:30 for all dates in scope. */
export const TEHRAN_OFFSET_MINUTES = 210;
const TEHRAN_OFFSET_MS = TEHRAN_OFFSET_MINUTES * 60_000;
const DAY_MS = 86_400_000;

/** Persian month names, index 0 = فروردین … index 11 = اسفند. */
export const JALALI_MONTH_NAMES = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
] as const;

/** Persian weekday names in Persian week order, index 0 = شنبه … index 6 = جمعه. */
export const JALALI_WEEKDAY_NAMES = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
] as const;

export interface JalaliParts {
  /** Jalali year, e.g. 1405. */
  year: number;
  /** Jalali month 1..12. */
  month: number;
  /** Jalali day of month 1..31. */
  day: number;
  /** 0 = شنبه (Saturday) … 6 = جمعه (Friday). */
  weekday: number;
  /** Wall-clock hour 0..23 in the requested time zone (default Asia/Tehran). */
  hour: number;
  /** Wall-clock minute 0..59. */
  minute: number;
  /** Wall-clock second 0..59. */
  second: number;
  monthName: string;
  weekdayName: string;
}

export interface GregorianParts {
  gy: number;
  gm: number;
  gd: number;
}

export interface TehranDayBounds {
  /** Inclusive start of the Tehran day as a UTC ISO-8601 instant (00:00:00.000+03:30). */
  fromIso: string;
  /** Inclusive end of the Tehran day as a UTC ISO-8601 instant (23:59:59.999+03:30). */
  toIso: string;
}

// ---------------------------------------------------------------------------
// Capability probe + lazy jalaali-js fallback
// ---------------------------------------------------------------------------

let persianCalendarSupported: boolean | null = null;

/** One-time capability probe, cached for the session: does this engine really have the Persian calendar? */
export function hasPersianCalendar(): boolean {
  if (persianCalendarSupported !== null) return persianCalendarSupported;
  try {
    persianCalendarSupported =
      new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: TEHRAN_TIME_ZONE }).resolvedOptions()
        .calendar === 'persian';
  } catch {
    persianCalendarSupported = false;
  }
  return persianCalendarSupported;
}

type JalaaliModule = typeof import('jalaali-js');

let jalaaliModule: JalaaliModule | null = null;
let fallbackPromise: Promise<void> | null = null;

/** Dynamically imports jalaali-js (separate chunk). Only ever called when the Intl probe fails. */
export function loadJalaliFallback(): Promise<void> {
  if (jalaaliModule) return Promise.resolve();
  if (!fallbackPromise) {
    fallbackPromise = import('jalaali-js').then(
      (mod) => {
        jalaaliModule = mod;
      },
      (error: unknown) => {
        fallbackPromise = null;
        throw error;
      },
    );
  }
  return fallbackPromise;
}

/**
 * Resolves immediately on engines with the Intl Persian calendar; otherwise loads jalaali-js.
 * main.tsx awaits this before the first render so every formatting helper can stay synchronous.
 */
export function ensureJalaliReady(): Promise<void> {
  if (hasPersianCalendar() || jalaaliModule) return Promise.resolve();
  return loadJalaliFallback();
}

/**
 * Test-only hook: override the cached Intl capability probe. Pass `null` to re-probe.
 * Used to exercise the jalaali-js fallback path on an engine whose Intl probe succeeds.
 */
export function __setPersianCalendarSupported(value: boolean | null): void {
  persianCalendarSupported = value;
}

// ---------------------------------------------------------------------------
// Intl helpers
// ---------------------------------------------------------------------------

let persianFormatter: Intl.DateTimeFormat | null = null;

function getPersianFormatter(): Intl.DateTimeFormat {
  if (!persianFormatter) {
    persianFormatter = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      timeZone: TEHRAN_TIME_ZONE,
      calendar: 'persian',
      numberingSystem: 'arabext',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
  }
  return persianFormatter;
}

interface WallClock {
  gy: number;
  gm: number;
  gd: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = شنبه … 6 = جمعه */
  weekday: number;
}

function toDate(input: Date | string | number): Date | null {
  const date = input instanceof Date ? new Date(input.getTime()) : new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
}

function wallClockFromShifted(shifted: Date): WallClock {
  return {
    gy: shifted.getUTCFullYear(),
    gm: shifted.getUTCMonth() + 1,
    gd: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    // JS: Sun=0 … Sat=6 → Persian week: Sat=0 … Fri=6
    weekday: (shifted.getUTCDay() + 1) % 7,
  };
}

/** Tehran wall-clock fields using the fixed +03:30 offset (design §11). */
function tehranWallClock(date: Date): WallClock {
  return wallClockFromShifted(new Date(date.getTime() + TEHRAN_OFFSET_MS));
}

const gregorianFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock fields for any IANA time zone (used when a caller passes a non-Tehran `tz`). */
function zonedWallClock(date: Date, timeZone: string): WallClock | null {
  try {
    let formatter = gregorianFormatters.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
        timeZone,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
        hourCycle: 'h23',
      });
      gregorianFormatters.set(timeZone, formatter);
    }
    const values: Record<string, number> = {};
    for (const part of formatter.formatToParts(date)) {
      if (part.type !== 'literal') values[part.type] = Number(part.value);
    }
    const { year, month, day, hour, minute, second } = values;
    if (
      year === undefined ||
      month === undefined ||
      day === undefined ||
      hour === undefined ||
      minute === undefined ||
      second === undefined
    ) {
      return null;
    }
    const weekday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 1) % 7;
    return { gy: year, gm: month, gd: day, hour, minute, second, weekday };
  } catch {
    return null;
  }
}

/** Gregorian (gy, gm, gd) → Jalali using Intl; null when Intl is unavailable or parts are unexpected. */
function gregorianToJalaliIntl(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } | null {
  try {
    // Noon UTC lands on the same calendar day in Tehran (15:30), so the time zone cannot shift the date.
    const instant = new Date(Date.UTC(gy, gm - 1, gd, 12, 0, 0));
    const values: Record<string, number> = {};
    for (const part of getPersianFormatter().formatToParts(instant)) {
      if (part.type === 'year' || part.type === 'month' || part.type === 'day') {
        values[part.type] = Number(normalizeDigits(part.value));
      }
    }
    const { year, month, day } = values;
    if (year === undefined || month === undefined || day === undefined) return null;
    if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
    return { jy: year, jm: month, jd: day };
  } catch {
    return null;
  }
}

function gregorianToJalali(gy: number, gm: number, gd: number): { jy: number; jm: number; jd: number } | null {
  if (hasPersianCalendar()) return gregorianToJalaliIntl(gy, gm, gd);
  if (!jalaaliModule) {
    // The fallback chunk has not been awaited yet; kick off the load and report "not ready".
    void loadJalaliFallback().catch(() => undefined);
    return null;
  }
  try {
    const { jy, jm, jd } = jalaaliModule.toJalaali(gy, gm, gd);
    return { jy, jm, jd };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public conversion / formatting helpers
// ---------------------------------------------------------------------------

/**
 * Converts an instant to Jalali parts in `timeZone` (default Asia/Tehran, fixed +03:30).
 * Returns null for invalid dates, or when the engine lacks the Intl Persian calendar and
 * `ensureJalaliReady()` has not resolved yet.
 */
export function toJalaliParts(
  date: Date | string | number,
  timeZone: string = TEHRAN_TIME_ZONE,
): JalaliParts | null {
  const parsed = toDate(date);
  if (!parsed) return null;
  const wall = timeZone === TEHRAN_TIME_ZONE ? tehranWallClock(parsed) : zonedWallClock(parsed, timeZone);
  if (!wall) return null;
  const jalali = gregorianToJalali(wall.gy, wall.gm, wall.gd);
  if (!jalali) return null;
  return {
    year: jalali.jy,
    month: jalali.jm,
    day: jalali.jd,
    weekday: wall.weekday,
    hour: wall.hour,
    minute: wall.minute,
    second: wall.second,
    monthName: JALALI_MONTH_NAMES[jalali.jm - 1] ?? '',
    weekdayName: JALALI_WEEKDAY_NAMES[wall.weekday] ?? '',
  };
}

/** e.g. «شنبه ۱۲ دی ۱۴۰۵». Returns '' for invalid input. */
export function formatJalaliDate(input: Date | string | number): string {
  const parts = toJalaliParts(input);
  if (!parts) return '';
  return `${parts.weekdayName} ${toPersianDigits(parts.day)} ${parts.monthName} ${toPersianDigits(parts.year)}`;
}

/** e.g. «شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰» in Asia/Tehran with Persian digits. Returns '' for invalid input. */
export function formatJalaliDateTime(input: Date | string | number): string {
  const parts = toJalaliParts(input);
  if (!parts) return '';
  const date = `${parts.weekdayName} ${toPersianDigits(parts.day)} ${parts.monthName} ${toPersianDigits(parts.year)}`;
  const hh = toPersianDigits(String(parts.hour).padStart(2, '0'));
  const mm = toPersianDigits(String(parts.minute).padStart(2, '0'));
  return `${date} — ${hh}:${mm}`;
}

/** e.g. «۱۹:۰۰» in Asia/Tehran with Persian digits. Returns '' for invalid input. */
export function formatJalaliTime(input: Date | string | number): string {
  const parts = toJalaliParts(input);
  if (!parts) return '';
  const hh = toPersianDigits(String(parts.hour).padStart(2, '0'));
  const mm = toPersianDigits(String(parts.minute).padStart(2, '0'));
  return `${hh}:${mm}`;
}

// ---------------------------------------------------------------------------
// Jalali → Gregorian (for day bounds and admin date pickers)
// ---------------------------------------------------------------------------

function jalaliToGregorianIntl(jy: number, jm: number, jd: number): GregorianParts | null {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return null;
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31) return null;
  const monthOffset = jm <= 7 ? (jm - 1) * 31 : 186 + (jm - 7) * 30;
  // Farvardin 1 falls on 20, 21 or 22 March of Gregorian year jy + 621, so the estimate below is
  // at most 2 days early for a real date (and at most 1 day late for an invalid Esfand 30).
  // A tiny deterministic scan around the estimate finds the exact day or proves the date invalid.
  const baseMs = Date.UTC(jy + 621, 2, 20) + (monthOffset + jd - 1) * DAY_MS;
  for (const delta of [0, -1, -2, 1, 2, 3]) {
    const candidate = new Date(baseMs + delta * DAY_MS);
    const gy = candidate.getUTCFullYear();
    const gm = candidate.getUTCMonth() + 1;
    const gd = candidate.getUTCDate();
    const actual = gregorianToJalaliIntl(gy, gm, gd);
    if (actual && actual.jy === jy && actual.jm === jm && actual.jd === jd) return { gy, gm, gd };
  }
  return null;
}

function jalaliToGregorianFallback(jy: number, jm: number, jd: number): GregorianParts | null {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return null;
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31) return null;
  if (!jalaaliModule) {
    void loadJalaliFallback().catch(() => undefined);
    return null;
  }
  try {
    if (!jalaaliModule.isValidJalaaliDate(jy, jm, jd)) return null;
    const { gy, gm, gd } = jalaaliModule.toGregorian(jy, jm, jd);
    return { gy, gm, gd };
  } catch {
    return null;
  }
}

/** Converts a Jalali date to Gregorian parts; null when the date does not exist (e.g. 1404/12/30). */
export function jalaliToGregorian(jy: number, jm: number, jd: number): GregorianParts | null {
  if (hasPersianCalendar()) return jalaliToGregorianIntl(jy, jm, jd);
  return jalaliToGregorianFallback(jy, jm, jd);
}

/** True when (jy, jm, jd) is a real Jalali calendar date (leap Esfand 30 accepted only in leap years). */
export function isValidJalaliDate(jy: number, jm: number, jd: number): boolean {
  return jalaliToGregorian(jy, jm, jd) !== null;
}

// ---------------------------------------------------------------------------
// Filter date parsing → Asia/Tehran day boundaries (R11, design §11)
// ---------------------------------------------------------------------------

export type ParsedDateFilter =
  | { kind: 'jalali'; jy: number; jm: number; jd: number; gy: number; gm: number; gd: number }
  | { kind: 'iso'; gy: number; gm: number; gd: number };

const ISO_DATE_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;
const JALALI_DATE_RE = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/;

function isValidGregorianDate(gy: number, gm: number, gd: number): boolean {
  if (gm < 1 || gm > 12 || gd < 1 || gd > 31) return false;
  const check = new Date(Date.UTC(gy, gm - 1, gd));
  return (
    check.getUTCFullYear() === gy && check.getUTCMonth() === gm - 1 && check.getUTCDate() === gd
  );
}

/**
 * Parses a filter date: Jalali `YYYY/MM/DD` or ISO `YYYY-MM-DD`, Persian/Arabic digits accepted.
 * Returns null for anything else, including impossible dates such as 1404/12/30 or 2026-02-30.
 */
export function parseDateFilter(input: string): ParsedDateFilter | null {
  if (typeof input !== 'string') return null;
  const value = normalizeDigits(input).trim();
  const jalali = JALALI_DATE_RE.exec(value);
  if (jalali) {
    const jy = Number(jalali[1]);
    const jm = Number(jalali[2]);
    const jd = Number(jalali[3]);
    const g = jalaliToGregorian(jy, jm, jd);
    if (!g) return null;
    return { kind: 'jalali', jy, jm, jd, gy: g.gy, gm: g.gm, gd: g.gd };
  }
  const iso = ISO_DATE_RE.exec(value);
  if (iso) {
    const gy = Number(iso[1]);
    const gm = Number(iso[2]);
    const gd = Number(iso[3]);
    if (!isValidGregorianDate(gy, gm, gd)) return null;
    return { kind: 'iso', gy, gm, gd };
  }
  return null;
}

/** Canonical filter string: `YYYY/MM/DD` for Jalali input, `YYYY-MM-DD` for ISO input; null if invalid. */
export function normalizeDateFilter(input: string): string | null {
  const parsed = parseDateFilter(input);
  if (!parsed) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (parsed.kind === 'jalali') {
    return `${String(parsed.jy).padStart(4, '0')}/${pad(parsed.jm)}/${pad(parsed.jd)}`;
  }
  return `${String(parsed.gy).padStart(4, '0')}-${pad(parsed.gm)}-${pad(parsed.gd)}`;
}

/**
 * Converts a Jalali `YYYY/MM/DD` or ISO `YYYY-MM-DD` filter date (Persian/Arabic digits accepted)
 * into inclusive Asia/Tehran day boundaries as UTC ISO instants: 00:00:00.000+03:30 → 23:59:59.999+03:30.
 * Returns null for invalid input.
 */
export function tehranDayBounds(input: string): TehranDayBounds | null {
  const parsed = parseDateFilter(input);
  if (!parsed) return null;
  const dayStartUtcMs = Date.UTC(parsed.gy, parsed.gm - 1, parsed.gd, 0, 0, 0, 0) - TEHRAN_OFFSET_MS;
  const dayEndUtcMs = Date.UTC(parsed.gy, parsed.gm - 1, parsed.gd, 23, 59, 59, 999) - TEHRAN_OFFSET_MS;
  return {
    fromIso: new Date(dayStartUtcMs).toISOString(),
    toIso: new Date(dayEndUtcMs).toISOString(),
  };
}
