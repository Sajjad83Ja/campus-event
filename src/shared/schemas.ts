// Strict zod request schemas shared by API validation middleware and SPA client hints.
// Contract: api/openapi.yaml (frozen). Every object schema is .strict() so unknown fields are rejected (R44).
import { z } from 'zod';
import {
  CARDHOLDER_NAME_MAX,
  CARDHOLDER_NAME_MIN,
  CARD_NUMBER_DIGITS,
  CVV2_MAX_DIGITS,
  CVV2_MIN_DIGITS,
  DESCRIPTION_MAX,
  EMAIL_MAX,
  EVENT_STATUSES,
  EVENT_WRITABLE_STATUSES,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  MAX_PRICE_TOMAN,
  MAX_ROWS,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEATS_PER_EVENT,
  MAX_SEATS_PER_HOLD,
  MAX_SEATS_PER_ROW,
  MIN_PRICE_TOMAN,
  MIN_ROWS,
  MIN_SEATS_PER_EVENT,
  MIN_SEATS_PER_HOLD,
  MIN_SEATS_PER_ROW,
  NAME_MAX,
  NAME_MIN,
  ORDER_STATUSES,
  PAGINATION_DEFAULT_PAGE,
  PAGINATION_DEFAULT_PAGE_SIZE,
  PAGINATION_MAX_PAGE_SIZE,
  PASSWORD_MAX,
  PASSWORD_MIN,
  TITLE_MAX,
  TITLE_MIN,
  UUID_V4_REGEX,
  VENUE_MAX,
  VENUE_MIN,
} from './constants';
import { normalizeDigits, toPersianDigits } from './format';

export const VALIDATION_MESSAGES = {
  name: 'نام باید بین ۲ تا ۶۰ نویسه باشد.',
  email: 'ایمیل معتبر نیست.',
  password: 'رمز عبور باید حداقل ۸ نویسه و شامل حرف و رقم باشد.',
  passwordRequired: 'رمز عبور را وارد کنید.',
  title: 'عنوان باید بین ۳ تا ۱۲۰ نویسه باشد.',
  description: 'توضیحات حداکثر ۵۰۰۰ نویسه است.',
  venue: 'نام مکان باید بین ۲ تا ۱۲۰ نویسه باشد.',
  startAt: 'زمان شروع نامعتبر است.',
  endAtFormat: 'زمان پایان نامعتبر است.',
  endAtOrder: 'زمان پایان باید بعد از زمان شروع باشد.',
  priceToman: 'قیمت باید عدد صحیح نامنفی (تومان) باشد.',
  status: 'وضعیت نامعتبر است.',
  rows: 'تعداد ردیف‌ها باید بین ۱ تا ۵۰۰ باشد.',
  seatsPerRow: 'تعداد صندلی هر ردیف باید بین ۱ تا ۵۰۰ باشد.',
  seatCount: 'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد.',
  addRows: 'تعداد ردیف‌های افزودنی باید بین ۰ تا ۵۰۰ باشد.',
  emptyPatch: 'حداقل یک فیلد برای ویرایش لازم است.',
  eventId: 'شناسه رویداد نامعتبر است.',
  seatIds: 'شناسه صندلی نامعتبر است.',
  seatIdsCount: 'تعداد صندلی‌ها باید بین ۱ تا ۶ باشد.',
  seatIdsDuplicate: 'شناسه صندلی تکراری است.',
  id: 'شناسه نامعتبر است.',
  cardNumber: 'شماره کارت باید ۱۶ رقم باشد.',
  expiry: 'تاریخ انقضا باید به شکل MM/YY و در آینده باشد.',
  cvv2: 'کد امنیتی CVV2 باید ۲ تا ۴ رقم باشد.',
  cardholderName: 'نام دارنده کارت باید بین ۲ تا ۸۰ نویسه باشد.',
  attemptId: 'شناسه تلاش پرداخت نامعتبر است.',
  amountToman: 'مبلغ پرداخت نامعتبر است.',
  idempotencyKey: 'کلید Idempotency-Key باید UUID v4 باشد.',
  page: 'شماره صفحه باید حداقل ۱ باشد.',
  pageSize: 'تعداد آیتم در صفحه باید بین ۱ تا ۵۰ باشد.',
  q: 'عبارت جستجو حداکثر ۱۲۰ نویسه است.',
  dateFilter: 'تاریخ فیلتر نامعتبر است.',
} as const;

// --- Field primitives ---

