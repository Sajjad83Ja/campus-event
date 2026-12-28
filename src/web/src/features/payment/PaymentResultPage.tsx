// Payment result page (/payment/:orderId/result) — lazy route page (R27, R28, R29, R30, R31,
// R40, R50, R56). Reads the order as the single source of truth (works on refresh and after the
// gateway redirect) and renders one of: paid / declined / gateway timeout / cancelled / expired /
// refunded / still pending. While `pending_payment` the query polls until the order resolves.
//
// The h1 «نتیجه پرداخت» is persistent above every state (loading, error, not found, result).
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';

import { NETWORK_ERROR_MESSAGE, isApiError, isNetworkError } from '../../api/client';
import type { ApiError } from '../../api/client';
import { getOrder, queryKeys } from '../../api/queries';
import type { Order, Ticket } from '../../api/types.gen';
import { StateView } from '../../components/StateView';
import { Badge, LinkButton, Skeleton } from '../../components/ui';
import { formatNumber, formatSeatLabel, formatToman } from '../../lib/format';
import './payment.css';

export const RESULT_TITLE = 'نتیجه پرداخت';
export const RESULT_LOADING_TEXT = 'در حال دریافت نتیجه پرداخت…';
export const RESULT_ERROR_TITLE = 'نتیجه پرداخت دریافت نشد';
export const RESULT_NOT_FOUND_TITLE = 'سفارش پیدا نشد';
/** Polling cadence while the order is still `pending_payment` (R26). */
export const RESULT_POLL_INTERVAL_MS = 2500;

export type ResultVariant =
  | 'success'
  | 'declined'
  | 'timeout'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'pending';

export function resultVariantFor(order: Pick<Order, 'status' | 'failureReason'>): ResultVariant {
  switch (order.status) {
    case 'paid':
      return 'success';
    case 'failed':
      return order.failureReason === 'gateway_timeout' ? 'timeout' : 'declined';
    case 'cancelled':
      return 'cancelled';
    case 'expired':
      return 'expired';
    case 'refunded':
      return 'refunded';
    default:
      return 'pending';
  }
}

export const RESULT_COPY: Record<
  ResultVariant,
  { title: string; text: string; badgeLabel: string; badgeTone: 'success' | 'danger' | 'neutral' | 'warning' | 'info' }
> = {
  success: {
    title: 'پرداخت موفق بود',
    text: 'بلیت شما صادر شد. کد بلیت را نگه دارید تا در ورودی رویداد ارائه کنید.',
    badgeLabel: 'پرداخت‌شده',
    badgeTone: 'success',
  },
  declined: {
    title: 'پرداخت ناموفق بود',
    text: 'بانک کارت را نپذیرفت. مبلغی کم نشده و صندلی‌ها آزاد شدند. برای رزرو دوباره به صفحه رویداد برگردید و کارت دیگری امتحان کنید.',
    badgeLabel: 'ناموفق — کارت رد شد',
    badgeTone: 'danger',
  },
  timeout: {
    title: 'پاسخ درگاه نرسید',
    text: 'درگاه در زمان مقرر پاسخ نداد. سفارش ناموفق ثبت شد و صندلی‌ها آزاد شدند. لطفاً دوباره تلاش کنید.',
    badgeLabel: 'ناموفق — پایان زمان درگاه',
    badgeTone: 'danger',
  },
  cancelled: {
    title: 'پرداخت لغو شد',
    text: 'پرداخت را خودتان لغو کردید. مبلغی کم نشده و صندلی‌ها آزاد شدند.',
    badgeLabel: 'لغوشده',
    badgeTone: 'neutral',
  },
  expired: {
    title: 'زمان رزرو تمام شد',
    text: 'زمان نگه‌داری صندلی‌ها پیش از تأیید پرداخت تمام شد؛ بنابراین بلیتی صادر نشد و مبلغی کم نشد. صندلی‌ها آزاد شدند.',
    badgeLabel: 'منقضی',
    badgeTone: 'warning',
  },
  refunded: {
    title: 'بازپرداخت انجام شد',
    text: 'رویداد توسط برگزارکننده لغو شد و مبلغ پرداختی به شما بازگردانده شد (شبیه‌سازی). بلیت‌های این سفارش دیگر معتبر نیستند و برای ورود به رویداد قابل استفاده نیستند.',
    badgeLabel: 'بازپرداخت‌شده',
    badgeTone: 'info',
  },
  pending: {
    title: 'در انتظار تأیید پرداخت',
    text: 'نتیجه پرداخت هنوز از درگاه نرسیده است. این صفحه به‌طور خودکار به‌روزرسانی می‌شود؛ لطفاً منتظر بمانید.',
    badgeLabel: 'در انتظار پرداخت',
    badgeTone: 'warning',
  },
};

