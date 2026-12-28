// @R38 @R39 @R50 @R51 — pure admin form helpers: Jalali date + Tehran time <-> ISO UTC round
// trip, Persian/Arabic/Latin digit inputs (R50), invalid date/time rejection, seat preview and
// the diff-only EventUpdateRequest builder (no rows/seatsPerRow keys).
import { describe, expect, it } from 'vitest';

import {
  buildEditPatch,
  baselineEditValues,
  computeSeatPreview,
  formatLayoutFormula,
  validateNewEvent,
} from '../../../../../src/web/src/features/admin/eventForm';
import {
  isoToJalaliInputs,
  jalaliTehranToIso,
  parseIntegerInput,
  parseJalaliDateInput,
  parseTehranTimeInput,
} from '../../../../../src/web/src/features/admin/schedule';
import {
  EVENT_ID_A,
  FUTURE_END_ISO,
  FUTURE_START_ISO,
  PAST_END_ISO,
  PAST_START_ISO,
  makeAdminEvent,
} from './_helpers';

const NOW_PAST = Date.parse('2026-12-28T12:00:00.000Z'); // after PAST_*, before FUTURE_*

describe('schedule: Jalali date + Tehran time <-> ISO UTC (@R38 @R39 @R51)', () => {
  it('converts «۱۴۰۵/۱۰/۱۲» + «۱۹:۰۰» (Tehran, +03:30) to 2027-01-02T15:30:00.000Z', () => {
    expect(jalaliTehranToIso('۱۴۰۵/۱۰/۱۲', '۱۹:۰۰')).toBe('2027-01-02T15:30:00.000Z');
  });

  it('accepts Latin and Arabic-Indic digits identically (R50)', () => {
    expect(jalaliTehranToIso('1405/10/12', '19:00')).toBe('2027-01-02T15:30:00.000Z');
    expect(jalaliTehranToIso('١٤٠٥/١٠/١٢', '١٩:٠٠')).toBe('2027-01-02T15:30:00.000Z');
    expect(jalaliTehranToIso(' 1405/10/12 ', ' 19:00 ')).toBe('2027-01-02T15:30:00.000Z');
  });

  it('handles the Tehran midnight → previous UTC day boundary', () => {
    // 00:30 Tehran on 12 Dey 1405 = 21:00 UTC on 1 January 2027.
    expect(jalaliTehranToIso('۱۴۰۵/۱۰/۱۲', '۰۰:۳۰')).toBe('2027-01-01T21:00:00.000Z');
  });

  it('accepts single-digit month/day and hour inputs', () => {
    const iso = jalaliTehranToIso('1405/1/2', '7:05');
    expect(iso).not.toBeNull();
    expect(isoToJalaliInputs(iso as string)).toEqual({ date: '۱۴۰۵/۰۱/۰۲', time: '۰۷:۰۵' });
  });

  it('round-trips ISO instants through Persian-digit Jalali inputs', () => {
    const instants = [
      '2027-01-02T15:30:00.000Z',
      '2027-01-01T21:00:00.000Z',
      '2027-03-20T20:29:00.000Z', // 29 Esfand 1405 23:59 Tehran — last minute of the year
      '2027-03-20T20:30:00.000Z', // 1 Farvardin 1406 00:00 Tehran — Nowruz
    ];
    for (const iso of instants) {
      const inputs = isoToJalaliInputs(iso);
      expect(inputs).not.toBeNull();
      expect(jalaliTehranToIso(inputs!.date, inputs!.time)).toBe(iso);
    }
  });

  it('isoToJalaliInputs returns Persian digits for date and time', () => {
    expect(isoToJalaliInputs('2027-01-02T15:30:00.000Z')).toEqual({
      date: '۱۴۰۵/۱۰/۱۲',
      time: '۱۹:۰۰',
    });
    expect(isoToJalaliInputs('not-a-date')).toBeNull();
    expect(isoToJalaliInputs('')).toBeNull();
  });

  it('rejects non-existent Jalali dates', () => {
    // 1403 is a leap year (Esfand has 30 days); 1404 and 1405 are not.
    expect(parseJalaliDateInput('1403/12/30')).toEqual({ jy: 1403, jm: 12, jd: 30 });
    expect(parseJalaliDateInput('1404/12/30')).toBeNull();
    expect(parseJalaliDateInput('1405/12/30')).toBeNull();
    expect(parseJalaliDateInput('۱۴۰۵/۱۲/۲۹')).toEqual({ jy: 1405, jm: 12, jd: 29 });
    // Months 1–6 have 31 days, 7–11 have 30 days.
    expect(parseJalaliDateInput('1405/06/31')).not.toBeNull();
    expect(parseJalaliDateInput('1405/07/31')).toBeNull();
    expect(parseJalaliDateInput('1405/13/01')).toBeNull();
    expect(parseJalaliDateInput('1405/00/10')).toBeNull();
    expect(parseJalaliDateInput('1405/10/00')).toBeNull();
  });

  it('rejects malformed date strings', () => {
    for (const bad of ['', '   ', 'abc', '1405-10-12', '1405/10', '1405/10/12/1', '14051/10/12', '1405/10/12x']) {
      expect(parseJalaliDateInput(bad)).toBeNull();
      expect(jalaliTehranToIso(bad, '19:00')).toBeNull();
    }
  });

  it('parses 24-hour Tehran times with Persian digits and rejects out-of-range values', () => {
    expect(parseTehranTimeInput('19:00')).toEqual({ hh: 19, mm: 0 });
    expect(parseTehranTimeInput('۱۹:۳۰')).toEqual({ hh: 19, mm: 30 });
    expect(parseTehranTimeInput('7:05')).toEqual({ hh: 7, mm: 5 });
    expect(parseTehranTimeInput('23:59')).toEqual({ hh: 23, mm: 59 });
    for (const bad of ['', '24:00', '12:60', '12:5', '12', '12:00:00', 'ab:cd', '-1:00']) {
      expect(parseTehranTimeInput(bad)).toBeNull();
    }
    expect(jalaliTehranToIso('1405/10/12', '24:00')).toBeNull();
  });

  it('parseIntegerInput normalizes Persian and Arabic-Indic digits (R50)', () => {
    expect(parseIntegerInput('۱۲۳')).toBe(123);
    expect(parseIntegerInput('١٢٣')).toBe(123);
    expect(parseIntegerInput(' 42 ')).toBe(42);
    expect(parseIntegerInput('0')).toBe(0);
    expect(parseIntegerInput('-5')).toBe(-5);
    expect(parseIntegerInput('12.5')).toBeNull();
    expect(parseIntegerInput('1e3')).toBeNull();
    expect(parseIntegerInput('')).toBeNull();
    expect(parseIntegerInput('۱۲ هزار')).toBeNull();
    expect(parseIntegerInput('99999999999999999999')).toBeNull();
  });
});