const uuidField = (message: string) => z.string({ error: message }).regex(UUID_V4_REGEX, { error: message });

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trimmed, lowercased, RFC-like email (max 254 chars). */
export const emailSchema = z
  .string({ error: VALIDATION_MESSAGES.email })
  .transform((value) => value.trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(3, { error: VALIDATION_MESSAGES.email })
      .max(EMAIL_MAX, { error: VALIDATION_MESSAGES.email })
      .regex(EMAIL_REGEX, { error: VALIDATION_MESSAGES.email }),
  );

/** Trimmed name, 2-60 chars. */
export const nameSchema = z
  .string({ error: VALIDATION_MESSAGES.name })
  .trim()
  .min(NAME_MIN, { error: VALIDATION_MESSAGES.name })
  .max(NAME_MAX, { error: VALIDATION_MESSAGES.name });

/** 8-128 chars with at least one letter and one digit (R1). Reused by the admin seed (R37). */
export const passwordSchema = z
  .string({ error: VALIDATION_MESSAGES.password })
  .min(PASSWORD_MIN, { error: VALIDATION_MESSAGES.password })
  .max(PASSWORD_MAX, { error: VALIDATION_MESSAGES.password })
  .regex(/\p{L}/u, { error: VALIDATION_MESSAGES.password })
  .regex(/[0-9]/, { error: VALIDATION_MESSAGES.password });

const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?Z$/;

