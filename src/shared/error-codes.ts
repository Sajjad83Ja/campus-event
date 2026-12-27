// Error catalogue from design §8 / api/openapi.yaml (frozen). Messages are user-facing Persian.

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'INVALID_CREDENTIALS',
  'EMAIL_TAKEN',
  'UNAUTHENTICATED',
  'SESSION_EXPIRED',
  'FORBIDDEN',
  'CSRF_FAILED',
  'NOT_FOUND',
  'RATE_LIMITED',
  'HOLD_LIMIT',
  'SEAT_UNAVAILABLE',
  'SEAT_NOT_IN_EVENT',
  'EVENT_CANCELLED',
  'EVENT_STARTED',
  'HOLD_EXPIRED',
  'HOLD_NOT_FOUND',
  'ORDER_NOT_PAYABLE',
  'AMOUNT_MISMATCH',
  'IDEMPOTENCY_KEY_REUSED',
  'PAYMENT_ATTEMPT_USED',
  'SEAT_IN_USE',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_FAILED: 'اطلاعات ارسالی نامعتبر است.',
  INVALID_CREDENTIALS: 'ایمیل یا رمز عبور نادرست است.',
  EMAIL_TAKEN: 'ثبت‌نام با این ایمیل امکان‌پذیر نیست.',
  UNAUTHENTICATED: 'برای ادامه باید وارد شوید.',
  SESSION_EXPIRED: 'نشست شما منقضی شده است؛ دوباره وارد شوید.',
  FORBIDDEN: 'دسترسی مجاز نیست.',
  CSRF_FAILED: 'درخواست نامعتبر است.',
  NOT_FOUND: 'موردی یافت نشد.',
  RATE_LIMITED: 'تعداد تلاش‌ها زیاد است؛ کمی بعد دوباره امتحان کنید.',
  HOLD_LIMIT: 'حداکثر تعداد رزرو هم‌زمان فعال است.',
  SEAT_UNAVAILABLE: 'صندلی انتخاب‌شده در دسترس نیست.',
  SEAT_NOT_IN_EVENT: 'صندلی انتخاب‌شده متعلق به این رویداد نیست.',
  EVENT_CANCELLED: 'این رویداد لغو شده است.',
  EVENT_STARTED: 'زمان این رویداد شروع شده است.',
  HOLD_EXPIRED: 'مهلت رزرو صندلی به پایان رسید.',
  HOLD_NOT_FOUND: 'رزرو یافت نشد.',
  ORDER_NOT_PAYABLE: 'پرداخت این سفارش دیگر امکان‌پذیر نیست.',
  AMOUNT_MISMATCH: 'مبلغ پرداخت با مبلغ سفارش هم‌خوانی ندارد.',
  IDEMPOTENCY_KEY_REUSED: 'کلید درخواست تکراری با داده متفاوت است.',
  PAYMENT_ATTEMPT_USED: 'این تلاش پرداخت قبلاً استفاده شده است.',
  SEAT_IN_USE: 'صندلی فروخته‌شده یا رزروشده قابل حذف نیست.',
  INTERNAL_ERROR: 'خطای داخلی رخ داد؛ دوباره تلاش کنید.',
};

// Default HTTP status per code. VALIDATION_FAILED is 422 when field errors are present, else 400.
export const ERROR_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  INVALID_CREDENTIALS: 401,
  EMAIL_TAKEN: 409,
  UNAUTHENTICATED: 401,
  SESSION_EXPIRED: 401,
  FORBIDDEN: 403,
  CSRF_FAILED: 403,
  NOT_FOUND: 404,
  RATE_LIMITED: 429,
  HOLD_LIMIT: 429,
  SEAT_UNAVAILABLE: 409,
  SEAT_NOT_IN_EVENT: 422,
  EVENT_CANCELLED: 409,
  EVENT_STARTED: 409,
  HOLD_EXPIRED: 409,
  HOLD_NOT_FOUND: 404,
  ORDER_NOT_PAYABLE: 409,
  AMOUNT_MISMATCH: 422,
  IDEMPOTENCY_KEY_REUSED: 422,
  PAYMENT_ATTEMPT_USED: 409,
  SEAT_IN_USE: 409,
  INTERNAL_ERROR: 500,
};

export interface ErrorField {
  field: string;
  message: string;
}

export interface ApiErrorDetails {
  conflicts?: string[];
  retryAfterSeconds?: number;
  [key: string]: unknown;
}

export interface ApiErrorBody {
  code: ErrorCode;
  message: string;
  fields?: ErrorField[];
  details?: ApiErrorDetails;
}

export interface ApiErrorEnvelope {
  error: ApiErrorBody;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}
