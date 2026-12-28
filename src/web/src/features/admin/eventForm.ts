// Pure form model + validation for the admin create / edit event pages (R38, R39, R50, R51, R53).
// Mirrors the frozen server rules in `src/shared/schemas.ts` + `src/api/modules/admin/service.ts`
// so invalid input is caught before submitting, and maps server 422 `fields` back to inputs.
import {
  DESCRIPTION_MAX,
  MAX_PRICE_TOMAN,
  MAX_ROWS,
  MAX_SEATS_PER_EVENT,
  MAX_SEATS_PER_ROW,
  MIN_PRICE_TOMAN,
  MIN_ROWS,
  MIN_SEATS_PER_EVENT,
  MIN_SEATS_PER_ROW,
  TITLE_MAX,
  TITLE_MIN,
  VENUE_MAX,
  VENUE_MIN,
} from '@shared/constants';
import type { EventWritableStatus } from '@shared/constants';
import type { ErrorField } from '@shared/error-codes';
import type { AdminEventRow, EventCreateRequest, EventUpdateRequest } from '../../api/types.gen';
import { toPersianDigits } from '../../lib/format';
import {
  isoToJalaliInputs,
  jalaliTehranToIso,
  parseIntegerInput,
  parseJalaliDateInput,
  parseTehranTimeInput,
} from './schedule';

// ---------------------------------------------------------------------------
// Field model
// ---------------------------------------------------------------------------

export interface EventDetailsValues {
  title: string;
  description: string;
  venue: string;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  priceToman: string;
  status: EventWritableStatus;
}

export type EventDetailsField = keyof EventDetailsValues;

export interface EventFormValues extends EventDetailsValues {
  rows: string;
  seatsPerRow: string;
}

export interface EventEditValues extends EventDetailsValues {
  addRows: string;
}

export type EventFormErrorKey =
  | 'title'
  | 'description'
  | 'venue'
  | 'startDate'
  | 'startTime'
  | 'endDate'
  | 'endTime'
  | 'priceToman'
  | 'rows'
  | 'seatsPerRow'
  | 'status'
  | 'addRows';

export type EventFormErrors = Partial<Record<EventFormErrorKey, string>>;

/** DOM ids of the inputs; ErrorSummary links to them, server field names map onto them. */
export const EVENT_FIELD_IDS: Record<EventFormErrorKey, string> = {
  title: 'event-title',
  description: 'event-description',
  venue: 'event-venue',
  startDate: 'event-start-date',
  startTime: 'event-start-time',
  endDate: 'event-end-date',
  endTime: 'event-end-time',
  priceToman: 'event-price',
  rows: 'event-rows',
  seatsPerRow: 'event-seats-per-row',
  status: 'event-status-draft',
  addRows: 'event-add-rows',
};

export const EVENT_STATUS_PUBLISHED_ID = 'event-status-published';

export const EVENT_FIELD_ORDER: readonly EventFormErrorKey[] = [
  'title',
  'description',
  'venue',
  'startDate',
  'startTime',
  'endDate',
  'endTime',
  'priceToman',
  'rows',
  'seatsPerRow',
  'status',
  'addRows',
];

export const EMPTY_EVENT_FORM: EventFormValues = {
  title: '',
  description: '',
  venue: '',
  startDate: '',
  startTime: '',
  endDate: '',
  endTime: '',
  priceToman: '',
  rows: '',
  seatsPerRow: '',
  status: 'draft',
};

// ---------------------------------------------------------------------------
// Persian validation messages (R53)
// ---------------------------------------------------------------------------

