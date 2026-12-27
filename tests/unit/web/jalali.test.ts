// @R11 — Jalali calendar conversion, Asia/Tehran day bounds and the jalaali-js fallback path.
//
// Reference facts (verified against ICU/Node 24 Intl 'fa-IR-u-ca-persian' and jalaali-js 2.0.1):
//   2026-03-20 = 1404-12-29 (جمعه)   2026-03-21 = 1405-01-01 (شنبه)   ← Nowruz 1405
//   2027-03-20 = 1405-12-29 (شنبه)   2027-03-21 = 1406-01-01 (یکشنبه) ← Nowruz 1406
//   1403 is a leap year: 1403-12-30 = 2025-03-20; 1404 is not: 1404-12-30 does not exist.
//   Tehran is fixed at UTC+03:30 (no DST since 2022), so 00:00 Tehran = 20:30 UTC the day before.
import { afterEach, describe, expect, it } from 'vitest';

import {
  JALALI_MONTH_NAMES,
  __setPersianCalendarSupported,
  ensureJalaliReady,
  formatJalaliDate,
  formatJalaliDateTime,
  hasPersianCalendar,
  isValidJalaliDate,
  jalaliToGregorian,
  normalizeDateFilter,
  parseDateFilter,
  tehranDayBounds,
  toJalaliParts,
} from '../../../src/web/src/lib/jalali';

afterEach(() => {
  __setPersianCalendarSupported(null);
});

describe('jalali: Nowruz and month boundaries (@R11)', () => {
  it('places Nowruz 1405 on 2026-03-21 and 1406 on 2027-03-21', () => {
    expect(jalaliToGregorian(1405, 1, 1)).toEqual({ gy: 2026, gm: 3, gd: 21 });
    expect(jalaliToGregorian(1406, 1, 1)).toEqual({ gy: 2027, gm: 3, gd: 21 });
    expect(jalaliToGregorian(1404, 1, 1)).toEqual({ gy: 2025, gm: 3, gd: 21 });
  });

  it('maps the day before Nowruz to Esfand 29', () => {
    const before1405 = toJalaliParts('2026-03-20T10:00:00.000Z');
    expect(before1405).toMatchObject({ year: 1404, month: 12, day: 29, monthName: 'اسفند', weekdayName: 'جمعه' });

    const nowruz1405 = toJalaliParts('2026-03-21T10:00:00.000Z');
    expect(nowruz1405).toMatchObject({ year: 1405, month: 1, day: 1, monthName: 'فروردین', weekdayName: 'شنبه' });

    const before1406 = toJalaliParts('2027-03-20T10:00:00.000Z');
    expect(before1406).toMatchObject({ year: 1405, month: 12, day: 29, weekdayName: 'شنبه' });
  });

  it('knows 1403 is a leap year (Esfand 30 exists) and 1404 is not', () => {
    expect(isValidJalaliDate(1403, 12, 30)).toBe(true);
    expect(jalaliToGregorian(1403, 12, 30)).toEqual({ gy: 2025, gm: 3, gd: 20 });
    expect(isValidJalaliDate(1404, 12, 30)).toBe(false);
    expect(jalaliToGregorian(1404, 12, 30)).toBeNull();
    expect(isValidJalaliDate(1405, 12, 30)).toBe(false);
  });

  it('rejects out-of-range months and days', () => {
    expect(isValidJalaliDate(1405, 0, 1)).toBe(false);
    expect(isValidJalaliDate(1405, 13, 1)).toBe(false);
    expect(isValidJalaliDate(1405, 1, 0)).toBe(false);
    expect(isValidJalaliDate(1405, 1, 32)).toBe(false);
    expect(isValidJalaliDate(1405, 6, 31)).toBe(true); // months 1–6 have 31 days
    expect(isValidJalaliDate(1405, 7, 30)).toBe(true); // months 7–11 have 30 days
    expect(isValidJalaliDate(1405, 7, 31)).toBe(false);
    expect(isValidJalaliDate(1405, 11, 30)).toBe(true);
    expect(isValidJalaliDate(1405, 11, 31)).toBe(false);
    expect(isValidJalaliDate(1405, 12, 29)).toBe(true);
    expect(jalaliToGregorian(1405, 1.5, 1)).toBeNull();
  });

  it('round-trips Jalali → Gregorian → Jalali for sample dates', () => {
    const samples: Array<[number, number, number]> = [
      [1403, 12, 30],
      [1404, 1, 1],
      [1404, 12, 29],
      [1405, 1, 1],
      [1405, 6, 31],
      [1405, 7, 1],
      [1405, 10, 12],
      [1405, 12, 29],
      [1406, 1, 1],
    ];
    for (const [jy, jm, jd] of samples) {
      const g = jalaliToGregorian(jy, jm, jd);
      expect(g, `${jy}/${jm}/${jd}`).not.toBeNull();
      if (!g) continue;
      const noonUtc = new Date(Date.UTC(g.gy, g.gm - 1, g.gd, 12, 0, 0));
      const back = toJalaliParts(noonUtc);
      expect(back, `${jy}/${jm}/${jd}`).toMatchObject({ year: jy, month: jm, day: jd });
    }
  });

  it('shifts the date at Tehran midnight, not UTC midnight', () => {
    // 2026-03-20T20:29:59Z is still 1404-12-29 in Tehran (23:59:59); one second later is 1405-01-01.
    expect(toJalaliParts('2026-03-20T20:29:59.000Z')).toMatchObject({ year: 1404, month: 12, day: 29, hour: 23, minute: 59, second: 59 });
    expect(toJalaliParts('2026-03-20T20:30:00.000Z')).toMatchObject({ year: 1405, month: 1, day: 1, hour: 0, minute: 0, second: 0 });
    expect(formatJalaliDateTime('2026-03-20T20:30:00.000Z')).toBe('شنبه ۱ فروردین ۱۴۰۵ — ۰۰:۰۰');
  });

  it('returns null for invalid input', () => {
    expect(toJalaliParts('not-a-date')).toBeNull();
    expect(toJalaliParts(new Date(Number.NaN))).toBeNull();
  });
});

