// Simulated payment gateway (/payment/:orderId) — lazy route page (R24, R25, R26, R27, R31,
// R50, R55, R56). Reads the order (source of truth for the payable amount), validates the card
// form (Persian/Latin digits normalised to Latin), creates ONE payment attempt + ONE
// Idempotency-Key per attempt, and confirms with the server's `order.totalToman` — never a
// client-computed total. Ambiguous confirm failures (network / 5xx) keep the same attempt and
// key so «تلاش دوباره» replays the identical request; deterministic failures either route to
// the result page (HOLD_EXPIRED / ORDER_NOT_PAYABLE) or clear the attempt so the next submit
// mints a fresh attempt + key (PAYMENT_ATTEMPT_USED).
//
// Card data only lives in component state for the lifetime of the attempt: it is never written
// to storage, never logged, and cleared once the attempt resolves or the page leaves.
//
// The h1 «درگاه پرداخت» is persistent in every state (loading / error / form / polling).
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate, useParams } from 'react-router';

import { ERROR_MESSAGES } from '@shared/error-codes';
import { TEST_CARD_TABLE } from '@shared/constants';
import type { TestCardOutcome } from '@shared/constants';

import {
  NETWORK_ERROR_MESSAGE,
  isApiError,
  isNetworkError,
  isValidationError,
} from '../../api/client';
import type { ApiError } from '../../api/client';
import {
  cancelPayment,
  confirmPayment,
  createPaymentAttempt,
  getOrder,
  queryKeys,
} from '../../api/queries';
import type {
  Order,
  OrderStatus,
  PaymentAttempt,
  PaymentConfirmResponse,
} from '../../api/types.gen';
import { Countdown } from '../../components/Countdown';
import { ERROR_SUMMARY_ID, ErrorSummary } from '../../components/ErrorSummary';
import { StateView } from '../../components/StateView';
import { Button, Field, Input, LinkButton, Skeleton } from '../../components/ui';
import { focusById, focusFirstInvalidField } from '../../lib/a11y';
import { formatNumber, formatToman } from '../../lib/format';
import { LockIcon } from '../events/icons';
import {
  CARD_FIELD_IDS,
  CARD_FIELD_ORDER,
  formatCardNumber,
  formatCvv,
  formatExpiry,
  hasCardErrors,
  mapServerFieldErrors,
  toAttemptPayload,
  validateCardForm,
} from './cardFormat';
import type { CardField, CardFieldErrors, CardFormValues } from './cardFormat';
import './payment.css';

export const PAYMENT_TITLE = 'درگاه پرداخت';
export const PAYMENT_TOP = 'درگاه پرداخت شبیه‌سازی‌شده';
export const PAYMENT_MERCHANT = 'پذیرنده: رویداد کالج · پرداخت آزمایشی، بدون برداشت واقعی';
export const PAYMENT_LOADING_TEXT = 'در حال بارگذاری سفارش…';
export const PAYMENT_ERROR_TITLE = 'اطلاعات سفارش دریافت نشد';
export const PAYMENT_NOT_FOUND_TITLE = 'سفارش پیدا نشد';
export const PAYMENT_SUBMIT_PREFIX = 'پرداخت';
export const PAYMENT_SUBMIT_BUSY_LABEL = 'در حال پردازش پرداخت…';
export const PAYMENT_CANCEL_LABEL = 'انصراف و بازگشت';
export const PAYMENT_POLLING_MESSAGE = 'در حال بررسی نتیجه پرداخت…';
export const PAYMENT_RETRY_LABEL = 'تلاش دوباره';

/** Polling cadence after a timeout-card confirm returns `pending_payment` (R26). */
export const PAYMENT_POLL_INTERVAL_MS = 2000;
/** Extra time past the attempt deadline before giving up and showing the result page. */
export const PAYMENT_POLL_GRACE_MS = 3000;