export const EVENT_ERROR_MESSAGES = {
  title: 'عنوان باید بین ۳ تا ۱۲۰ نویسه باشد.',
  descriptionRequired: 'توضیحات را وارد کنید.',
  descriptionMax: 'توضیحات حداکثر ۵۰۰۰ نویسه است.',
  venue: 'نام مکان باید بین ۲ تا ۱۲۰ نویسه باشد.',
  startDateRequired: 'تاریخ شروع را وارد کنید (مثلاً ۱۴۰۵/۱۰/۱۲).',
  startDateInvalid: 'تاریخ شروع معتبر نیست؛ آن را مانند ۱۴۰۵/۱۰/۱۲ وارد کنید.',
  startTimeRequired: 'ساعت شروع را وارد کنید (مثلاً ۱۹:۰۰).',
  startTimeInvalid: 'ساعت شروع معتبر نیست؛ آن را مانند ۱۹:۰۰ وارد کنید.',
  endDateRequired: 'تاریخ پایان را وارد کنید (مثلاً ۱۴۰۵/۱۰/۱۲).',
  endDateInvalid: 'تاریخ پایان معتبر نیست؛ آن را مانند ۱۴۰۵/۱۰/۱۲ وارد کنید.',
  endTimeRequired: 'ساعت پایان را وارد کنید (مثلاً ۲۱:۰۰).',
  endTimeInvalid: 'ساعت پایان معتبر نیست؛ آن را مانند ۲۱:۰۰ وارد کنید.',
  endOrder: 'زمان پایان باید بعد از زمان شروع باشد.',
  startFuture: 'زمان شروع باید در آینده باشد.',
  price: 'قیمت باید عدد صحیح نامنفی (تومان) باشد.',
  rows: 'تعداد ردیف‌ها باید بین ۱ تا ۵۰۰ باشد.',
  seatsPerRow: 'تعداد صندلی هر ردیف باید بین ۱ تا ۵۰۰ باشد.',
  seatCount: 'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد.',
  status: 'وضعیت انتشار را انتخاب کنید.',
  addRows: 'تعداد ردیف‌های افزودنی باید بین ۰ تا ۵۰۰ باشد.',
  addRowsTotal: 'تعداد کل صندلی‌ها پس از افزودن نباید از ۵۰۰ بیشتر شود.',
  emptyPatch: 'حداقل یک فیلد را تغییر دهید تا بتوانید ذخیره کنید.',
} as const;

// ---------------------------------------------------------------------------
// Schedule helpers shared with the pages
// ---------------------------------------------------------------------------

export interface ScheduleFieldResult {
  iso: string | null;
  errors: EventFormErrors;
}

/** Validates and converts one Jalali date + Tehran time pair; errors attach to that pair's fields. */
export function validateScheduleField(
  dateValue: string,
  timeValue: string,
  which: 'start' | 'end',
): ScheduleFieldResult {
  const errors: EventFormErrors = {};
  const dateKey = which === 'start' ? 'startDate' : 'endDate';
  const timeKey = which === 'start' ? 'startTime' : 'endTime';

  const dateEmpty = dateValue.trim() === '';
  const timeEmpty = timeValue.trim() === '';
  const dateParsed = dateEmpty ? null : parseJalaliDateInput(dateValue);
  const timeParsed = timeEmpty ? null : parseTehranTimeInput(timeValue);

  if (dateEmpty) {
    errors[dateKey] =
      which === 'start'
        ? EVENT_ERROR_MESSAGES.startDateRequired
        : EVENT_ERROR_MESSAGES.endDateRequired;
  } else if (!dateParsed) {
    errors[dateKey] =
      which === 'start'
        ? EVENT_ERROR_MESSAGES.startDateInvalid
        : EVENT_ERROR_MESSAGES.endDateInvalid;
  }

  if (timeEmpty) {
    errors[timeKey] =
      which === 'start'
        ? EVENT_ERROR_MESSAGES.startTimeRequired
        : EVENT_ERROR_MESSAGES.endTimeRequired;
  } else if (!timeParsed) {
    errors[timeKey] =
      which === 'start'
        ? EVENT_ERROR_MESSAGES.startTimeInvalid
        : EVENT_ERROR_MESSAGES.endTimeInvalid;
  }

  if (dateParsed && timeParsed) {
    const iso = jalaliTehranToIso(dateValue, timeValue);
    if (!iso) {
      errors[dateKey] =
        which === 'start'
          ? EVENT_ERROR_MESSAGES.startDateInvalid
          : EVENT_ERROR_MESSAGES.endDateInvalid;
      return { iso: null, errors };
    }
    return { iso, errors };
  }
  return { iso: null, errors };
}

// ---------------------------------------------------------------------------
// Details validation (shared by create + edit)
// ---------------------------------------------------------------------------

export interface DetailsValidation {
  errors: EventFormErrors;
  startAt: string | null;
  endAt: string | null;
  priceToman: number | null;
  title: string;
  description: string;
  venue: string;
}