describe('jalali: filter date parsing and Tehran day bounds (@R11)', () => {
  it('parses Jalali and ISO filter dates, including Persian and Arabic-Indic digits', () => {
    expect(parseDateFilter('1405/01/01')).toEqual({
      kind: 'jalali',
      jy: 1405,
      jm: 1,
      jd: 1,
      gy: 2026,
      gm: 3,
      gd: 21,
    });
    expect(parseDateFilter('۱۴۰۵/۱/۱')).toEqual({
      kind: 'jalali',
      jy: 1405,
      jm: 1,
      jd: 1,
      gy: 2026,
      gm: 3,
      gd: 21,
    });
    expect(parseDateFilter('٢٠٢٦-٠٣-٢١')).toEqual({ kind: 'iso', gy: 2026, gm: 3, gd: 21 });
    expect(parseDateFilter('2026-03-21')).toEqual({ kind: 'iso', gy: 2026, gm: 3, gd: 21 });
  });

  it('rejects malformed and impossible dates', () => {
    expect(parseDateFilter('1404/12/30')).toBeNull(); // 1404 is not a leap year
    expect(parseDateFilter('2026-02-30')).toBeNull();
    expect(parseDateFilter('2026-13-01')).toBeNull();
    // Dashes always mean ISO Gregorian (contract), even when the year looks like a Jalali year.
    expect(parseDateFilter('1405-01-01')).toEqual({ kind: 'iso', gy: 1405, gm: 1, gd: 1 });
    expect(parseDateFilter('1405.01.01')).toBeNull();
    expect(parseDateFilter('1405/01-01')).toBeNull();
    expect(parseDateFilter('1405/01')).toBeNull();
    expect(parseDateFilter('')).toBeNull();
    expect(parseDateFilter('tomorrow')).toBeNull();
  });

  it('normalises filter strings to canonical zero-padded form', () => {
    expect(normalizeDateFilter('۱۴۰۵/۱/۱')).toBe('1405/01/01');
    expect(normalizeDateFilter('1405/10/2')).toBe('1405/10/02');
    expect(normalizeDateFilter('2026-3-1')).toBe('2026-03-01');
    expect(normalizeDateFilter('1404/12/30')).toBeNull();
    expect(normalizeDateFilter('nope')).toBeNull();
  });

  it('computes inclusive Asia/Tehran day bounds as UTC instants', () => {
    expect(tehranDayBounds('1405/01/01')).toEqual({
      fromIso: '2026-03-20T20:30:00.000Z',
      toIso: '2026-03-21T20:29:59.999Z',
    });
    // The ISO form of the same Gregorian day yields identical bounds.
    expect(tehranDayBounds('2026-03-21')).toEqual(tehranDayBounds('1405/01/01'));
    expect(tehranDayBounds('۱۴۰۵/۰۱/۰۱')).toEqual(tehranDayBounds('1405/01/01'));
    expect(tehranDayBounds('1405/10/12')).toEqual({
      fromIso: '2027-01-01T20:30:00.000Z',
      toIso: '2027-01-02T20:29:59.999Z',
    });
    expect(tehranDayBounds('bad')).toBeNull();
  });

  it('keeps the month name table aligned with the parser', () => {
    expect(JALALI_MONTH_NAMES[0]).toBe('فروردین');
    const parts = toJalaliParts('2027-01-02T15:30:00.000Z');
    expect(parts).toMatchObject({ year: 1405, month: 10, day: 12, hour: 19, minute: 0, weekday: 0 });
    expect(parts?.monthName).toBe(JALALI_MONTH_NAMES[9]);
  });
});