describe('seat layout preview + create validation (@R38 @R50)', () => {
  it('formats the layout formula in Persian digits', () => {
    expect(formatLayoutFormula(12, 10)).toBe('۱۲ ردیف × ۱۰ صندلی = ۱۲۰ صندلی');
    expect(formatLayoutFormula(1, 1)).toBe('۱ ردیف × ۱ صندلی = ۱ صندلی');
  });

  it('computeSeatPreview multiplies typed rows × seats and flags out-of-range totals', () => {
    expect(computeSeatPreview('۱۲', '۱۰')).toEqual({ rows: 12, seatsPerRow: 10, total: 120, outOfRange: false });
    expect(computeSeatPreview('50', '20')).toEqual({ rows: 50, seatsPerRow: 20, total: 1000, outOfRange: true });
    expect(computeSeatPreview('0', '10').outOfRange).toBe(true);
    expect(computeSeatPreview('501', '1').outOfRange).toBe(true);
    expect(computeSeatPreview('', '10')).toEqual({ rows: null, seatsPerRow: 10, total: null, outOfRange: false });
  });

  const validValues = {
    title: 'همایش سالانه هوش مصنوعی',
    description: 'برنامه کامل همایش.',
    venue: 'تالار اجتماعات',
    startDate: '۱۴۰۵/۱۰/۱۲',
    startTime: '۱۹:۰۰',
    endDate: '۱۴۰۵/۱۰/۱۲',
    endTime: '۲۱:۳۰',
    priceToman: '۱۲۰۰۰۰',
    rows: '۱۲',
    seatsPerRow: '۱۰',
    status: 'draft' as const,
  };

  it('produces the exact EventCreateRequest payload (only schema keys) with numeric values', () => {
    const { errors, payload } = validateNewEvent(validValues, NOW_PAST);
    expect(errors).toEqual({});
    expect(payload).not.toBeNull();
    expect(Object.keys(payload!).sort()).toEqual(
      [
        'title',
        'description',
        'venue',
        'startAt',
        'endAt',
        'priceToman',
        'status',
        'rows',
        'seatsPerRow',
      ].sort(),
    );
    expect(payload).toEqual({
      title: 'همایش سالانه هوش مصنوعی',
      description: 'برنامه کامل همایش.',
      venue: 'تالار اجتماعات',
      startAt: FUTURE_START_ISO,
      endAt: FUTURE_END_ISO,
      priceToman: 120_000,
      status: 'draft',
      rows: 12,
      seatsPerRow: 10,
    });
  });

  it('mirrors server rules: title length, description, venue, schedule order and future publish', () => {
    expect(validateNewEvent({ ...validValues, title: 'اب' }, NOW_PAST).errors.title).toBeDefined();
    expect(validateNewEvent({ ...validValues, description: '   ' }, NOW_PAST).errors.description).toBeDefined();
    expect(validateNewEvent({ ...validValues, venue: 'x' }, NOW_PAST).errors.venue).toBeDefined();
    expect(validateNewEvent({ ...validValues, priceToman: '-1' }, NOW_PAST).errors.priceToman).toBeDefined();
    expect(validateNewEvent({ ...validValues, rows: '0' }, NOW_PAST).errors.rows).toBeDefined();
    expect(validateNewEvent({ ...validValues, seatsPerRow: '501' }, NOW_PAST).errors.seatsPerRow).toBeDefined();

    // End equal to or before start.
    const sameTime = validateNewEvent({ ...validValues, endTime: '۱۹:۰۰' }, NOW_PAST);
    expect(sameTime.errors.endDate).toBeDefined();
    expect(sameTime.payload).toBeNull();
    const earlierDay = validateNewEvent(
      { ...validValues, endDate: '۱۴۰۵/۱۰/۱۱', endTime: '۲۳:۰۰' },
      NOW_PAST,
    );
    expect(earlierDay.errors.endDate).toBeDefined();

    // Publishing requires a start in the future; draft does not.
    // 5 Dey 1405 = 26 December 2026, before NOW_PAST (28 December 2026).
    const publishedPast = validateNewEvent(
      { ...validValues, status: 'published', startDate: '۱۴۰۵/۱۰/۰۵', endDate: '۱۴۰۵/۱۰/۰۶' },
      NOW_PAST,
    );
    expect(publishedPast.errors.startDate).toBeDefined();
    expect(publishedPast.payload).toBeNull();
    const draftPast = validateNewEvent(
      { ...validValues, status: 'draft', startDate: '۱۴۰۵/۱۰/۰۵', endDate: '۱۴۰۵/۱۰/۰۶' },
      NOW_PAST,
    );
    expect(draftPast.errors).toEqual({});
    expect(draftPast.payload?.status).toBe('draft');

    // Total seats > 500 attaches to seatsPerRow (same as the server's 422 field).
    const tooMany = validateNewEvent({ ...validValues, rows: '50', seatsPerRow: '20' }, NOW_PAST);
    expect(tooMany.errors.seatsPerRow).toBe('تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد.');
    expect(tooMany.errors.rows).toBeUndefined();
    expect(tooMany.payload).toBeNull();
  });
});