function resultIconPaths(variant: ResultVariant): ReactNode {
  switch (variant) {
    case 'success':
      return <path d="M20 6 9 17l-5-5" />;
    case 'declined':
      return <path d="M18 6 6 18M6 6l12 12" />;
    case 'cancelled':
      return <path d="M5 12h14" />;
    case 'refunded':
      return (
        <>
          <path d="M3 12a9 9 0 1 0 3-6.7" />
          <path d="M3 3v6h6" />
        </>
      );
    case 'timeout':
    case 'expired':
    case 'pending':
      return (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </>
      );
  }
}

function ResultIcon({ variant }: { variant: ResultVariant }) {
  return (
    <span className={`result__icon result__icon--${variant}`} aria-hidden="true">
      <svg className="icon" viewBox="0 0 24 24" focusable="false">
        {resultIconPaths(variant)}
      </svg>
    </span>
  );
}

function TicketCodeList({ tickets, invalid }: { tickets: readonly Ticket[]; invalid?: boolean }) {
  if (tickets.length === 0) return null;
  return (
    <section className="result__tickets" aria-labelledby="result-tickets-title">
      <h3 id="result-tickets-title" className="result__tickets-title">
        {invalid ? 'بلیت‌های این سفارش (غیرفعال)' : 'بلیت‌های صادرشده'}
      </h3>
      <ul className="result__tickets-list">
        {tickets.map((ticket) => (
          <li key={ticket.id} className={invalid ? 'result__ticket result__ticket--invalid' : 'result__ticket'}>
            <span className="result__ticket-seat">
              {formatSeatLabel(ticket.rowLabel, ticket.seatNumber)}
            </span>
            <code className="result__code" dir="ltr">
              {ticket.code}
            </code>
            {invalid ? <span className="result__ticket-note">اعتبار ندارد</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ResultSkeleton() {
  return (
    <div className="result-skeleton" role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">{RESULT_LOADING_TEXT}</span>
      <div aria-hidden="true">
        <Skeleton variant="circle" />
        <Skeleton variant="title" />
        <Skeleton variant="text" />
        <Skeleton variant="block" />
      </div>
    </div>
  );
}

export default function PaymentResultPage() {
  const { orderId = '' } = useParams<{ orderId: string }>();
  const headingRef = useRef<HTMLHeadingElement>(null);

  const orderQuery = useQuery<Order, ApiError>({
    queryKey: queryKeys.orders.detail(orderId),
    queryFn: ({ signal }) => getOrder(orderId, signal),
    enabled: Boolean(orderId),
    // Always read the order fresh: it is the source of truth after the gateway redirect/refresh.
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: (query) =>
      query.state.data?.status === 'pending_payment' ? RESULT_POLL_INTERVAL_MS : false,
    refetchIntervalInBackground: true,
  });

  const order = orderQuery.data;
  const variant = order ? resultVariantFor(order) : null;

  // Move focus to the result heading when the resolved state changes (announces the outcome).
  useEffect(() => {
    if (variant) headingRef.current?.focus();
  }, [variant, orderId]);

  let body: ReactNode;
  if (!orderId || orderQuery.isPending) {
    body = <ResultSkeleton />;
  } else if (orderQuery.isError) {
    const notFound =
      isApiError(orderQuery.error) &&
      (orderQuery.error.status === 404 || orderQuery.error.code === 'NOT_FOUND');
    body = notFound ? (
      <StateView
        status="empty"
        title={RESULT_NOT_FOUND_TITLE}
        description="سفارشی با این نشانی پیدا نشد. ممکن است لغو شده باشد یا نشانی آن اشتباه باشد."
      >
        <LinkButton to="/" variant="primary">
          مشاهده رویدادها
        </LinkButton>
      </StateView>
    ) : (
      <StateView
        status="error"
        title={RESULT_ERROR_TITLE}
        description={
          isNetworkError(orderQuery.error)
            ? NETWORK_ERROR_MESSAGE
            : 'نتیجه پرداخت دریافت نشد. دوباره تلاش کنید.'
        }
        onRetry={() => void orderQuery.refetch()}
      />
    );
  } else if (!order || !variant) {
    body = <ResultSkeleton />;
  } else {
    const copy = RESULT_COPY[variant];
    const tickets = order.tickets ?? [];
    const eventPath = `/events/${encodeURIComponent(order.eventId)}`;
    const isPositive = variant === 'success' || variant === 'pending';
    const role = isPositive ? 'status' : 'alert';

    const detailRows: Array<{ label: string; value: ReactNode }> = [];
    if (variant === 'refunded') {
      detailRows.push({
        label: 'مبلغ بازپرداخت',
        value: formatToman(order.refundAmount ?? order.totalToman),
      });
    }
    detailRows.push({
      label: variant === 'pending' ? 'مبلغ قابل پرداخت' : 'مبلغ',
      value: formatToman(order.totalToman),
    });
    detailRows.push({
      label: 'تعداد صندلی‌ها',
      value: `${formatNumber(order.seatCount)} صندلی`,
    });
    detailRows.push({
      label: 'شماره سفارش',
      value: (
        <span className="ltr-token" dir="ltr">
          {order.id}
        </span>
      ),
    });

    let actions: ReactNode;
    switch (variant) {
      case 'success':
        actions = (
          <>
            <LinkButton to="/tickets" variant="primary">
              مشاهده بلیت‌های من
            </LinkButton>
            <LinkButton to="/" variant="secondary">
              همه رویدادها
            </LinkButton>
          </>
        );
        break;
      case 'pending':
        actions = (
          <>
            <LinkButton to={`/payment/${encodeURIComponent(order.id)}`} variant="primary">
              بازگشت به درگاه پرداخت
            </LinkButton>
            <LinkButton to="/" variant="secondary">
              همه رویدادها
            </LinkButton>
          </>
        );
        break;
      case 'expired':
        actions = (
          <>
            <LinkButton to={eventPath} variant="primary">
              انتخاب دوباره صندلی
            </LinkButton>
            <LinkButton to="/" variant="secondary">
              همه رویدادها
            </LinkButton>
          </>
        );
        break;
      case 'refunded':
        actions = (
          <>
            <LinkButton to="/" variant="primary">
              همه رویدادها
            </LinkButton>
            <LinkButton to="/tickets" variant="secondary">
              مشاهده بلیت‌های من
            </LinkButton>
          </>
        );
        break;
      case 'declined':
      case 'timeout':
      case 'cancelled':
        actions = (
          <>
            <LinkButton to={eventPath} variant="primary">
              بازگشت به رویداد
            </LinkButton>
            <LinkButton to="/" variant="secondary">
              همه رویدادها
            </LinkButton>
          </>
        );
        break;
    }

    body = (
      <div
        className={`result result--${variant}`}
        role={role}
        aria-live={isPositive ? 'polite' : undefined}
        aria-atomic="true"
      >
        <ResultIcon variant={variant} />
        <h2 ref={headingRef} className="result__title" tabIndex={-1}>
          {copy.title}
        </h2>
        <p className="result__text">{copy.text}</p>

        <div className="result__badge">
          <Badge tone={copy.badgeTone}>{copy.badgeLabel}</Badge>
        </div>

        <dl className="result__detail">
          <div>
            <dt>رویداد</dt>
            <dd>{order.eventTitle}</dd>
          </div>
          {detailRows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>

        {variant === 'success' ? <TicketCodeList tickets={tickets} /> : null}
        {variant === 'refunded' ? <TicketCodeList tickets={tickets} invalid /> : null}

        {variant === 'refunded' ? (
          <p className="result__refund-note">
            مبلغ بازپرداخت‌شده: {formatToman(order.refundAmount ?? order.totalToman)} — این بلیت‌ها
            دیگر برای ورود معتبر نیستند.
          </p>
        ) : null}

        {variant === 'pending' ? (
          <p className="result__pending-note" role="status" aria-live="polite">
            در حال بررسی نتیجه پرداخت… این صفحه هر چند لحظه یک‌بار به‌روزرسانی می‌شود.
          </p>
        ) : null}

        <div className="result__actions">{actions}</div>
      </div>
    );
  }

  return (
    <div className="container payment-result" data-page="payment-result">
      <div className="page-head">
        <h1 className="page-title">{RESULT_TITLE}</h1>
        <p className="page-lede">
          وضعیت نهایی سفارش و بلیت‌های صادرشده در این صفحه نمایش داده می‌شود.
        </p>
      </div>
      {body}
    </div>
  );
}