/** True for a valid ISO-8601 UTC instant (YYYY-MM-DDTHH:mm:ss[.sss]Z); rejects rolled-over dates like Feb 30. */
export function isIsoUtcDateTime(value: string): boolean {
  const m = ISO_UTC_RE.exec(value);
  if (!m) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  const normalized = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7] ?? '000'}Z`;
  return date.toISOString() === normalized;
}

const isoUtcDateTime = (message: string) =>
  z.string({ error: message }).refine(isIsoUtcDateTime, { error: message });

const titleField = z
  .string({ error: VALIDATION_MESSAGES.title })
  .trim()
  .min(TITLE_MIN, { error: VALIDATION_MESSAGES.title })
  .max(TITLE_MAX, { error: VALIDATION_MESSAGES.title });
const descriptionField = z
  .string({ error: VALIDATION_MESSAGES.description })
  .max(DESCRIPTION_MAX, { error: VALIDATION_MESSAGES.description });
const venueField = z
  .string({ error: VALIDATION_MESSAGES.venue })
  .trim()
  .min(VENUE_MIN, { error: VALIDATION_MESSAGES.venue })
  .max(VENUE_MAX, { error: VALIDATION_MESSAGES.venue });
const priceField = z
  .number({ error: VALIDATION_MESSAGES.priceToman })
  .int({ error: VALIDATION_MESSAGES.priceToman })
  .min(MIN_PRICE_TOMAN, { error: VALIDATION_MESSAGES.priceToman })
  .max(MAX_PRICE_TOMAN, { error: VALIDATION_MESSAGES.priceToman });
const rowsField = z
  .number({ error: VALIDATION_MESSAGES.rows })
  .int({ error: VALIDATION_MESSAGES.rows })
  .min(MIN_ROWS, { error: VALIDATION_MESSAGES.rows })
  .max(MAX_ROWS, { error: VALIDATION_MESSAGES.rows });
const seatsPerRowField = z
  .number({ error: VALIDATION_MESSAGES.seatsPerRow })
  .int({ error: VALIDATION_MESSAGES.seatsPerRow })
  .min(MIN_SEATS_PER_ROW, { error: VALIDATION_MESSAGES.seatsPerRow })
  .max(MAX_SEATS_PER_ROW, { error: VALIDATION_MESSAGES.seatsPerRow });
const writableEventStatus = z.enum(EVENT_WRITABLE_STATUSES, { error: VALIDATION_MESSAGES.status });

const JALALI_DATE_RE = /^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/;
const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function isValidDateFilter(value: string): boolean {
  if (JALALI_DATE_RE.test(value)) return true;
  if (!ISO_DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Jalali YYYY/MM/DD or ISO YYYY-MM-DD; Persian/Arabic digits are normalised to Latin (R11, R50). */
export const dateFilterSchema = z
  .string({ error: VALIDATION_MESSAGES.dateFilter })
  .transform((value) => normalizeDigits(value).trim())
  .refine(isValidDateFilter, { error: VALIDATION_MESSAGES.dateFilter });

// --- Auth ---

export const registerSchema = z
  .object({
    name: nameSchema,
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z
      .string({ error: VALIDATION_MESSAGES.passwordRequired })
      .min(1, { error: VALIDATION_MESSAGES.passwordRequired })
      .max(PASSWORD_MAX, { error: VALIDATION_MESSAGES.passwordRequired }),
  })
  .strict();
export type LoginInput = z.infer<typeof loginSchema>;

// --- Events (admin create / patch, R38 / R39) ---

export const eventCreateSchema = z
  .object({
    title: titleField,
    description: descriptionField,
    venue: venueField,
    startAt: isoUtcDateTime(VALIDATION_MESSAGES.startAt),
    endAt: isoUtcDateTime(VALIDATION_MESSAGES.endAtFormat),
    priceToman: priceField,
    status: writableEventStatus,
    rows: rowsField,
    seatsPerRow: seatsPerRowField,
  })
  .strict()
  .superRefine((event, ctx) => {
    if (Date.parse(event.endAt) <= Date.parse(event.startAt)) {
      ctx.addIssue({ code: 'custom', path: ['endAt'], message: VALIDATION_MESSAGES.endAtOrder });
    }
    const totalSeats = event.rows * event.seatsPerRow;
    if (totalSeats < MIN_SEATS_PER_EVENT || totalSeats > MAX_SEATS_PER_EVENT) {
      ctx.addIssue({ code: 'custom', path: ['seatsPerRow'], message: VALIDATION_MESSAGES.seatCount });
    }
  });
export type EventCreateInput = z.infer<typeof eventCreateSchema>;

export const eventUpdateSchema = z
  .object({
    title: titleField.optional(),
    description: descriptionField.optional(),
    venue: venueField.optional(),
    startAt: isoUtcDateTime(VALIDATION_MESSAGES.startAt).optional(),
    endAt: isoUtcDateTime(VALIDATION_MESSAGES.endAtFormat).optional(),
    priceToman: priceField.optional(),
    status: writableEventStatus.optional(),
    addRows: z
      .number({ error: VALIDATION_MESSAGES.addRows })
      .int({ error: VALIDATION_MESSAGES.addRows })
      .min(0, { error: VALIDATION_MESSAGES.addRows })
      .max(MAX_ROWS, { error: VALIDATION_MESSAGES.addRows })
      .optional(),
  })
  .strict()
  .superRefine((patch, ctx) => {
    if (Object.values(patch).every((value) => value === undefined)) {
      ctx.addIssue({ code: 'custom', path: [], message: VALIDATION_MESSAGES.emptyPatch });
      return;
    }
    if (
      patch.startAt !== undefined &&
      patch.endAt !== undefined &&
      Date.parse(patch.endAt) <= Date.parse(patch.startAt)
    ) {
      ctx.addIssue({ code: 'custom', path: ['endAt'], message: VALIDATION_MESSAGES.endAtOrder });
    }
  });
export type EventUpdateInput = z.infer<typeof eventUpdateSchema>;

// --- Holds (R15) ---

export function createHoldSchema(maxSeats: number = MAX_SEATS_PER_HOLD) {
  const countMessage = `تعداد صندلی‌ها باید بین ۱ تا ${toPersianDigits(maxSeats)} باشد.`;
  return z
    .object({
      eventId: uuidField(VALIDATION_MESSAGES.eventId),
      seatIds: z
        .array(uuidField(VALIDATION_MESSAGES.seatIds), { error: VALIDATION_MESSAGES.seatIds })
        .min(MIN_SEATS_PER_HOLD, { error: countMessage })
        .max(maxSeats, { error: countMessage })
        .refine((ids) => new Set(ids).size === ids.length, { error: VALIDATION_MESSAGES.seatIdsDuplicate }),
    })
    .strict();
}
export const holdCreateSchema = createHoldSchema();
export type HoldCreateInput = z.infer<typeof holdCreateSchema>;

// --- Path params ---

export const idParamSchema = z.object({ id: uuidField(VALIDATION_MESSAGES.id) }).strict();
export type IdParam = z.infer<typeof idParamSchema>;

// --- Simulated payment gateway (R24, R25, R31) ---

const CARD_NUMBER_RE = /^[0-9 ]{16,19}$/;
const EXPIRY_RE = /^(0[1-9]|1[0-2])\/[0-9]{2}$/;
const CVV2_RE = new RegExp(`^[0-9]{${CVV2_MIN_DIGITS},${CVV2_MAX_DIGITS}}$`);

function isExpiryNotPast(expiry: string, now: Date): boolean {
  const [mm, yy] = expiry.split('/');
  if (mm === undefined || yy === undefined) return false;
  const month = Number(mm);
  const year = 2000 + Number(yy);
  const nowYear = now.getUTCFullYear();
  const nowMonth = now.getUTCMonth() + 1;
  return year > nowYear || (year === nowYear && month >= nowMonth);
}

export function createPaymentAttemptSchema(now: () => Date = () => new Date()) {
  return z
    .object({
      cardNumber: z
        .string({ error: VALIDATION_MESSAGES.cardNumber })
        .regex(CARD_NUMBER_RE, { error: VALIDATION_MESSAGES.cardNumber })
        .refine((value) => value.replace(/ /g, '').length === CARD_NUMBER_DIGITS, {
          error: VALIDATION_MESSAGES.cardNumber,
        })
        .transform((value) => value.replace(/ /g, '')),
      expiry: z
        .string({ error: VALIDATION_MESSAGES.expiry })
        .regex(EXPIRY_RE, { error: VALIDATION_MESSAGES.expiry })
        .refine((value) => isExpiryNotPast(value, now()), { error: VALIDATION_MESSAGES.expiry }),
      cvv2: z.string({ error: VALIDATION_MESSAGES.cvv2 }).regex(CVV2_RE, { error: VALIDATION_MESSAGES.cvv2 }),
      cardholderName: z
        .string({ error: VALIDATION_MESSAGES.cardholderName })
        .trim()
        .min(CARDHOLDER_NAME_MIN, { error: VALIDATION_MESSAGES.cardholderName })
        .max(CARDHOLDER_NAME_MAX, { error: VALIDATION_MESSAGES.cardholderName }),
    })
    .strict();
}
export const paymentAttemptCreateSchema = createPaymentAttemptSchema();
export type PaymentAttemptCreateInput = z.infer<typeof paymentAttemptCreateSchema>;

export const paymentConfirmSchema = z
  .object({
    attemptId: uuidField(VALIDATION_MESSAGES.attemptId),
    amountToman: z
      .number({ error: VALIDATION_MESSAGES.amountToman })
      .int({ error: VALIDATION_MESSAGES.amountToman })
      .min(0, { error: VALIDATION_MESSAGES.amountToman }),
  })
  .strict();
export type PaymentConfirmInput = z.infer<typeof paymentConfirmSchema>;

export const idempotencyKeySchema = z
  .string({ error: VALIDATION_MESSAGES.idempotencyKey })
  .max(IDEMPOTENCY_KEY_MAX_LENGTH, { error: VALIDATION_MESSAGES.idempotencyKey })
  .regex(UUID_V4_REGEX, { error: VALIDATION_MESSAGES.idempotencyKey });

// --- Queries ---

const pageField = z.coerce
  .number({ error: VALIDATION_MESSAGES.page })
  .int({ error: VALIDATION_MESSAGES.page })
  .min(1, { error: VALIDATION_MESSAGES.page })
  .default(PAGINATION_DEFAULT_PAGE);
const pageSizeField = z.coerce
  .number({ error: VALIDATION_MESSAGES.pageSize })
  .int({ error: VALIDATION_MESSAGES.pageSize })
  .min(1, { error: VALIDATION_MESSAGES.pageSize })
  .max(PAGINATION_MAX_PAGE_SIZE, { error: VALIDATION_MESSAGES.pageSize })
  .default(PAGINATION_DEFAULT_PAGE_SIZE);

export const paginationQuerySchema = z
  .object({
    page: pageField,
    pageSize: pageSizeField,
  })
  .strict();
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export const eventsListQuerySchema = z
  .object({
    q: z.string({ error: VALIDATION_MESSAGES.q }).max(MAX_SEARCH_QUERY_LENGTH, { error: VALIDATION_MESSAGES.q }).optional(),
    from: dateFilterSchema.optional(),
    to: dateFilterSchema.optional(),
    page: pageField,
    pageSize: pageSizeField,
  })
  .strict();
export type EventsListQuery = z.infer<typeof eventsListQuerySchema>;

export const adminEventsListQuerySchema = z
  .object({
    status: z.enum(EVENT_STATUSES, { error: VALIDATION_MESSAGES.status }).optional(),
    page: pageField,
    pageSize: pageSizeField,
  })
  .strict();
export type AdminEventsListQuery = z.infer<typeof adminEventsListQuerySchema>;

export const adminReservationsQuerySchema = z
  .object({
    eventId: uuidField(VALIDATION_MESSAGES.eventId).optional(),
    status: z.enum(ORDER_STATUSES, { error: VALIDATION_MESSAGES.status }).optional(),
    page: pageField,
    pageSize: pageSizeField,
  })
  .strict();
export type AdminReservationsQuery = z.infer<typeof adminReservationsQuerySchema>;