/** Validates title, description, venue, both schedule pairs, ordering, publish-future and price. */
export function validateDetails(values: EventDetailsValues, nowMs: number): DetailsValidation {
  const errors: EventFormErrors = {};

  const title = values.title.trim();
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    errors.title = EVENT_ERROR_MESSAGES.title;
  }

  const description = values.description.trim();
  if (description.length === 0) {
    errors.description = EVENT_ERROR_MESSAGES.descriptionRequired;
  } else if (values.description.length > DESCRIPTION_MAX) {
    errors.description = EVENT_ERROR_MESSAGES.descriptionMax;
  }

  const venue = values.venue.trim();
  if (venue.length < VENUE_MIN || venue.length > VENUE_MAX) {
    errors.venue = EVENT_ERROR_MESSAGES.venue;
  }

  const start = validateScheduleField(values.startDate, values.startTime, 'start');
  const end = validateScheduleField(values.endDate, values.endTime, 'end');
  Object.assign(errors, start.errors, end.errors);

  if (start.iso && end.iso) {
    if (Date.parse(end.iso) <= Date.parse(start.iso)) {
      errors.endDate = EVENT_ERROR_MESSAGES.endOrder;
    } else if (values.status === 'published' && Date.parse(start.iso) <= nowMs) {
      errors.startDate = EVENT_ERROR_MESSAGES.startFuture;
    }
  }

  if (values.status !== 'draft' && values.status !== 'published') {
    errors.status = EVENT_ERROR_MESSAGES.status;
  }

  const price = parseIntegerInput(values.priceToman);
  if (price === null || price < MIN_PRICE_TOMAN || price > MAX_PRICE_TOMAN) {
    errors.priceToman = EVENT_ERROR_MESSAGES.price;
  }

  return {
    errors,
    startAt: start.iso,
    endAt: end.iso,
    priceToman: price,
    title,
    description,
    venue,
  };
}

// ---------------------------------------------------------------------------
// Create (new event) validation -> exact EventCreateRequest payload
// ---------------------------------------------------------------------------

export interface NewEventValidation {
  errors: EventFormErrors;
  payload: EventCreateRequest | null;
}

export function validateNewEvent(values: EventFormValues, nowMs: number): NewEventValidation {
  const details = validateDetails(values, nowMs);
  const errors: EventFormErrors = { ...details.errors };

  const rows = parseIntegerInput(values.rows);
  if (rows === null || rows < MIN_ROWS || rows > MAX_ROWS) {
    errors.rows = EVENT_ERROR_MESSAGES.rows;
  }

  const seatsPerRow = parseIntegerInput(values.seatsPerRow);
  if (seatsPerRow === null || seatsPerRow < MIN_SEATS_PER_ROW || seatsPerRow > MAX_SEATS_PER_ROW) {
    errors.seatsPerRow = EVENT_ERROR_MESSAGES.seatsPerRow;
  }

  if (
    rows !== null &&
    seatsPerRow !== null &&
    !errors.rows &&
    !errors.seatsPerRow &&
    rows >= MIN_ROWS &&
    rows <= MAX_ROWS &&
    seatsPerRow >= MIN_SEATS_PER_ROW &&
    seatsPerRow <= MAX_SEATS_PER_ROW
  ) {
    const totalSeats = rows * seatsPerRow;
    if (totalSeats < MIN_SEATS_PER_EVENT || totalSeats > MAX_SEATS_PER_EVENT) {
      // Mirrors the server: the total-seat error attaches to `seatsPerRow`.
      errors.seatsPerRow = EVENT_ERROR_MESSAGES.seatCount;
    }
  }

  const valid =
    Object.keys(errors).length === 0 &&
    details.startAt !== null &&
    details.endAt !== null &&
    details.priceToman !== null &&
    rows !== null &&
    seatsPerRow !== null;

  if (!valid) return { errors, payload: null };

  // Exactly the 9 EventCreateRequest keys (`.strict()` on the server — no extra keys).
  const payload: EventCreateRequest = {
    title: details.title,
    description: details.description,
    venue: details.venue,
    startAt: details.startAt as string,
    endAt: details.endAt as string,
    priceToman: details.priceToman as number,
    status: values.status,
    rows: rows as number,
    seatsPerRow: seatsPerRow as number,
  };
  return { errors, payload };
}

// ---------------------------------------------------------------------------
// Server 422 field mapping
// ---------------------------------------------------------------------------

const SERVER_FIELD_MAP: Record<string, EventFormErrorKey> = {
  title: 'title',
  description: 'description',
  venue: 'venue',
  startAt: 'startDate',
  endAt: 'endDate',
  priceToman: 'priceToman',
  status: 'status',
  rows: 'rows',
  seatsPerRow: 'seatsPerRow',
  addRows: 'addRows',
};