/** Test-card fill helper uses a future expiry so the server-side expiry rule passes. */
export const TEST_CARD_FILL_EXPIRY = '12/34';
export const TEST_CARD_FILL_CVV = '123';
export const TEST_CARD_FILL_NAME = 'SARA MOHAMMADI';

const EMPTY_CARD: CardFormValues = {
  cardNumber: '',
  expiry: '',
  cvv2: '',
  cardholderName: '',
};

const OUTCOME_LABELS: Record<TestCardOutcome, string> = {
  success: 'پرداخت موفق',
  declined: 'کارت رد می‌شود',
  timeout: 'پایان زمان درگاه',
};

interface AttemptState {
  attempt: PaymentAttempt;
  idempotencyKey: string;
  /** Snapshot of the server's order total at attempt creation; the confirm body never changes. */
  amountToman: number;
}

type GatewayAlert =
  | { kind: 'attempt-network'; message: string }
  | { kind: 'confirm-network'; message: string }
  | { kind: 'generic'; title: string; message: string; withEventsLink?: boolean };

function GatewayAlertBox({
  alert,
  focusSignal,
  onRetry,
  disabled,
}: {
  alert: GatewayAlert;
  focusSignal: number;
  onRetry: () => void;
  disabled: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSignal > 0) ref.current?.focus();
  }, [focusSignal]);

  const title =
    alert.kind === 'attempt-network'
      ? 'اتصال به سرور برقرار نیست'
      : alert.kind === 'confirm-network'
        ? 'پاسخ درگاه دریافت نشد'
        : alert.title;

  return (
    <div ref={ref} className="alert alert--error gateway-alert" role="alert" tabIndex={-1}>
      <svg className="icon alert__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
      <div className="alert__body">
        <strong className="alert__title">{title}</strong>
        <div className="alert__content">
          <p>{alert.message}</p>
          {alert.kind === 'attempt-network' || alert.kind === 'confirm-network' ? (
            <div className="gateway-alert__actions">
              <Button variant="secondary" size="sm" onClick={onRetry} disabled={disabled}>
                {PAYMENT_RETRY_LABEL}
              </Button>
            </div>
          ) : null}
          {alert.kind === 'generic' && alert.withEventsLink ? (
            <div className="gateway-alert__actions">
              <LinkButton to="/" variant="secondary" size="sm">
                مشاهده رویدادها
              </LinkButton>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PaymentContentSkeleton() {
  return (
    <div className="gateway-skeleton" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{PAYMENT_LOADING_TEXT}</span>
      <div aria-hidden="true" className="checkout-placeholder">
        <Skeleton variant="title" />
        <Skeleton variant="text" />
        <Skeleton variant="block" />
        <Skeleton variant="text-short" />
      </div>
    </div>
  );
}

function isOrderNotFound(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.code === 'NOT_FOUND');
}

export default function PaymentPage() {
  const { orderId = '' } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const orderQuery = useQuery<Order, ApiError>({
    queryKey: queryKeys.orders.detail(orderId),
    queryFn: ({ signal }) => getOrder(orderId, signal),
    enabled: Boolean(orderId),
  });
  const order = orderQuery.data;

  const [card, setCard] = useState<CardFormValues>(EMPTY_CARD);
  const [fieldErrors, setFieldErrors] = useState<CardFieldErrors>({});
  const [summarySignal, setSummarySignal] = useState(0);
  const [alert, setAlert] = useState<GatewayAlert | null>(null);
  const [alertSignal, setAlertSignal] = useState(0);
  const [attemptState, setAttemptState] = useState<AttemptState | null>(null);
  const [attemptExpired, setAttemptExpired] = useState(false);
  const [pollingAttempt, setPollingAttempt] = useState<PaymentAttempt | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  // Move focus to the error summary after a failed validation / 422 field errors.
  useEffect(() => {
    if (summarySignal === 0) return;
    if (!focusById(ERROR_SUMMARY_ID)) focusFirstInvalidField();
  }, [summarySignal]);

  function beginBusy(): boolean {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    return true;
  }

  function endBusy() {
    busyRef.current = false;
    setBusy(false);
  }

  function raiseAlert(next: GatewayAlert) {
    setAlert(next);
    setAlertSignal((n) => n + 1);
  }

  function clearCardFields() {
    setCard(EMPTY_CARD);
    setFieldErrors({});
  }

  /**
   * Leaves the gateway for the result page (which re-reads the order as source of truth).
   *
   * - `patch` (a confirm/cancel response) is written to the order cache before navigating, so the
   *   result page renders the resolved state immediately instead of the stale `pending_payment`.
   * - `status` (a server-side final state known from an error code, e.g. HOLD_EXPIRED ->
   *   `expired`) is written the same way: the intent to navigate and the state change happen in
   *   one step, so the pending variant never flashes.
   * - No terminal state known (ORDER_NOT_PAYABLE, cancel 409): drop the cached order so the result
   *   page shows its loading skeleton until the fresh order arrives rather than a stale variant.
   */
  function goToResult(patch?: PaymentConfirmResponse | { status: OrderStatus }) {
    clearCardFields();
    setAttemptState(null);
    setPollingAttempt(null);
    if (patch) {
      queryClient.setQueryData<Order>(queryKeys.orders.detail(orderId), (previous) =>
        previous
          ? {
              ...previous,
              status: patch.status,
              ...('failureReason' in patch
                ? { failureReason: patch.failureReason ?? previous.failureReason ?? null }
                : {}),
              ...('tickets' in patch && patch.tickets ? { tickets: patch.tickets } : {}),
            }
          : previous,
      );
    } else {
      queryClient.removeQueries({ queryKey: queryKeys.orders.detail(orderId), exact: true });
    }
    void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.tickets.all() });
    navigate(`/payment/${encodeURIComponent(orderId)}/result`, { replace: true });
  }

  // -------------------------------------------------------------------------
  // mutations (useMutation so MutationCache routes 401 -> login and 403 -> /403)
  // -------------------------------------------------------------------------

  const createAttemptMutation = useMutation<PaymentAttempt, ApiError, CardFormValues>({
    mutationFn: (values) => createPaymentAttempt(orderId, toAttemptPayload(values)),
  });

  const confirmMutation = useMutation<PaymentConfirmResponse, ApiError, AttemptState>({
    mutationFn: (current) =>
      confirmPayment(
        orderId,
        { attemptId: current.attempt.id, amountToman: current.amountToman },
        current.idempotencyKey,
      ),
  });

  const cancelMutation = useMutation<PaymentConfirmResponse, ApiError, void>({
    mutationFn: () => cancelPayment(orderId),
  });

  // -------------------------------------------------------------------------
  // error mapping
  // -------------------------------------------------------------------------

  function handleAttemptError(error: ApiError) {
    if (error.status === 401 || error.status === 403) return; // global routing
    if (isValidationError(error) && error.fields.length > 0) {
      const { fieldErrors: mapped, extras } = mapServerFieldErrors(error.fields);
      if (hasCardErrors(mapped)) {
        setFieldErrors(mapped);
        setAlert(
          extras.length > 0 ? { kind: 'generic', title: 'اطلاعات کارت معتبر نیست', message: extras.join(' ') } : null,
        );
        setSummarySignal((n) => n + 1);
        return;
      }
      raiseAlert({
        title: 'اطلاعات ارسالی نامعتبر است',
        kind: 'generic',
        message: extras.join(' ') || error.message || ERROR_MESSAGES.VALIDATION_FAILED,
      });
      return;
    }
    if (error.code === 'HOLD_EXPIRED' || error.code === 'ORDER_NOT_PAYABLE') {
      // The order reached a final/expired state: the result page shows the truth.
      goToResult();
      return;
    }
    if (isNetworkError(error) || error.status >= 500) {
      raiseAlert({
        kind: 'attempt-network',
        message: isNetworkError(error)
          ? NETWORK_ERROR_MESSAGE
          : 'خطای سرور در ثبت اطلاعات کارت. دوباره تلاش کنید.',
      });
      return;
    }
    if (isOrderNotFound(error)) {
      raiseAlert({
        kind: 'generic',
        title: PAYMENT_NOT_FOUND_TITLE,
        message: 'این سفارش پیدا نشد. به فهرست رویدادها برگردید.',
        withEventsLink: true,
      });
      return;
    }
    raiseAlert({
      kind: 'generic',
      title: 'ثبت اطلاعات کارت انجام نشد',
      message: error.message || 'ثبت اطلاعات کارت انجام نشد. دوباره تلاش کنید.',
    });
  }

  function handleConfirmError(error: ApiError) {
    if (error.status === 401 || error.status === 403) return; // global routing
    if (isNetworkError(error) || error.status >= 500) {
      // Ambiguous outcome: keep the SAME attempt + Idempotency-Key for «تلاش دوباره» (R25).
      raiseAlert({
        kind: 'confirm-network',
        message: isNetworkError(error)
          ? `${NETWORK_ERROR_MESSAGE} نتیجه پرداخت هنوز مشخص نیست؛ با «تلاش دوباره» همان درخواست قبلی دوباره بررسی می‌شود.`
          : 'پاسخ نهایی سرور دریافت نشد. با «تلاش دوباره» همان درخواست قبلی دوباره بررسی می‌شود.',
      });
      return;
    }
    switch (error.code) {
      case 'HOLD_EXPIRED':
        // The server has already moved the order to `expired`; write that state before navigating
        // so the result page never flashes its pending variant.
        goToResult({ status: 'expired' });
        return;
      case 'ORDER_NOT_PAYABLE':
        goToResult();
        return;
      case 'PAYMENT_ATTEMPT_USED':
        // Deterministic: this attempt cannot be confirmed again. Clear it so the next submit
        // creates a fresh attempt with a fresh key.
        setAttemptState(null);
        raiseAlert({
          kind: 'generic',
          title: 'تلاش پرداخت منقضی شد',
          message: `${ERROR_MESSAGES.PAYMENT_ATTEMPT_USED} دوباره «${PAYMENT_SUBMIT_PREFIX}» را بزنید تا تلاش تازه‌ای ساخته شود.`,
        });
        return;
      case 'IDEMPOTENCY_KEY_REUSED':
        setAttemptState(null);
        raiseAlert({
          kind: 'generic',
          title: 'درخواست تکراری نامعتبر بود',
          message: `${ERROR_MESSAGES.IDEMPOTENCY_KEY_REUSED} دوباره «${PAYMENT_SUBMIT_PREFIX}» را بزنید.`,
        });
        return;
      case 'AMOUNT_MISMATCH':
        // The attempt was built from the old order total: clear it so the next submit creates a
        // fresh attempt with the refreshed amount, and re-read the order.
        setAttemptState(null);
        void orderQuery.refetch();
        raiseAlert({
          kind: 'generic',
          title: 'مبلغ سفارش تغییر کرده است',
          message: `${ERROR_MESSAGES.AMOUNT_MISMATCH} صفحه به‌روزرسانی شد؛ دوباره تلاش کنید.`,
        });
        return;
      default:
        break;
    }
    if (isValidationError(error) && error.fields.length > 0) {
      const { fieldErrors: mapped, extras } = mapServerFieldErrors(error.fields);
      if (hasCardErrors(mapped)) {
        setFieldErrors(mapped);
        setAlert(
          extras.length > 0 ? { kind: 'generic', title: 'اطلاعات کارت معتبر نیست', message: extras.join(' ') } : null,
        );
        setSummarySignal((n) => n + 1);
        return;
      }
    }
    if (isOrderNotFound(error)) {
      raiseAlert({
        kind: 'generic',
        title: PAYMENT_NOT_FOUND_TITLE,
        message: 'این سفارش پیدا نشد. به فهرست رویدادها برگردید.',
        withEventsLink: true,
      });
      return;
    }
    raiseAlert({
      kind: 'generic',
      title: 'تأیید پرداخت انجام نشد',
      message: error.message || 'تأیید پرداخت انجام نشد. دوباره تلاش کنید.',
    });
  }

  // -------------------------------------------------------------------------
  // attempt + confirm flow
  // -------------------------------------------------------------------------

  function handleConfirmResponse(response: PaymentConfirmResponse, current: AttemptState) {
    if (response.status === 'pending_payment') {
      // Timeout-card confirmed before the attempt deadline: the server resolves the outcome at
      // `deadlineAt`. Clear card data and poll the order until it leaves pending_payment.
      clearCardFields();
      setAttemptState(null);
      setPollingAttempt(current.attempt);
      return;
    }
    goToResult(response);
  }

  async function runConfirm(current: AttemptState) {
    try {
      const response = await confirmMutation.mutateAsync(current);
      handleConfirmResponse(response, current);
    } catch (error) {
      if (isApiError(error)) {
        handleConfirmError(error);
      } else {
        raiseAlert({
          kind: 'generic',
          title: 'تأیید پرداخت انجام نشد',
          message: 'تأیید پرداخت انجام نشد. دوباره تلاش کنید.',
        });
      }
    }
  }

  async function retryConfirm() {
    if (!attemptState || !beginBusy()) return;
    setAlert(null);
    try {
      await runConfirm(attemptState);
    } finally {
      endBusy();
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await startFlow();
  }

  async function startFlow() {
    if (!order || !beginBusy()) return;
    setAlert(null);
    const errors = validateCardForm(card);
    if (hasCardErrors(errors)) {
      setFieldErrors(errors);
      setSummarySignal((n) => n + 1);
      endBusy();
      return;
    }
    setFieldErrors({});
    try {
      let current = attemptState;
      if (!current) {
        let attempt: PaymentAttempt;
        try {
          attempt = await createAttemptMutation.mutateAsync(card);
        } catch (error) {
          if (isApiError(error)) handleAttemptError(error);
          else
            raiseAlert({
              kind: 'generic',
              title: 'ثبت اطلاعات کارت انجام نشد',
              message: 'ثبت اطلاعات کارت انجام نشد. دوباره تلاش کنید.',
            });
          return;
        }
        // One Idempotency-Key per attempt (R25); the confirm amount is the server order total.
        current = {
          attempt,
          idempotencyKey: crypto.randomUUID(),
          amountToman: order.totalToman,
        };
        setAttemptExpired(false);
        setAttemptState(current);
      }
      await runConfirm(current);
    } finally {
      endBusy();
    }
  }

  async function handleCancel() {
    if (!beginBusy()) return;
    setAlert(null);
    try {
      const response = await cancelMutation.mutateAsync();
      goToResult(response);
    } catch (error) {
      if (isApiError(error)) {
        if (error.status === 401 || error.status === 403) return; // global routing
        if (error.status === 409) {
          // Order already final (paid/failed/expired): the result page shows its real state.
          goToResult();
          return;
        }
        if (isNetworkError(error) || error.status >= 500) {
          raiseAlert({
            kind: 'generic',
            title: 'لغو پرداخت انجام نشد',
            message: isNetworkError(error)
              ? NETWORK_ERROR_MESSAGE
              : 'لغو پرداخت انجام نشد. دوباره تلاش کنید.',
          });
          return;
        }
        raiseAlert({
          kind: 'generic',
          title: 'لغو پرداخت انجام نشد',
          message: error.message || 'لغو پرداخت انجام نشد. دوباره تلاش کنید.',
        });
      } else {
        raiseAlert({
          kind: 'generic',
          title: 'لغو پرداخت انجام نشد',
          message: 'لغو پرداخت انجام نشد. دوباره تلاش کنید.',
        });
      }
    } finally {
      endBusy();
    }
  }

  // -------------------------------------------------------------------------
  // polling after a `pending_payment` confirm (timeout card before deadline)
  // -------------------------------------------------------------------------

  useEffect(() => {
    if (!pollingAttempt) return;
    let cancelled = false;
    let timerId = 0;
    const deadlineMs = Date.parse(pollingAttempt.deadlineAt);
    const hardStopMs = Number.isFinite(deadlineMs)
      ? deadlineMs + PAYMENT_POLL_GRACE_MS
      : Date.now() + 10 * 60_000;

    const finishToResult = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.tickets.all() });
      navigate(`/payment/${encodeURIComponent(orderId)}/result`, { replace: true });
    };

    const tick = async () => {
      if (cancelled) return;
      try {
        const latest = await getOrder(orderId);
        if (cancelled) return;
        queryClient.setQueryData(queryKeys.orders.detail(orderId), latest);
        if (latest.status !== 'pending_payment') {
          finishToResult();
          return;
        }
      } catch (error) {
        if (cancelled) return;
        if (isApiError(error) && (error.status === 401 || error.status === 403)) {
          finishToResult();
          return;
        }
        // Transient failure: keep polling until the grace window ends.
      }
      if (cancelled) return;
      if (Date.now() >= hardStopMs) {
        finishToResult();
        return;
      }
      timerId = window.setTimeout(() => void tick(), PAYMENT_POLL_INTERVAL_MS);
    };

    timerId = window.setTimeout(() => void tick(), PAYMENT_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [pollingAttempt, orderId, navigate, queryClient]);

  // -------------------------------------------------------------------------
  // card field handlers (never persist card data)
  // -------------------------------------------------------------------------

  function validateFieldOnBlur(field: CardField) {
    const errors = validateCardForm(card);
    setFieldErrors((previous) => {
      const next = { ...previous };
      const message = errors[field];
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  }

  function updateField(field: CardField, raw: string) {
    const value =
      field === 'cardNumber'
        ? formatCardNumber(raw)
        : field === 'expiry'
          ? formatExpiry(raw)
          : field === 'cvv2'
            ? formatCvv(raw)
            : raw;
    const nextCard = { ...card, [field]: value };
    setCard(nextCard);
    // Editing card data starts a NEW attempt: the old ambiguous attempt/key must not be replayed
    // with different card details.
    if (attemptState) setAttemptState(null);
    if (alert?.kind === 'confirm-network') setAlert(null);
    const existing = fieldErrors[field];
    if (existing) {
      const errors = validateCardForm(nextCard);
      setFieldErrors((previous) => {
        const next = { ...previous };
        const message = errors[field];
        if (message) next[field] = message;
        else delete next[field];
        return next;
      });
    }
  }

  function fillTestCard(cardNumber: string) {
    if (busy) return;
    setCard({
      cardNumber: formatCardNumber(cardNumber),
      expiry: TEST_CARD_FILL_EXPIRY,
      cvv2: TEST_CARD_FILL_CVV,
      cardholderName: TEST_CARD_FILL_NAME,
    });
    setFieldErrors({});
    setAttemptState(null);
    setAlert(null);
    focusById(CARD_FIELD_IDS.cardNumber);
  }

  // -------------------------------------------------------------------------
  // render
  // -------------------------------------------------------------------------

  const amountText = order ? formatToman(order.totalToman) : null;
  const orderLine = order
    ? `${formatNumber(order.seatCount)} صندلی · ${order.eventTitle}`
    : null;

  let content: ReactNode;
  if (!orderId || orderQuery.isPending) {
    content = <PaymentContentSkeleton />;
  } else if (orderQuery.isError) {
    content = isOrderNotFound(orderQuery.error) ? (
      <StateView
        status="empty"
        title={PAYMENT_NOT_FOUND_TITLE}
        description="سفارشی با این نشانی پیدا نشد. ممکن است لغو شده باشد یا نشانی آن اشتباه باشد."
      >
        <LinkButton to="/" variant="primary">
          مشاهده رویدادها
        </LinkButton>
      </StateView>
    ) : (
      <StateView
        status="error"
        title={PAYMENT_ERROR_TITLE}
        description={
          isNetworkError(orderQuery.error)
            ? NETWORK_ERROR_MESSAGE
            : 'جزئیات سفارش دریافت نشد. دوباره تلاش کنید.'
        }
        onRetry={() => void orderQuery.refetch()}
      />
    );
  } else if (!order) {
    content = <PaymentContentSkeleton />;
  } else if (pollingAttempt) {
    content = (
      <div className="gateway-polling" role="status" aria-live="polite">
        <span className="gateway-polling__spinner" aria-hidden="true" />
        <div>
          <p className="gateway-polling__title">{PAYMENT_POLLING_MESSAGE}</p>
          <p className="gateway-polling__text">
            پرداخت شما در حال بررسی است. این صفحه به‌طور خودکار نتیجه را از درگاه پیگیری می‌کند؛
            لطفاً صفحه را نبندید.
          </p>
        </div>
      </div>
    );
  } else if (order.status !== 'pending_payment') {
    // Paid / failed / cancelled / expired / refunded: the result page shows the final state.
    return <Navigate to={`/payment/${encodeURIComponent(orderId)}/result`} replace />;
  } else {
    const summaryErrors = CARD_FIELD_ORDER.flatMap((field) => {
      const message = fieldErrors[field];
      return message ? [{ field, fieldId: CARD_FIELD_IDS[field], message }] : [];
    });
    const disabled = busy;

    content = (
      <>
        {alert ? (
          <GatewayAlertBox
            alert={alert}
            focusSignal={alertSignal}
            onRetry={() => {
              if (alert.kind === 'confirm-network') void retryConfirm();
              else void startFlow();
            }}
            disabled={disabled}
          />
        ) : null}

        {attemptState ? (
          <div className="gateway-countdown">
            <span className="gateway-countdown__label">زمان باقی‌مانده این تلاش پرداخت</span>
            <Countdown
              expiresAt={attemptState.attempt.deadlineAt}
              label={null}
              onExpire={() => setAttemptExpired(true)}
            />
            {attemptExpired ? (
              <p className="gateway-countdown__note">
                زمان این تلاش پرداخت به پایان رسید؛ با «{PAYMENT_SUBMIT_PREFIX}» نتیجه نهایی مشخص
                می‌شود.
              </p>
            ) : null}
          </div>
        ) : null}

        <ErrorSummary errors={summaryErrors} />

        <form className="card-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
          <Field
            label="شماره کارت"
            id={CARD_FIELD_IDS.cardNumber}
            error={fieldErrors.cardNumber}
            hint="۱۶ رقم روی کارت؛ ارقام فارسی و لاتین پذیرفته می‌شود."
            required
          >
            <Input
              code
              name="cardNumber"
              type="text"
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder="0000 0000 0000 0000"
              maxLength={19}
              value={card.cardNumber}
              onChange={(event) => updateField('cardNumber', event.target.value)}
              onBlur={() => validateFieldOnBlur('cardNumber')}
              disabled={disabled}
            />
          </Field>

          <div className="card-form__row">
            <Field
              label="تاریخ انقضا (ماه/سال)"
              id={CARD_FIELD_IDS.expiry}
              error={fieldErrors.expiry}
              hint="به شکل ماه/سال؛ مثلاً 12/34."
              required
            >
              <Input
                code
                name="expiry"
                type="text"
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder="MM/YY"
                maxLength={5}
                value={card.expiry}
                onChange={(event) => updateField('expiry', event.target.value)}
                onBlur={() => validateFieldOnBlur('expiry')}
                disabled={disabled}
              />
            </Field>

            <Field
              label="CVV2"
              id={CARD_FIELD_IDS.cvv2}
              error={fieldErrors.cvv2}
              hint="۲ تا ۴ رقم پشت کارت."
              required
            >
              <Input
                name="cvv2"
                type="password"
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder="123"
                maxLength={4}
                value={card.cvv2}
                onChange={(event) => updateField('cvv2', event.target.value)}
                onBlur={() => validateFieldOnBlur('cvv2')}
                disabled={disabled}
              />
            </Field>
          </div>

          <Field
            label="نام دارنده کارت"
            id={CARD_FIELD_IDS.cardholderName}
            error={fieldErrors.cardholderName}
            required
          >
            <Input
              name="cardholderName"
              type="text"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              placeholder="SARA MOHAMMADI"
              value={card.cardholderName}
              onChange={(event) => updateField('cardholderName', event.target.value)}
              onBlur={() => validateFieldOnBlur('cardholderName')}
              disabled={disabled}
            />
          </Field>

          <div className="card-form__actions">
            <Button type="submit" variant="primary" size="lg" loading={busy} disabled={busy}>
              {busy
                ? PAYMENT_SUBMIT_BUSY_LABEL
                : `${PAYMENT_SUBMIT_PREFIX} ${amountText ?? ''}`.trim()}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={() => void handleCancel()}
              disabled={disabled}
            >
              {PAYMENT_CANCEL_LABEL}
            </Button>
          </div>
          <p className="gateway-cancel-note">
            با لغو پرداخت، سفارش لغو و صندلی‌ها فوراً برای دیگران آزاد می‌شوند.
          </p>
        </form>

        <p className="gateway-sim-note">
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8h.01M11 12h1v4h1" />
          </svg>
          <span>
            این درگاه آزمایشی است. شماره کارت، تاریخ انقضا و CVV ذخیره یا در گزارش‌ها ثبت نمی‌شوند؛
            فقط ۴ رقم آخر و نتیجه پرداخت نگه داشته می‌شود.
          </span>
        </p>

        <details className="testcards">
          <summary>کارت‌های آزمایشی برای امتحان کردن نتیجه‌ها</summary>
          <ul>
            {TEST_CARD_TABLE.map((cardRow) => (
              <li key={cardRow.cardNumber}>
                <span>{OUTCOME_LABELS[cardRow.outcome]}</span>
                <code dir="ltr">{cardRow.display}</code>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => fillTestCard(cardRow.cardNumber)}
                  disabled={disabled}
                >
                  پر کردن
                </Button>
              </li>
            ))}
          </ul>
          <p className="testcards__foot">
            تاریخ انقضا: هر تاریخ آینده مثل <code dir="ltr">{TEST_CARD_FILL_EXPIRY}</code> · CVV:{' '}
            <code dir="ltr">{TEST_CARD_FILL_CVV}</code> · هر شماره کارت دیگر «ناموفق» می‌شود.
          </p>
        </details>
      </>
    );
  }

  return (
    <div className="gateway-surface" data-page="payment">
      <div className="gateway-topbar">
        <div className="container gateway-topbar__inner">
          <span className="gateway-topbar__title">
            <LockIcon className="icon icon--sm" />
            {PAYMENT_TOP}
          </span>
          <span className="gateway-topbar__merchant">{PAYMENT_MERCHANT}</span>
        </div>
      </div>

      <div className="container gateway-wrap">
        <div className="gateway-card">
          <div className="gateway-head">
            <div className="gateway-head__copy">
              <h1 className="gateway-head__title">{PAYMENT_TITLE}</h1>
              <p className="gateway-head__label">مبلغ قابل پرداخت</p>
              <p className="gateway-head__order">
                {orderLine ?? 'در حال دریافت اطلاعات سفارش…'}
              </p>
            </div>
            <p
              className="gateway-head__amount"
              aria-label={`مبلغ قابل پرداخت: ${amountText ?? '—'}`}
            >
              {amountText ?? '—'}
            </p>
          </div>
          <div className="gateway-content">{content}</div>
        </div>

        <p className="gateway-footnote">
          با بستن این صفحه یا پایان زمان نگه‌داری، پرداخت لغو می‌شود و صندلی‌ها آزاد می‌شوند.
        </p>
      </div>
    </div>
  );
}
