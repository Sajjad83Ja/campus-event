// Jalali <-> Gregorian calendar arithmetic and Asia/Tehran day bounds for event date filters
// (design §11, ADR 0005, R11). Pure functions, no dependencies.
//
// Jalali -> Julian Day Number uses the Borkowski break table (the same algorithm as jalaali-js);
// JDN -> Gregorian uses Richards' closed-form algorithm. Cross-checked against
// `Intl.DateTimeFormat('en-u-ca-persian')` for every day from 2015-01-01 to 2034-12-31
// (7305 days, 0 mismatches), including leap years 1395, 1399, 1403, 1408, 1412.
//
// The shared `dateFilterSchema` only checks the YYYY/MM/DD shape, so this module re-validates
// real month lengths and leap years (e.g. 1405/07/31 and 1405/12/30 are rejected).
import { normalizeDigits } from '@shared/format';
import { toIso } from '../../lib/time';

/** Asia/Tehran is fixed UTC+03:30 (Iran abolished DST in 2022; design §11). */
export const TEHRAN_OFFSET_MS = 210 * 60_000;

/** Highest Jalali year supported (jalCal's break table ends at 3178; leap check reads year + 1). */
const MAX_JALALI_YEAR = 3176;

const JALALI_YEAR_BREAKS = [
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394,
  2456, 3178,
] as const;

const JALALI_DATE_RE = /^(\d{4})\/(\d{2})\/(\d{2})$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface GregorianDate {
  gy: number;
  gm: number;
  gd: number;
}

/** Asia/Tehran day boundaries for one calendar date, as ISO-8601 UTC strings. */
export interface TehranDayBounds {
  /** Local 00:00:00.000 +03:30 as UTC. */
  startIso: string;
  /** Local 23:59:59.999 +03:30 as UTC. */
  endIso: string;
}

function div(a: number, b: number): number {
  return Math.trunc(a / b);
}

function mod(a: number, b: number): number {
  return a - div(a, b) * b;
}

/** Gregorian date of Farvardin 1 for Jalali year `jy`, plus the Gregorian year. */
function jalCal(jy: number): { gy: number; march: number } {
  const first = JALALI_YEAR_BREAKS[0];
  const last = JALALI_YEAR_BREAKS[JALALI_YEAR_BREAKS.length - 1];
  if (first === undefined || last === undefined || jy < first || jy >= last) {
    throw new RangeError(`Invalid Jalali year: ${jy}`);
  }

  const gy = jy + 621;
  let leapJ = -14;
  let jp: number = first;
  let jump = 0;

  for (let i = 1; i < JALALI_YEAR_BREAKS.length; i += 1) {
    const jm = JALALI_YEAR_BREAKS[i] as number;
    jump = jm - jp;
    if (jy < jm) break;
    leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  const n = jy - jp;
  leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;

  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  return { gy, march: 20 + leapJ - leapG };
}

/** Gregorian (y, m, d) -> Julian Day Number (the same scale `j2d` returns). */
function g2d(gy: number, gm: number, gd: number): number {
  let d =
    div((gy + div(gm - 8, 6) + 100100) * 1461, 4) + div(153 * mod(gm + 9, 12) + 2, 5) + gd - 34840408;
  d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
  return d;
}

/** Jalali (y, m, d) -> Julian Day Number. Caller must validate the date first. */
function j2d(jy: number, jm: number, jd: number): number {
  const r = jalCal(jy);
  return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

/** Julian Day Number -> Gregorian date (Richards' algorithm). */
function d2g(jdn: number): GregorianDate {
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const gd = e - Math.floor((153 * m + 2) / 5) + 1;
  const gm = m + 3 - 12 * Math.floor(m / 10);
  const gy = 100 * b + d - 4800 + Math.floor(m / 10);
  return { gy, gm, gd };
}

/** Converts a valid Jalali date to its Gregorian calendar date. */
export function jalaliToGregorian(jy: number, jm: number, jd: number): GregorianDate {
  return d2g(j2d(jy, jm, jd));
}

/** True when `jy` is a Jalali leap year (Esfand has 30 days): 1403 is leap, 1405 is not. */
export function isLeapJalaliYear(jy: number): boolean {
  if (!Number.isInteger(jy) || jy < 1 || jy > MAX_JALALI_YEAR) return false;
  return j2d(jy + 1, 1, 1) - j2d(jy, 1, 1) === 366;
}

/** True for a real Jalali date (months 1-6 = 31 days, 7-11 = 30, 12 = 29 or 30 in leap years). */
export function isValidJalaliDate(jy: number, jm: number, jd: number): boolean {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return false;
  if (jy < 1 || jy > MAX_JALALI_YEAR) return false;
  if (jm < 1 || jm > 12) return false;
  const monthLength = jm <= 6 ? 31 : jm <= 11 ? 30 : isLeapJalaliYear(jy) ? 30 : 29;
  return jd >= 1 && jd <= monthLength;
}

function utcMs(gy: number, gm: number, gd: number, h: number, mi: number, s: number, ms: number): number {
  // setUTCFullYear avoids Date.UTC's 0-99 => 1900-1999 year remapping.
  const date = new Date(0);
  date.setUTCFullYear(gy, gm - 1, gd);
  date.setUTCHours(h, mi, s, ms);
  return date.getTime();
}

/** True for a real Gregorian calendar date (rejects e.g. 2026-02-30). */
export function isValidGregorianDate(gy: number, gm: number, gd: number): boolean {
  if (!Number.isInteger(gy) || !Number.isInteger(gm) || !Number.isInteger(gd)) return false;
  if (gy < 1 || gy > 9999 || gm < 1 || gm > 12 || gd < 1 || gd > 31) return false;
  const date = new Date(utcMs(gy, gm, gd, 0, 0, 0, 0));
  return date.getUTCFullYear() === gy && date.getUTCMonth() === gm - 1 && date.getUTCDate() === gd;
}

function tehranDayBounds(gy: number, gm: number, gd: number): TehranDayBounds {
  return {
    startIso: toIso(utcMs(gy, gm, gd, 0, 0, 0, 0) - TEHRAN_OFFSET_MS),
    endIso: toIso(utcMs(gy, gm, gd, 23, 59, 59, 999) - TEHRAN_OFFSET_MS),
  };
}

/**
 * Parses a date filter value into Asia/Tehran day boundaries (design §11, R11).
 * Accepts Jalali `YYYY/MM/DD` or ISO `YYYY-MM-DD` with Latin, Persian or Arabic-Indic digits.
 * Returns null for malformed or impossible dates (e.g. `1405/07/31`, `1405/12/30`, `2026-02-30`).
 */
export function parseTehranDayBounds(value: string): TehranDayBounds | null {
  const text = normalizeDigits(value).trim();

  const jalali = JALALI_DATE_RE.exec(text);
  if (jalali) {
    const jy = Number(jalali[1]);
    const jm = Number(jalali[2]);
    const jd = Number(jalali[3]);
    if (!isValidJalaliDate(jy, jm, jd)) return null;
    const { gy, gm, gd } = jalaliToGregorian(jy, jm, jd);
    return tehranDayBounds(gy, gm, gd);
  }

  const iso = ISO_DATE_RE.exec(text);
  if (iso) {
    const gy = Number(iso[1]);
    const gm = Number(iso[2]);
    const gd = Number(iso[3]);
    if (!isValidGregorianDate(gy, gm, gd)) return null;
    return tehranDayBounds(gy, gm, gd);
  }

  return null;
}