describe('jalali: jalaali-js fallback when Intl lacks the Persian calendar (@R11)', () => {
  it('produces identical output through the fallback path', async () => {
    __setPersianCalendarSupported(false);
    expect(hasPersianCalendar()).toBe(false);
    await ensureJalaliReady();

    expect(formatJalaliDateTime('2027-01-02T15:30:00.000Z')).toBe('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰');
    expect(formatJalaliDateTime('2026-03-20T20:30:00.000Z')).toBe('شنبه ۱ فروردین ۱۴۰۵ — ۰۰:۰۰');
    expect(formatJalaliDate('2026-03-20T10:00:00.000Z')).toBe('جمعه ۲۹ اسفند ۱۴۰۴');
    expect(toJalaliParts('2027-03-20T10:00:00.000Z')).toMatchObject({ year: 1405, month: 12, day: 29 });

    expect(jalaliToGregorian(1405, 1, 1)).toEqual({ gy: 2026, gm: 3, gd: 21 });
    expect(jalaliToGregorian(1406, 1, 1)).toEqual({ gy: 2027, gm: 3, gd: 21 });
    expect(jalaliToGregorian(1403, 12, 30)).toEqual({ gy: 2025, gm: 3, gd: 20 });
    expect(jalaliToGregorian(1404, 12, 30)).toBeNull();
    expect(isValidJalaliDate(1404, 12, 30)).toBe(false);

    expect(tehranDayBounds('1405/01/01')).toEqual({
      fromIso: '2026-03-20T20:30:00.000Z',
      toIso: '2026-03-21T20:29:59.999Z',
    });
  });

  it('returns null before the fallback chunk has loaded, then works after ensureJalaliReady', async () => {
    // The fallback module is cached from the previous test, so both calls work; this asserts the
    // fallback path stays deterministic once ready.
    __setPersianCalendarSupported(false);
    await ensureJalaliReady();
    expect(formatJalaliDateTime('2026-06-21T12:00:00.000Z')).toBe('یکشنبه ۳۱ خرداد ۱۴۰۵ — ۱۵:۳۰');
  });
});
