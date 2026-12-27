// Hand-maintained TypeScript mirror of the frozen contract `api/openapi.yaml` (OpenAPI 3.1.0,
// 23 operations). Shape: generated-client style — every schema becomes an exported interface/type,
// and `ApiOperations` maps each operationId to its method, path, request and response types.
//
// Conventions for feature code (B7–B9):
//   import type { EventDetail, Hold, Order, ApiResponse, ApiRequest } from '../../api/types.gen';
//   type EventDetailResponse = ApiResponse<'getEvent'>;
//
// Enum unions come from `@shared/constants` / `@shared/error-codes` so the API and SPA cannot drift.
import type {
  EventStatus,
  EventWritableStatus,
  HoldStatus,
  OrderFailureReason,
  OrderStatus,
  PaymentOutcome,
  SeatStatus,
  TicketStatus,
  UserRole,
} from '@shared/constants';
import type { ApiErrorDetails, ErrorCode, ErrorField } from '@shared/error-codes';

export type {
  ApiErrorDetails,
  ErrorCode,
  ErrorField,
  EventStatus,
  EventWritableStatus,
  HoldStatus,
  OrderFailureReason,
  OrderStatus,
  PaymentOutcome,
  SeatStatus,
  TicketStatus,
  UserRole,
};

// ---------------------------------------------------------------------------
// system
// ---------------------------------------------------------------------------

/** GET /api/health */
export interface HealthResponse {
  status: 'ok';
  time: string;
}

// ---------------------------------------------------------------------------
// auth
// ---------------------------------------------------------------------------

/** components.schemas.User */
export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

/** components.schemas.AuthResponse */
export interface AuthResponse {
  user: User;
}

/** components.schemas.RegisterRequest (additionalProperties: false) */
export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

/** components.schemas.LoginRequest (additionalProperties: false) */
export interface LoginRequest {
  email: string;
  password: string;
}

/** POST /api/auth/logout 200 */
export interface LogoutResponse {
  ok: true;
}

// ---------------------------------------------------------------------------
// events
// ---------------------------------------------------------------------------

/** components.schemas.EventSummary */
export interface EventSummary {
  id: string;
  title: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  totalSeats: number;
  availableSeats: number;
}

/** components.schemas.Seat */
export interface Seat {
  id: string;
  rowLabel: string;
  seatNumber: number;
  /** Stored label such as "A-1". */
  label: string;
  status: SeatStatus;
}

/** components.schemas.EventDetail */
export interface EventDetail {
  id: string;
  title: string;
  description: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  status: 'published';
  rows: number;
  seatsPerRow: number;
  seats: Seat[];
}

// ---------------------------------------------------------------------------
// holds
// ---------------------------------------------------------------------------

/** components.schemas.HoldCreateRequest (additionalProperties: false) */
export interface HoldCreateRequest {
  eventId: string;
  /** 1..6 unique seat ids. */
  seatIds: string[];
}

/** components.schemas.Hold */
export interface Hold {
  id: string;
  eventId: string;
  status: HoldStatus;
  expiresAt: string;
  createdAt: string;
  orderId?: string | null;
  seats: Seat[];
}

// ---------------------------------------------------------------------------
// orders
// ---------------------------------------------------------------------------

/** components.schemas.Order */
export interface Order {
  id: string;
  eventId: string;
  eventTitle: string;
  holdId: string;
  status: OrderStatus;
  totalToman: number;
  seatCount: number;
  failureReason?: OrderFailureReason | null;
  refundAmount?: number | null;
  refundedAt?: string | null;
  createdAt: string;
  paidAt?: string | null;
  updatedAt: string;
  seats?: Seat[];
  tickets?: Ticket[];
}

/** components.schemas.CheckoutResponse */
export interface CheckoutResponse {
  order: Order;
  /** Equals the hold's expiresAt; the payment deadline. */
  deadlineAt: string;
}

// ---------------------------------------------------------------------------
// tickets
// ---------------------------------------------------------------------------

