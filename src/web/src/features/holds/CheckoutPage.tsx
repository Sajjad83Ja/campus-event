// Checkout page (/checkout/:holdId) — hold review, countdown, create-order and go to gateway
// (R19, R23, R50, R55, R56). The hold query is usually pre-seeded by the event page
// (queryKeys.holds.detail), so the summary paints immediately; the event query then supplies
// title/venue/date/per-seat price. The payable amount is NOT computed here — the server
// snapshots it at checkout and the gateway shows `order.totalToman`.
//
// The h1 «تأیید رزرو» is persistent above every state (loading, error, not found, expired,
// ready) so routes.test.tsx keeps a heading even when every API call 404s.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router';

import {
  NETWORK_ERROR_MESSAGE,
  isApiError,
  isNetworkError,
} from '../../api/client';
import type { ApiError } from '../../api/client';
import {
  checkoutHold,
  fetchEvent,
  getHold,
  queryKeys,
  useMe,
} from '../../api/queries';
import type {
  CheckoutResponse,
  EventDetail,
  Hold,
} from '../../api/types.gen';
import { Countdown } from '../../components/Countdown';
import { StateView } from '../../components/StateView';
import { Button, LinkButton, Skeleton } from '../../components/ui';
import {
  formatJalaliDateTime,
  formatNumber,
  formatSeatLabel,
  formatToman,
} from '../../lib/format';
import { ClockIcon, LockIcon } from '../events/icons';
import './checkout.css';

export const CHECKOUT_TITLE = 'تأیید رزرو';
export const CHECKOUT_LOADING_TEXT = 'در حال بارگذاری رزرو…';
export const CHECKOUT_NOT_FOUND_TITLE = 'رزرو پیدا نشد';
export const CHECKOUT_ERROR_TITLE = 'اطلاعات رزرو دریافت نشد';
export const CHECKOUT_EXPIRED_TITLE = 'مهلت رزرو به پایان رسید';
export const CHECKOUT_EXPIRED_MESSAGE =
  'زمان نگه‌داری تمام شد. صندلی‌ها آزاد شدند؛ می‌توانید دوباره انتخاب کنید.';
export const CHECKOUT_EVENT_FALLBACK_TITLE = 'اطلاعات رویداد در دسترس نیست';
export const CHECKOUT_PAY_LABEL = 'پرداخت';
export const CHECKOUT_PAY_BUSY_LABEL = 'در حال ایجاد سفارش…';
export const CHECKOUT_PAY_EXPIRED_LABEL = 'زمان نگه‌داری تمام شد';
export const CHECKOUT_BACK_TO_EVENT_LABEL = 'بازگشت به رویداد';
export const CHECKOUT_EVENTS_LINK_LABEL = 'مشاهده رویدادها';

function CardIcon() {
  return (
    <svg className="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M2.5 10h19" />
    </svg>
  );
}

interface FocusableAlertProps {
  title: string;
  className?: string;
  focusSignal?: number;
  children: ReactNode;
}

/** role="alert" block that can take focus when a state change is announced (WCAG 4.1.3). */
function FocusableAlert({ title, className, focusSignal = 0, children }: FocusableAlertProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSignal > 0) ref.current?.focus();
  }, [focusSignal]);
  return (
    <div
      ref={ref}
      className={`alert alert--error checkout-alert${className ? ` ${className}` : ''}`}
      role="alert"
      tabIndex={-1}
    >
      <svg className="icon alert__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
      <div className="alert__body">
        <strong className="alert__title">{title}</strong>
        <div className="alert__content">{children}</div>
      </div>
    </div>
  );
}

function isHoldNotFoundError(error: unknown): boolean {
  return isApiError(error) && (error.code === 'HOLD_NOT_FOUND' || error.status === 404);
}

function isEventNotFoundError(error: unknown): boolean {
  return isApiError(error) && (error.code === 'NOT_FOUND' || error.status === 404);
}

function CheckoutSkeleton() {
  return (
    <div
      className="state-view state-view--loading checkout-skeleton-host"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{CHECKOUT_LOADING_TEXT}</span>
      <div className="checkout-skeleton" aria-hidden="true">
        <Skeleton variant="block" className="checkout-skeleton__banner" />
        <div className="checkout-skeleton__grid">
          <div className="panel">
            <Skeleton variant="title" />
            <Skeleton variant="text" />
            <Skeleton variant="text-short" />
          </div>
          <div className="summary-card">
            <Skeleton variant="title" />
            <Skeleton variant="text" />
            <Skeleton variant="block" />
          </div>
        </div>
      </div>
    </div>
  );
}

type CheckoutFormError = { kind: 'network' | 'generic'; message: string };