describe('edit patch builder: diff-only EventUpdateRequest (@R39)', () => {
  const event = makeAdminEvent();

  it('returns an empty patch and not dirty when nothing changed', () => {
    const values = baselineEditValues(event);
    const result = buildEditPatch(values, event, NOW_PAST);
    expect(result.patch).toEqual({});
    expect(result.errors).toEqual({});
    expect(result.dirty).toBe(false);
  });

  it('sends only the changed title', () => {
    const values = { ...baselineEditValues(event), title: 'عنوان تازه همایش' };
    const result = buildEditPatch(values, event, NOW_PAST);
    expect(result.patch).toEqual({ title: 'عنوان تازه همایش' });
    expect(result.errors).toEqual({});
    expect(result.dirty).toBe(true);
  });

  it('sends addRows only when greater than zero and never rows/seatsPerRow', () => {
    const base = baselineEditValues(event);
    expect(buildEditPatch({ ...base, addRows: '' }, event, NOW_PAST).patch).toEqual({});
    expect(buildEditPatch({ ...base, addRows: '۰' }, event, NOW_PAST).patch).toEqual({});
    const added = buildEditPatch({ ...base, addRows: '۳' }, event, NOW_PAST);
    expect(added.patch).toEqual({ addRows: 3 });
    expect(Object.keys(added.patch)).not.toContain('rows');
    expect(Object.keys(added.patch)).not.toContain('seatsPerRow');
  });

  it('rejects appended rows that push the merged total over 500', () => {
    // 12 × 10 = 120 seats → at most 38 more rows (380 seats) fit.
    const values = { ...baselineEditValues(event), addRows: '39' };
    const result = buildEditPatch(values, event, NOW_PAST);
    expect(result.patch).toEqual({});
    expect(result.errors.addRows).toBe('تعداد کل صندلی‌ها پس از افزودن نباید از ۵۰۰ بیشتر شود.');
  });

  it('rejects a published result whose merged start is in the past', () => {
    const pastPublished = makeAdminEvent({
      id: EVENT_ID_A,
      status: 'published',
      startAt: PAST_START_ISO,
      endAt: PAST_END_ISO,
    });
    const values = { ...baselineEditValues(pastPublished), title: 'عنوان تازه همایش' };
    const result = buildEditPatch(values, pastPublished, NOW_PAST);
    expect(result.errors.startDate).toBe('زمان شروع باید در آینده باشد.');
    expect(result.dirty).toBe(true);
    // The page blocks submit whenever errors is non-empty, even though the title itself is valid.
    expect(result.patch.title).toBe('عنوان تازه همایش');
  });

  it('checks end > start on the merged values', () => {
    const values = { ...baselineEditValues(event), endTime: '۱۸:۰۰' };
    const result = buildEditPatch(values, event, NOW_PAST);
    expect(result.errors.endDate).toBe('زمان پایان باید بعد از زمان شروع باشد.');
  });
});