/** components.schemas.Ticket */
export interface Ticket {
  id: string;
  code: string;
  orderId: string;
  eventId: string;
  eventTitle: string;
  venue: string;
  startAt: string;
  rowLabel: string;
  seatNumber: number;
  seatLabel: string;
  priceToman: number;
  status: TicketStatus;
  refundAmount?: number | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// simulated payment gateway
// ---------------------------------------------------------------------------

/** components.schemas.PaymentAttemptCreateRequest (additionalProperties: false) */
export interface PaymentAttemptCreateRequest {
  cardNumber: string;
  /** Future MM/YY. */
  expiry: string;
  cvv2: string;
  cardholderName: string;
}

/** components.schemas.PaymentAttempt */
export interface PaymentAttempt {
  id: string;
  orderId: string;
  outcome: PaymentOutcome;
  amountToman: number;
  last4: string;
  deadlineAt: string;
}

/** components.schemas.PaymentConfirmRequest (additionalProperties: false) */
export interface PaymentConfirmRequest {
  attemptId: string;
  /** Compared to the stored order total; never used to set the price. */
  amountToman: number;
}

/** components.schemas.PaymentConfirmResponse (also returned by payment-cancel) */
export interface PaymentConfirmResponse {
  orderId: string;
  status: OrderStatus;
  failureReason?: OrderFailureReason | null;
  refundAmount?: number | null;
  tickets?: Ticket[];
}

// ---------------------------------------------------------------------------
// admin
// ---------------------------------------------------------------------------

/** components.schemas.EventCreateRequest (additionalProperties: false) */
export interface EventCreateRequest {
  title: string;
  description: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  status: EventWritableStatus;
  rows: number;
  seatsPerRow: number;
}

/** components.schemas.EventUpdateRequest (additionalProperties: false, minProperties: 1) */
export interface EventUpdateRequest {
  title?: string;
  description?: string;
  venue?: string;
  startAt?: string;
  endAt?: string;
  priceToman?: number;
  status?: EventWritableStatus;
  /** Append rows (cannot remove or relabel held/sold seats). */
  addRows?: number;
}

/** components.schemas.AdminEventRow */
export interface AdminEventRow {
  id: string;
  title: string;
  description?: string;
  venue: string;
  startAt: string;
  endAt: string;
  priceToman: number;
  status: EventStatus;
  rows: number;
  seatsPerRow: number;
  totalSeats: number;
  heldSeats: number;
  soldSeats: number;
  availableSeats: number;
  simulatedRevenueToman: number;
  createdAt: string;
  updatedAt: string;
}

/** components.schemas.ReservationRow */
export interface ReservationRow {
  orderId: string;
  eventId: string;
  eventTitle: string;
  studentName: string;
  studentEmail: string;
  seatLabels: string[];
  totalToman: number;
  status: OrderStatus;
  refundAmount?: number | null;
  createdAt: string;
  paidAt?: string | null;
}

// ---------------------------------------------------------------------------
// pagination + errors
// ---------------------------------------------------------------------------

/** components.schemas.PaginatedMeta */
export interface PaginatedMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** `{ items, meta }` envelope returned by every list endpoint. */
export interface Paginated<T> {
  items: T[];
  meta: PaginatedMeta;
}

export type EventsListResponse = Paginated<EventSummary>;
export type OrdersListResponse = Paginated<Order>;
export type TicketsListResponse = Paginated<Ticket>;
export type AdminEventsListResponse = Paginated<AdminEventRow>;
export type AdminReservationsResponse = Paginated<ReservationRow>;

/** components.schemas.Error (the frozen error envelope `{ error: { code, message, fields?, details? } }`). */
export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    fields?: ErrorField[];
    details?: ApiErrorDetails;
  };
}

// ---------------------------------------------------------------------------
// query parameters
// ---------------------------------------------------------------------------

export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

