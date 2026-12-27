// Status enums, limits and defaults shared by the API and the SPA.
// Sources: specs/001/design.md §3 (DDL), §7 (test cards), §14 (env); api/openapi.yaml.

export const USER_ROLES = ['student', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const EVENT_STATUSES = ['draft', 'published', 'cancelled'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const EVENT_WRITABLE_STATUSES = ['draft', 'published'] as const;
export type EventWritableStatus = (typeof EVENT_WRITABLE_STATUSES)[number];

export const SEAT_STATUSES = ['available', 'held', 'sold'] as const;
export type SeatStatus = (typeof SEAT_STATUSES)[number];

export const HOLD_STATUSES = ['active', 'converted', 'released', 'expired'] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'failed',
  'cancelled',
  'expired',
  'refunded',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_FAILURE_REASONS = ['declined', 'gateway_timeout'] as const;
export type OrderFailureReason = (typeof ORDER_FAILURE_REASONS)[number];

export const PAYMENT_ATTEMPT_STATUSES = [
  'created',
  'used',
  'succeeded',
  'declined',
  'cancelled',
  'timed_out',
] as const;
export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

export const PAYMENT_OUTCOMES = ['pending', 'success', 'declined', 'timeout'] as const;
export type PaymentOutcome = (typeof PAYMENT_OUTCOMES)[number];

export const TICKET_STATUSES = ['valid', 'refunded'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const LOGIN_ATTEMPT_KINDS = ['login_fail', 'login_ip', 'register_ip'] as const;
export type LoginAttemptKind = (typeof LOGIN_ATTEMPT_KINDS)[number];

// --- Environment defaults (design §14) ---
export const DEFAULT_PORT = 3001;
export const DEFAULT_DATABASE_PATH = 'db/data/app.db';
export const DEFAULT_APP_ORIGIN_DEV = 'http://localhost:5173';
export const DEFAULT_APP_ORIGIN_PROD = 'http://localhost:3001';
export const DEFAULT_HOLD_TTL_SECONDS = 600;
export const DEFAULT_PAYMENT_TIMEOUT_SECONDS = 120;
export const DEFAULT_SESSION_ABSOLUTE_HOURS = 12;
export const DEFAULT_SESSION_IDLE_HOURS = 2;
export const DEFAULT_HOLD_LIMIT = 3;
export const DEFAULT_MAX_SEATS_PER_HOLD = 6;
export const DEFAULT_LOGIN_MAX_FAILS = 5;
export const DEFAULT_LOGIN_WINDOW_MINUTES = 15;
export const DEFAULT_IP_MAX_AUTH_PER_WINDOW = 20;
export const DEFAULT_IDEMPOTENCY_TTL_HOURS = 24;

export const SWEEP_INTERVAL_MS = 30_000;
export const SESSION_TOUCH_INTERVAL_SECONDS = 60;
export const JSON_BODY_LIMIT_BYTES = 100 * 1024;

// --- Field bounds (design §3, api/openapi.yaml, spec R1/R15/R38) ---
export const NAME_MIN = 2;
export const NAME_MAX = 60;
export const EMAIL_MAX = 254;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 5000;
export const VENUE_MIN = 2;
export const VENUE_MAX = 120;

export const MIN_PRICE_TOMAN = 0;
export const MAX_PRICE_TOMAN = Number.MAX_SAFE_INTEGER;

export const MIN_ROWS = 1;
export const MAX_ROWS = 500;
export const MIN_SEATS_PER_ROW = 1;
export const MAX_SEATS_PER_ROW = 500;
export const MIN_SEATS_PER_EVENT = 1;
export const MAX_SEATS_PER_EVENT = 500;

export const MIN_SEATS_PER_HOLD = 1;
export const MAX_SEATS_PER_HOLD = DEFAULT_MAX_SEATS_PER_HOLD;

export const CARD_NUMBER_DIGITS = 16;
export const CARDHOLDER_NAME_MIN = 2;
export const CARDHOLDER_NAME_MAX = 80;
export const CVV2_MIN_DIGITS = 2;
export const CVV2_MAX_DIGITS = 4;

export const PAGINATION_DEFAULT_PAGE = 1;
export const PAGINATION_DEFAULT_PAGE_SIZE = 20;
export const PAGINATION_MAX_PAGE_SIZE = 50;
export const MAX_SEARCH_QUERY_LENGTH = 120;
export const IDEMPOTENCY_KEY_MAX_LENGTH = 255;

// --- UUID v4 (all ids in the system are crypto.randomUUID()) ---
export const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV4(value: string): boolean {
  return UUID_V4_REGEX.test(value);
}

// --- Ticket codes: 24-char RFC 4648 base32 from 15 random bytes (~120 bits) ---
export const TICKET_CODE_LENGTH = 24;
export const TICKET_CODE_RANDOM_BYTES = 15;
export const TICKET_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TICKET_CODE_REGEX = /^[A-Z2-7]{24}$/;

// --- Simulated gateway test-card table (design §7, ADR 0004); spaces are ignored ---
export const TEST_CARD_SUCCESS = '4242424242424242';
export const TEST_CARD_DECLINED = '4000000000000002';
export const TEST_CARD_TIMEOUT = '4000000000009995';

export const TEST_CARD_TABLE = [
  { cardNumber: TEST_CARD_SUCCESS, display: '4242 4242 4242 4242', outcome: 'success' },
  { cardNumber: TEST_CARD_DECLINED, display: '4000 0000 0000 0002', outcome: 'declined' },
  { cardNumber: TEST_CARD_TIMEOUT, display: '4000 0000 0000 9995', outcome: 'timeout' },
] as const;

export type TestCardOutcome = 'success' | 'declined' | 'timeout';

export function testCardOutcome(cardNumber: string): TestCardOutcome {
  const digits = cardNumber.replace(/\s+/g, '');
  if (digits === TEST_CARD_SUCCESS) return 'success';
  if (digits === TEST_CARD_TIMEOUT) return 'timeout';
  return 'declined';
}

// --- Cookies and headers (design §6) ---
export const SESSION_COOKIE_NAME = 'sid';
export const CSRF_COOKIE_NAME = 'csrf';
export const CSRF_HEADER_NAME = 'X-CSRF-Token';
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

// --- Frozen API paths (api/openapi.yaml) ---
export const API_PATHS = {
  health: '/api/health',
  register: '/api/auth/register',
  login: '/api/auth/login',
  logout: '/api/auth/logout',
  me: '/api/auth/me',
  events: '/api/events',
  event: (id: string) => `/api/events/${id}`,
  holds: '/api/holds',
  hold: (id: string) => `/api/holds/${id}`,
  checkout: (holdId: string) => `/api/holds/${holdId}/checkout`,
  orders: '/api/orders',
  order: (id: string) => `/api/orders/${id}`,
  paymentAttempts: (orderId: string) => `/api/orders/${orderId}/payment-attempts`,
  paymentConfirm: (orderId: string) => `/api/orders/${orderId}/payment-confirm`,
  paymentCancel: (orderId: string) => `/api/orders/${orderId}/payment-cancel`,
  tickets: '/api/tickets',
  ticket: (id: string) => `/api/tickets/${id}`,
  adminEvents: '/api/admin/events',
  adminEvent: (id: string) => `/api/admin/events/${id}`,
  adminCancelEvent: (id: string) => `/api/admin/events/${id}/cancel`,
  adminReservations: '/api/admin/reservations',
} as const;