export default function CheckoutPage() {
  const { holdId = '' } = useParams<{ holdId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const meQuery = useMe();

  const holdQuery = useQuery<Hold, ApiError>({
    queryKey: queryKeys.holds.detail(holdId),
    queryFn: ({ signal }) => getHold(holdId, signal),
    enabled: Boolean(holdId),
  });
  const hold = holdQuery.data;
  const eventId = hold?.eventId ?? '';

  const eventQuery = useQuery<EventDetail, ApiError>({
    queryKey: queryKeys.events.detail(eventId),
    queryFn: ({ signal }) => fetchEvent(eventId, signal),
    enabled: Boolean(eventId),
  });

  const [expiredByTimer, setExpiredByTimer] = useState(false);
  const [conflictExpired, setConflictExpired] = useState(false);
  const [notFoundError, setNotFoundError] = useState(false);
  const [formError, setFormError] = useState<CheckoutFormError | null>(null);
  const [alertSignal, setAlertSignal] = useState(0);

  const handleCheckoutError = (error: ApiError) => {
    if (error.code === 'HOLD_EXPIRED' || error.status === 409) {
      setConflictExpired(true);
      setFormError(null);
      setAlertSignal((n) => n + 1);
      void queryClient.invalidateQueries({ queryKey: queryKeys.holds.detail(holdId) });
      if (eventId) void queryClient.invalidateQueries({ queryKey: queryKeys.events.all() });
      return;
    }
    if (isHoldNotFoundError(error)) {
      setNotFoundError(true);
      setFormError(null);
      return;
    }
    if (error.status === 401 || error.status === 403) {
      // Handled globally by the query/mutation caches (router redirects to /login or /403).
      return;
    }
    setFormError({
      kind: isNetworkError(error) ? 'network' : 'generic',
      message: isNetworkError(error)
        ? NETWORK_ERROR_MESSAGE
        : error.message || 'ایجاد سفارش انجام نشد. دوباره تلاش کنید.',
    });
    setAlertSignal((n) => n + 1);
  };

  const checkoutMutation = useMutation<CheckoutResponse, ApiError, void>({
    mutationFn: () => checkoutHold(holdId),
    onSuccess: (response) => {
      queryClient.setQueryData(queryKeys.orders.detail(response.order.id), response.order);
      navigate(`/payment/${encodeURIComponent(response.order.id)}`);
    },
    onError: handleCheckoutError,
  });

  // Countdown expired locally (R55): refresh the event family (seat availability) and the hold,
  // then keep the expired alert + back link on screen (the pay button stays disabled).
  const handleExpire = () => {
    setExpiredByTimer(true);
    setAlertSignal((n) => n + 1);
    void queryClient.invalidateQueries({ queryKey: queryKeys.events.all() });
    void queryClient.invalidateQueries({ queryKey: queryKeys.holds.detail(holdId) });
  };

  const startCheckout = () => {
    if (checkoutMutation.isPending) return;
    setFormError(null);
    checkoutMutation.mutate();
  };

  const notFound = notFoundError || (holdQuery.isError && isHoldNotFoundError(holdQuery.error));
  const convertedOrderId =
    hold !== undefined && hold.status === 'converted' && hold.orderId ? hold.orderId : null;

  let body: ReactNode;
  if (!holdId || holdQuery.isPending) {
    body = <CheckoutSkeleton />;
  } else if (notFound) {
    body = (
      <StateView
        status="empty"
        title={CHECKOUT_NOT_FOUND_TITLE}
        description="این رزرو وجود ندارد یا مهلت آن گذشته است. از صفحه رویداد دوباره صندلی انتخاب کنید."
      >
        <LinkButton to="/" variant="primary">
          {CHECKOUT_EVENTS_LINK_LABEL}
        </LinkButton>
      </StateView>
    );
  } else if (holdQuery.isError) {
    body = (
      <StateView
        status="error"
        title={CHECKOUT_ERROR_TITLE}
        description={
          isNetworkError(holdQuery.error)
            ? NETWORK_ERROR_MESSAGE
            : 'جزئیات رزرو دریافت نشد. دوباره تلاش کنید.'
        }
        onRetry={() => void holdQuery.refetch()}
      />
    );
  } else if (!hold) {
    body = <CheckoutSkeleton />;
  } else if (convertedOrderId) {
    body = <Navigate to={`/payment/${encodeURIComponent(convertedOrderId)}/result`} replace />;
  } else {
    const event = eventQuery.data;
    const eventMissing = eventQuery.isError && isEventNotFoundError(eventQuery.error);
    const expired =
      expiredByTimer || conflictExpired || hold.status === 'expired' || hold.status === 'released';

    const seats = hold.seats ?? [];
    const seatCount = seats.length;
    const unitPriceText = event
      ? event.priceToman === 0
        ? 'رایگان'
        : formatToman(event.priceToman)
      : null;
    const eventTitle = event
      ? event.title
      : eventQuery.isPending
        ? 'در حال بارگذاری رویداد…'
        : CHECKOUT_EVENT_FALLBACK_TITLE;

    const canPay =
      !expired && !eventMissing && hold.status === 'active' && !checkoutMutation.isPending;
    const payLabel = checkoutMutation.isPending
      ? CHECKOUT_PAY_BUSY_LABEL
      : expired
        ? CHECKOUT_PAY_EXPIRED_LABEL
        : CHECKOUT_PAY_LABEL;

    body = (
      <>
        {expired ? (
          <FocusableAlert
            title={CHECKOUT_EXPIRED_TITLE}
            focusSignal={alertSignal}
            className="checkout-alert--expired"
          >
            <p>{CHECKOUT_EXPIRED_MESSAGE}</p>
            <div className="checkout-alert__actions">
              <LinkButton
                to={`/events/${encodeURIComponent(hold.eventId)}`}
                variant="primary"
                size="sm"
              >
                {CHECKOUT_BACK_TO_EVENT_LABEL}
              </LinkButton>
              <LinkButton to="/" variant="secondary" size="sm">
                {CHECKOUT_EVENTS_LINK_LABEL}
              </LinkButton>
            </div>
          </FocusableAlert>
        ) : (
          <div className="countdown-banner">
            <div className="countdown-banner__copy">
              <p className="countdown-banner__label">
                <ClockIcon className="icon" />
                <span>زمان باقی‌مانده برای پرداخت</span>
              </p>
              <p className="countdown-banner__sub">
                اگر پرداخت تا پایان این زمان کامل نشود، صندلی‌ها به‌طور خودکار آزاد می‌شوند.
              </p>
            </div>
            <Countdown expiresAt={hold.expiresAt} onExpire={handleExpire} label={null} />
          </div>
        )}

        {formError ? (
          <FocusableAlert
            title={formError.kind === 'network' ? 'خطای اتصال' : 'ایجاد سفارش انجام نشد'}
            focusSignal={alertSignal}
          >
            <p>{formError.message}</p>
            {formError.kind === 'network' ? (
              <div className="checkout-alert__actions">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={startCheckout}
                  disabled={checkoutMutation.isPending}
                >
                  تلاش دوباره
                </Button>
              </div>
            ) : null}
          </FocusableAlert>
        ) : null}

        <div className="checkout-layout">
          <div className="checkout-main">
            <section className="panel" aria-labelledby="held-title">
              <div className="panel__head">
                <h2 id="held-title">صندلی‌های نگه‌داشته‌شده</h2>
              </div>
              {seats.length === 0 ? (
                <p className="checkout-note">صندلی‌ای برای این رزرو ثبت نشده است.</p>
              ) : (
                <ul className="summary-seats" aria-label="فهرست صندلی‌های نگه‌داشته‌شده">
                  {seats.map((seat) => (
                    <li key={seat.id}>
                      <span>{formatSeatLabel(seat.rowLabel, seat.seatNumber)}</span>
                      <span>{unitPriceText ?? '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="checkout-seats-count">
                {formatNumber(seatCount)} صندلی رزرو شده
                {unitPriceText ? ` · هر صندلی ${unitPriceText}` : ''}
              </p>
              <p className="checkout-note">
                این صندلی‌ها تا پایان شمارش معکوس برای شما رزرو شده‌اند و در این مدت برای دیگران
                قابل انتخاب نیستند.
              </p>
            </section>

            <section className="panel" aria-labelledby="order-title">
              <div className="panel__head">
                <h2 id="order-title">مشخصات سفارش</h2>
              </div>
              <dl className="checkout-facts">
                <div>
                  <dt>رویداد</dt>
                  <dd>{eventTitle}</dd>
                </div>
                <div>
                  <dt>تاریخ و ساعت</dt>
                  <dd>{event ? formatJalaliDateTime(event.startAt) : '—'}</dd>
                </div>
                <div>
                  <dt>محل برگزاری</dt>
                  <dd>{event ? event.venue : '—'}</dd>
                </div>
                {meQuery.data ? (
                  <>
                    <div>
                      <dt>نام خریدار</dt>
                      <dd>{meQuery.data.name}</dd>
                    </div>
                    <div>
                      <dt>ایمیل</dt>
                      <dd>
                        <span dir="ltr" className="ltr-token">
                          {meQuery.data.email}
                        </span>
                      </dd>
                    </div>
                  </>
                ) : null}
              </dl>
              {eventMissing ? (
                <p className="checkout-note checkout-note--alert">
                  این رویداد دیگر در دسترس نیست؛ پرداخت برای این رزرو ممکن نیست.
                </p>
              ) : null}
              {eventQuery.isError && !eventMissing ? (
                <p className="checkout-note">
                  اطلاعات رویداد دریافت نشد.{' '}
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => void eventQuery.refetch()}
                  >
                    تلاش دوباره
                  </button>
                </p>
              ) : null}
            </section>

            <section className="panel" aria-labelledby="rules-title">
              <div className="panel__head">
                <h2 id="rules-title">پیش از پرداخت بدانید</h2>
              </div>
              <ol className="checkout-rules">
                <li>
                  <span className="checkout-rules__num" aria-hidden="true">
                    ۱
                  </span>
                  <span>
                    با زدن «پرداخت» به درگاه شبیه‌سازی‌شده می‌روید؛ تا تأیید درگاه، صندلی‌ها فروخته
                    نمی‌شوند.
                  </span>
                </li>
                <li>
                  <span className="checkout-rules__num" aria-hidden="true">
                    ۲
                  </span>
                  <span>
                    اگر پرداخت ناموفق باشد یا لغو شود، صندلی‌ها فوراً آزاد می‌شوند و می‌توانید دوباره
                    رزرو کنید.
                  </span>
                </li>
                <li>
                  <span className="checkout-rules__num" aria-hidden="true">
                    ۳
                  </span>
                  <span>پس از پرداخت موفق، کد بلیت در «بلیت‌های من» نمایش داده می‌شود.</span>
                </li>
              </ol>
            </section>
          </div>

          <aside className="summary-card" aria-labelledby="summary-title">
            <h2 id="summary-title">خلاصه پرداخت</h2>
            <div className="summary-event">
              <p className="summary-event__title">{eventTitle}</p>
              {event ? (
                <p className="summary-event__meta">
                  {formatJalaliDateTime(event.startAt)} · {event.venue}
                </p>
              ) : null}
            </div>
            <p className="summary-card__price-hint">
              تعداد صندلی‌ها: {formatNumber(seatCount)}
              {unitPriceText ? ` · هر صندلی ${unitPriceText}` : ''}
            </p>
            <p className="checkout-note">
              مبلغ قابل پرداخت هنگام ایجاد سفارش روی سرور محاسبه می‌شود و در درگاه پرداخت نمایش
              داده می‌شود.
            </p>

            <div className="summary-card__actions">
              <Button
                variant="primary"
                size="lg"
                block
                loading={checkoutMutation.isPending}
                disabled={!canPay}
                onClick={startCheckout}
              >
                <span className="summary-card__pay">
                  <CardIcon />
                  {payLabel}
                </span>
              </Button>
              {expired ? (
                <LinkButton
                  to={`/events/${encodeURIComponent(hold.eventId)}`}
                  variant="secondary"
                  block
                >
                  {CHECKOUT_BACK_TO_EVENT_LABEL}
                </LinkButton>
              ) : null}
            </div>

            <p className="summary-card__note">
              <LockIcon className="icon" />
              <span>
                پرداخت از طریق درگاه شبیه‌سازی‌شده انجام می‌شود؛ هیچ مبلغ واقعی کم نمی‌شود و اطلاعات
                کارت ذخیره نمی‌شود.
              </span>
            </p>
          </aside>
        </div>
      </>
    );
  }

  return (
    <div className="container" data-page="checkout">
      <ol className="steps" aria-label="مراحل خرید">
        <li data-done="true">
          <span className="steps__num" aria-hidden="true">
            ۱
          </span>
          انتخاب صندلی
        </li>
        <li aria-current="step">
          <span className="steps__num" aria-hidden="true">
            ۲
          </span>
          نگه‌داری و پرداخت
        </li>
        <li>
          <span className="steps__num" aria-hidden="true">
            ۳
          </span>
          درگاه بانکی
        </li>
        <li>
          <span className="steps__num" aria-hidden="true">
            ۴
          </span>
          صدور بلیت
        </li>
      </ol>

      <div className="page-head checkout-head">
        <div className="page-head__row">
          <div>
            <h1 className="page-title">{CHECKOUT_TITLE}</h1>
            <p className="page-lede">
              صندلی‌ها تا پایان شمارش معکوس برای شما نگه داشته شده‌اند. با پرداخت، بلیت شما صادر
              می‌شود.
            </p>
          </div>
          <Link to="/" className="back-link checkout-head__back">
            {CHECKOUT_EVENTS_LINK_LABEL}
          </Link>
        </div>
      </div>

      {body}
    </div>
  );
}