/** GET /api/events query. `from`/`to`: Jalali YYYY/MM/DD or ISO YYYY-MM-DD (Asia/Tehran day bounds). */
export interface EventsListParams extends PaginationParams {
  q?: string;
  from?: string;
  to?: string;
}

/** GET /api/admin/events query. */
export interface AdminEventsListParams extends PaginationParams {
  status?: EventStatus;
}

/** GET /api/admin/reservations query. */
export interface AdminReservationsParams extends PaginationParams {
  eventId?: string;
  status?: OrderStatus;
}

// ---------------------------------------------------------------------------
// operation map (all 23 operations, keyed by operationId)
// ---------------------------------------------------------------------------

export interface ApiOperations {
  getHealth: { method: 'GET'; path: '/api/health'; request: undefined; response: HealthResponse };

  register: { method: 'POST'; path: '/api/auth/register'; request: RegisterRequest; response: AuthResponse };
  login: { method: 'POST'; path: '/api/auth/login'; request: LoginRequest; response: AuthResponse };
  logout: { method: 'POST'; path: '/api/auth/logout'; request: undefined; response: LogoutResponse };
  getMe: { method: 'GET'; path: '/api/auth/me'; request: undefined; response: AuthResponse };

  listEvents: { method: 'GET'; path: '/api/events'; request: EventsListParams; response: EventsListResponse };
  getEvent: { method: 'GET'; path: '/api/events/{id}'; request: { id: string }; response: EventDetail };

  createHold: { method: 'POST'; path: '/api/holds'; request: HoldCreateRequest; response: Hold };
  getHold: { method: 'GET'; path: '/api/holds/{id}'; request: { id: string }; response: Hold };
  releaseHold: { method: 'DELETE'; path: '/api/holds/{id}'; request: { id: string }; response: Hold };
  checkoutHold: {
    method: 'POST';
    path: '/api/holds/{id}/checkout';
    request: { id: string };
    response: CheckoutResponse;
  };

  listOrders: { method: 'GET'; path: '/api/orders'; request: PaginationParams; response: OrdersListResponse };
  getOrder: { method: 'GET'; path: '/api/orders/{id}'; request: { id: string }; response: Order };

  createPaymentAttempt: {
    method: 'POST';
    path: '/api/orders/{id}/payment-attempts';
    request: { id: string; body: PaymentAttemptCreateRequest };
    response: PaymentAttempt;
  };
  confirmPayment: {
    method: 'POST';
    path: '/api/orders/{id}/payment-confirm';
    request: { id: string; body: PaymentConfirmRequest; idempotencyKey: string };
    response: PaymentConfirmResponse;
  };
  cancelPayment: {
    method: 'POST';
    path: '/api/orders/{id}/payment-cancel';
    request: { id: string };
    response: PaymentConfirmResponse;
  };

  listTickets: { method: 'GET'; path: '/api/tickets'; request: PaginationParams; response: TicketsListResponse };
  getTicket: { method: 'GET'; path: '/api/tickets/{id}'; request: { id: string }; response: Ticket };

  adminListEvents: {
    method: 'GET';
    path: '/api/admin/events';
    request: AdminEventsListParams;
    response: AdminEventsListResponse;
  };
  adminCreateEvent: {
    method: 'POST';
    path: '/api/admin/events';
    request: EventCreateRequest;
    response: AdminEventRow;
  };
  adminUpdateEvent: {
    method: 'PATCH';
    path: '/api/admin/events/{id}';
    request: { id: string; body: EventUpdateRequest };
    response: AdminEventRow;
  };
  adminCancelEvent: {
    method: 'POST';
    path: '/api/admin/events/{id}/cancel';
    request: { id: string };
    response: AdminEventRow;
  };
  adminListReservations: {
    method: 'GET';
    path: '/api/admin/reservations';
    request: AdminReservationsParams;
    response: AdminReservationsResponse;
  };
}

export type OperationId = keyof ApiOperations;
export type ApiRequest<K extends OperationId> = ApiOperations[K]['request'];
export type ApiResponse<K extends OperationId> = ApiOperations[K]['response'];