export function mapServerFieldErrors(fields: readonly ErrorField[]): {
  errors: EventFormErrors;
  general: string[];
} {
  const errors: EventFormErrors = {};
  const general: string[] = [];
  for (const item of fields) {
    const key = SERVER_FIELD_MAP[item.field];
    if (key) {
      if (!errors[key]) errors[key] = item.message;
    } else {
      general.push(item.message);
    }
  }
  return { errors, general };
}

/** Builds the ErrorSummary items in visual field order. */
export function toSummaryErrors(errors: EventFormErrors): Array<{
  field: string;
  fieldId: string;
  message: string;
}> {
  const items: Array<{ field: string; fieldId: string; message: string }> = [];
  for (const key of EVENT_FIELD_ORDER) {
    const message = errors[key];
    if (message) items.push({ field: key, fieldId: EVENT_FIELD_IDS[key], message });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Seat layout preview (new) + read-only layout (edit)
// ---------------------------------------------------------------------------

export interface SeatPreview {
  rows: number | null;
  seatsPerRow: number | null;
  total: number | null;
  outOfRange: boolean;
}

export function computeSeatPreview(rowsRaw: string, seatsPerRowRaw: string): SeatPreview {
  const rows = parseIntegerInput(rowsRaw);
  const seatsPerRow = parseIntegerInput(seatsPerRowRaw);
  const total = rows !== null && seatsPerRow !== null ? rows * seatsPerRow : null;
  let outOfRange = false;
  if (rows !== null && (rows < MIN_ROWS || rows > MAX_ROWS)) outOfRange = true;
  if (seatsPerRow !== null && (seatsPerRow < MIN_SEATS_PER_ROW || seatsPerRow > MAX_SEATS_PER_ROW)) {
    outOfRange = true;
  }
  if (total !== null && (total < MIN_SEATS_PER_EVENT || total > MAX_SEATS_PER_EVENT)) {
    outOfRange = true;
  }
  return { rows, seatsPerRow, total, outOfRange };
}

/** «۱۲ ردیف × ۱۰ صندلی = ۱۲۰ صندلی» with Persian digits (R50). */
export function formatLayoutFormula(rows: number, seatsPerRow: number): string {
  const total = rows * seatsPerRow;
  return `${toPersianDigits(rows)} ردیف × ${toPersianDigits(seatsPerRow)} صندلی = ${toPersianDigits(total)} صندلی`;
}

/** «۱۲ ردیف × ۱۰ صندلی» without the total (used inside labels). */
export function formatLayoutShape(rows: number, seatsPerRow: number): string {
  return `${toPersianDigits(rows)} ردیف × ${toPersianDigits(seatsPerRow)} صندلی`;
}

// ---------------------------------------------------------------------------
// Edit: baseline values from the loaded event + diff-only EventUpdateRequest
// ---------------------------------------------------------------------------

export function baselineEditValues(event: AdminEventRow): EventEditValues {
  const start = isoToJalaliInputs(event.startAt);
  const end = isoToJalaliInputs(event.endAt);
  return {
    title: event.title,
    description: event.description ?? '',
    venue: event.venue,
    startDate: start?.date ?? '',
    startTime: start?.time ?? '',
    endDate: end?.date ?? '',
    endTime: end?.time ?? '',
    priceToman: toPersianDigits(String(event.priceToman)),
    // Cancelled events never show the status radios (the edit page passes a read-only status
    // line to EventDetailsFields), so this placeholder value is never rendered or submitted.
    status: event.status === 'published' ? 'published' : 'draft',
    addRows: '',
  };
}

export interface EditPatchResult {
  patch: EventUpdateRequest;
  errors: EventFormErrors;
  /** True when anything differs from the baseline or an input is invalid (submit may be pressed). */
  dirty: boolean;
}

/**
 * Diffs the edit form against the loaded event and produces an `.strict()` EventUpdateRequest
 * containing only the changed fields (`addRows` only when > 0; never `rows`/`seatsPerRow`).
 * Cross-field rules run on the merged result, matching the server:
 *   - end > start;
 *   - a published event (or one becoming published) needs startAt in the future;
 *   - (rows + addRows) × seatsPerRow must stay ≤ 500.
 */
export function buildEditPatch(
  values: EventEditValues,
  event: AdminEventRow,
  nowMs: number,
): EditPatchResult {
  const baseline = baselineEditValues(event);
  const patch: EventUpdateRequest = {};
  const errors: EventFormErrors = {};

  // --- title ---
  const title = values.title.trim();
  if (title !== event.title) {
    if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
      errors.title = EVENT_ERROR_MESSAGES.title;
    } else {
      patch.title = title;
    }
  }

  // --- description ---
  const description = values.description.trim();
  if (description !== (event.description ?? '')) {
    if (description.length === 0) {
      errors.description = EVENT_ERROR_MESSAGES.descriptionRequired;
    } else if (values.description.length > DESCRIPTION_MAX) {
      errors.description = EVENT_ERROR_MESSAGES.descriptionMax;
    } else {
      patch.description = description;
    }
  }

  // --- venue ---
  const venue = values.venue.trim();
  if (venue !== event.venue) {
    if (venue.length < VENUE_MIN || venue.length > VENUE_MAX) {
      errors.venue = EVENT_ERROR_MESSAGES.venue;
    } else {
      patch.venue = venue;
    }
  }

  // --- schedule ---
  const startChanged =
    values.startDate !== baseline.startDate || values.startTime !== baseline.startTime;
  const endChanged = values.endDate !== baseline.endDate || values.endTime !== baseline.endTime;
  let startAtIso = event.startAt;
  let endAtIso = event.endAt;
  let scheduleInvalid = false;

  if (startChanged) {
    const result = validateScheduleField(values.startDate, values.startTime, 'start');
    if (result.iso === null) {
      Object.assign(errors, result.errors);
      scheduleInvalid = true;
    } else {
      startAtIso = result.iso;
      if (result.iso !== event.startAt) patch.startAt = result.iso;
    }
  }
  if (endChanged) {
    const result = validateScheduleField(values.endDate, values.endTime, 'end');
    if (result.iso === null) {
      Object.assign(errors, result.errors);
      scheduleInvalid = true;
    } else {
      endAtIso = result.iso;
      if (result.iso !== event.endAt) patch.endAt = result.iso;
    }
  }

  // --- status (cancelled events are read-only and never reach this path) ---
  if (values.status !== baseline.status) {
    if (values.status !== 'draft' && values.status !== 'published') {
      errors.status = EVENT_ERROR_MESSAGES.status;
    } else {
      patch.status = values.status;
    }
  }
  const resultingStatus: EventWritableStatus =
    patch.status ?? (event.status === 'published' ? 'published' : 'draft');

  // --- merged cross-field rules (always evaluated, like the server) ---
  if (!scheduleInvalid) {
    if (Date.parse(endAtIso) <= Date.parse(startAtIso)) {
      errors.endDate = errors.endDate ?? EVENT_ERROR_MESSAGES.endOrder;
    } else if (resultingStatus === 'published' && Date.parse(startAtIso) <= nowMs) {
      errors.startDate = errors.startDate ?? EVENT_ERROR_MESSAGES.startFuture;
    }
  }

  // --- price ---
  const price = parseIntegerInput(values.priceToman);
  if (price === null || price < MIN_PRICE_TOMAN || price > MAX_PRICE_TOMAN) {
    // Only an edit to the price field counts as an error when the admin changed it.
    if (values.priceToman !== baseline.priceToman) errors.priceToman = EVENT_ERROR_MESSAGES.price;
  } else if (price !== event.priceToman) {
    patch.priceToman = price;
  }

  // --- addRows (append-only; blank or 0 means "no new rows") ---
  const addRowsRaw = values.addRows.trim();
  if (addRowsRaw !== '') {
    const addRows = parseIntegerInput(values.addRows);
    if (addRows === null || addRows < 0 || addRows > MAX_ROWS) {
      errors.addRows = EVENT_ERROR_MESSAGES.addRows;
    } else if (addRows > 0) {
      const mergedRows = event.rows + addRows;
      if (
        mergedRows > MAX_ROWS ||
        mergedRows * event.seatsPerRow > MAX_SEATS_PER_EVENT
      ) {
        errors.addRows = EVENT_ERROR_MESSAGES.addRowsTotal;
      } else {
        patch.addRows = addRows;
      }
    }
  }

  return {
    patch,
    errors,
    dirty: Object.keys(patch).length > 0 || Object.keys(errors).length > 0,
  };
}
