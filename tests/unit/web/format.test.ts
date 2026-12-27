// @R50 @R51 — display formatting: Persian digits/Toman, Jalali date-time in Asia/Tehran, seat labels.
import { describe, expect, it } from 'vitest';

import {
  JALALI_MONTH_NAMES,
  JALALI_WEEKDAY_NAMES,
  SEAT_STATUS_LABELS,
  formatDate,
  formatDateTime,
  formatJalaliDate,
  formatJalaliDateTime,
  formatJalaliShortDate,
  formatJalaliTime,
  formatNumber,
  formatRowLabel,
  formatSeatAriaLabel,
  formatSeatLabel,
  formatSeatLabelFromCode,
  formatTime,
  formatToman,
} from '../../../src/web/src/lib/format';

describe('format: Jalali date-time (@R51)', () => {
  it('formats the reference instant as «شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰» in Tehran', () => {
    // 2027-01-02T15:30:00Z = 19:00 Asia/Tehran (+03:30), Saturday 12 Dey 1405.
    expect(formatJalaliDateTime('2027-01-02T15:30:00.000Z')).toBe('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰');
    expect(formatDateTime('2027-01-02T15:30:00.000Z')).toBe('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰');
  });

  it('formats date and time separately', () => {
    const iso = '2027-01-02T15:30:00.000Z';
    expect(formatJalaliDate(iso)).toBe('شنبه ۱۲ دی ۱۴۰۵');
    expect(formatDate(iso)).toBe('شنبه ۱۲ دی ۱۴۰۵');
    expect(formatJalaliTime(iso)).toBe('۱۹:۰۰');
    expect(formatTime(iso)).toBe('۱۹:۰۰');
    expect(formatJalaliShortDate(iso)).toBe('۱۲ دی ۱۴۰۵');
  });

  it('uses midnight hours as 00:00 (h23), never 24:00', () => {
    // 2026-03-20T20:30:00Z = 1405-01-01 00:00 Tehran.
    expect(formatJalaliDateTime('2026-03-20T20:30:00.000Z')).toBe('شنبه ۱ فروردین ۱۴۰۵ — ۰۰:۰۰');
    expect(formatJalaliTime('2026-03-20T20:30:00.000Z')).toBe('۰۰:۰۰');
  });

  it('accepts Date objects and epoch milliseconds', () => {
    const ms = Date.parse('2027-01-02T15:30:00.000Z');
    expect(formatJalaliDateTime(new Date(ms))).toBe('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰');
    expect(formatJalaliDateTime(ms)).toBe('شنبه ۱۲ دی ۱۴۰۵ — ۱۹:۰۰');
  });

  it('converts across the Tehran day boundary (UTC is still the previous day)', () => {
    // 2026-12-31T21:00:00Z = 1405-10-11 00:30 Tehran (Friday). UTC date is 2026-12-31.
    expect(formatJalaliDateTime('2026-12-31T21:00:00.000Z')).toBe('جمعه ۱۱ دی ۱۴۰۵ — ۰۰:۳۰');
  });

  it('returns an empty string for invalid input instead of throwing', () => {
    expect(formatJalaliDateTime('not-a-date')).toBe('');
    expect(formatJalaliDate('')).toBe('');
    expect(formatJalaliTime('invalid')).toBe('');
    expect(formatJalaliShortDate('invalid')).toBe('');
    expect(formatJalaliDateTime(new Date(Number.NaN))).toBe('');
  });

  it('never emits Latin digits in formatted output', () => {
    const outputs = [
      formatJalaliDateTime('2027-01-02T15:30:00.000Z'),
      formatJalaliDate('2026-03-21T10:00:00.000Z'),
      formatJalaliTime('2026-07-01T05:07:00.000Z'),
      formatJalaliShortDate('2026-07-01T05:07:00.000Z'),
    ];
    for (const output of outputs) {
      expect(output).not.toMatch(/[0-9]/);
    }
  });

  it('exposes the Persian month and Saturday-first weekday tables', () => {
    expect(JALALI_MONTH_NAMES).toHaveLength(12);
    expect(JALALI_MONTH_NAMES[0]).toBe('فروردین');
    expect(JALALI_MONTH_NAMES[9]).toBe('دی');
    expect(JALALI_MONTH_NAMES[11]).toBe('اسفند');
    expect(JALALI_WEEKDAY_NAMES).toEqual([
      'شنبه',
      'یکشنبه',
      'دوشنبه',
      'سه‌شنبه',
      'چهارشنبه',
      'پنجشنبه',
      'جمعه',
    ]);
  });
});

describe('format: numbers and Toman (@R50)', () => {
  it('formats Toman amounts with Persian digits and the U+066C separator', () => {
    expect(formatToman(120000)).toBe('۱۲۰٬۰۰۰ تومان');
    expect(formatToman(45000)).toBe('۴۵٬۰۰۰ تومان');
    expect(formatNumber(250000)).toBe('۲۵۰٬۰۰۰');
  });
});

describe('format: seat labels', () => {
  it('maps stored ASCII row letters to 1-based Persian row numbers', () => {
    expect(formatRowLabel('A')).toBe('۱');
    expect(formatRowLabel('B')).toBe('۲');
    expect(formatRowLabel('Z')).toBe('۲۶');
    expect(formatRowLabel('AA')).toBe('۲۷');
    expect(formatRowLabel('a')).toBe('۱');
    expect(formatRowLabel('الف')).toBe('الف');
    expect(formatRowLabel('1')).toBe('1');
  });

  it('renders «ردیف ۱، صندلی ۵» and converts stored codes like A-12', () => {
    expect(formatSeatLabel('A', 5)).toBe('ردیف ۱، صندلی ۵');
    expect(formatSeatLabel('B', 12)).toBe('ردیف ۲، صندلی ۱۲');
    expect(formatSeatLabelFromCode('A-12')).toBe('ردیف ۱، صندلی ۱۲');
    expect(formatSeatLabelFromCode('C-3')).toBe('ردیف ۳، صندلی ۳');
    expect(formatSeatLabelFromCode('custom')).toBe('custom');
  });

  it('builds accessible seat labels with status and selection', () => {
    expect(formatSeatAriaLabel({ rowLabel: 'B', seatNumber: 5, status: 'available' })).toBe(
      'ردیف ۲، صندلی ۵، در دسترس',
    );
    expect(formatSeatAriaLabel({ rowLabel: 'B', seatNumber: 5, status: 'held' })).toBe(
      'ردیف ۲، صندلی ۵، رزروشده',
    );
    expect(formatSeatAriaLabel({ rowLabel: 'B', seatNumber: 5, status: 'sold' })).toBe(
      'ردیف ۲، صندلی ۵، فروخته‌شده',
    );
    expect(formatSeatAriaLabel({ rowLabel: 'B', seatNumber: 5, status: 'available' }, true)).toBe(
      'ردیف ۲، صندلی ۵، انتخاب شما',
    );
    expect(formatSeatAriaLabel({ rowLabel: 'A', seatNumber: 1 })).toBe('ردیف ۱، صندلی ۱');
  });

  it('exposes legend labels for the three seat statuses', () => {
    expect(SEAT_STATUS_LABELS).toEqual({
      available: 'در دسترس',
      held: 'رزروشده',
      sold: 'فروخته‌شده',
    });
  });
});
