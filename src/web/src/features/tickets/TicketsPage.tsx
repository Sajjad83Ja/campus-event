// My tickets (/tickets) — issued ticket stubs for the signed-in student (R31, R32, R40, R50,
// R51, R56). URL-driven pagination (?page=), empty/error/loading states, refunded tickets shown
// as clearly invalid stubs with the refunded amount. Ticket codes are LTR-isolated.
//
// The h1 «بلیت‌های من» is persistent above every state (loading, error, empty, list).
import { useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { isNetworkError } from '../../api/client';
import { listTickets, queryKeys } from '../../api/queries';
import type { Ticket } from '../../api/types.gen';
import { StateView } from '../../components/StateView';
import { Badge, Button, LinkButton, Skeleton } from '../../components/ui';
import {
  formatJalaliDateTime,
  formatNumber,
  formatSeatLabel,
  formatSeatLabelFromCode,
  formatToman,
  toPersianDigits,
} from '../../lib/format';
import {
  CalendarIcon,
  ChevronEndIcon,
  ChevronStartIcon,
  PinIcon,
} from '../events/icons';
import './tickets.css';

export const TICKETS_TITLE = 'بلیت‌های من';
export const TICKETS_LOADING_TEXT = 'در حال بارگذاری بلیت‌ها…';
export const TICKETS_ERROR_TITLE = 'بلیت‌ها بارگذاری نشد';
export const TICKETS_EMPTY_TITLE = 'هنوز بلیتی ندارید';
export const TICKETS_EMPTY_LEDE = 'به‌محض خرید بلیت، کد آن در همین صفحه نمایش داده می‌شود.';
export const TICKETS_EMPTY_CTA = 'مشاهده رویدادها';
export const TICKETS_VALID_BADGE = 'پرداخت‌شده · معتبر';
export const TICKETS_REFUNDED_BADGE = 'بازپرداخت‌شده';
export const TICKETS_REFUNDED_NOTE =
  'رویداد توسط برگزارکننده لغو شد. این بلیت دیگر معتبر نیست و برای ورود قابل استفاده نیست.';
export const TICKETS_CODE_LABEL = 'کد بلیت';
export const TICKETS_REFUNDED_STUB_LABEL = 'بازپرداخت شبیه‌سازی‌شده';
export const TICKETS_PREV_LABEL = 'صفحه قبل';
export const TICKETS_NEXT_LABEL = 'صفحه بعد';

/** Reads a positive integer ?page= from the URL (defaults to 1). */
export function readTicketsPage(params: URLSearchParams): number {
  const raw = params.get('page');
  if (!raw) return 1;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return 1;
  return parsed;
}

function seatTextFor(ticket: Ticket): string {
  if (ticket.rowLabel && typeof ticket.seatNumber === 'number') {
    return formatSeatLabel(ticket.rowLabel, ticket.seatNumber);
  }
  return formatSeatLabelFromCode(ticket.seatLabel);
}

function TicketStub({ ticket }: { ticket: Ticket }) {
  const refunded = ticket.status === 'refunded';
  const titleId = `ticket-title-${ticket.id}`;
  const seatText = seatTextFor(ticket);
  const priceText =
    refunded
      ? formatToman(ticket.refundAmount ?? ticket.priceToman)
      : ticket.priceToman > 0
        ? formatToman(ticket.priceToman)
        : 'رایگان';

  return (
    <article
      className={refunded ? 'ticket ticket--refunded' : 'ticket'}
      aria-labelledby={titleId}
    >
      <div className="ticket__main">
        <div className="ticket__badges">
          {refunded ? (
            <Badge tone="info" className="badge--refunded">
              {TICKETS_REFUNDED_BADGE}
            </Badge>
          ) : (
            <Badge tone="success" className="badge--paid">
              {TICKETS_VALID_BADGE}
            </Badge>
          )}
        </div>

        <h2 className="ticket__title" id={titleId}>
          {ticket.eventTitle}
        </h2>

        <div className="ticket__meta">
          <span>
            <CalendarIcon className="icon icon--sm" />
            {formatJalaliDateTime(ticket.startAt)}
          </span>
          <span>
            <PinIcon className="icon icon--sm" />
            {ticket.venue}
          </span>
        </div>

        <p className="ticket__seat">
          <span>صندلی:</span>{' '}
          <b>{seatText}</b>
        </p>

        {refunded ? (
          <p className="ticket__refund-note">
            <svg className="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
              <path d="M12 9v4M12 17h.01" />
            </svg>
            <span>{TICKETS_REFUNDED_NOTE}</span>
          </p>
        ) : null}

        {refunded && ticket.refundAmount !== null && ticket.refundAmount !== undefined ? (
          <p className="ticket__refund-amount">
            مبلغ بازپرداخت: <b>{formatToman(ticket.refundAmount)}</b>
          </p>
        ) : null}
      </div>

      <div className="ticket__stub">
        <span className="ticket__stub-label">
          {refunded ? TICKETS_REFUNDED_STUB_LABEL : TICKETS_CODE_LABEL}
        </span>
        <code className="ticket__code" dir="ltr">
          {ticket.code}
        </code>
        <span className="ticket__price">{priceText}</span>
      </div>
    </article>
  );
}

function TicketsSkeleton() {
  return (
    <div
      className="state-view state-view--loading tickets-skeleton-host"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{TICKETS_LOADING_TEXT}</span>
      <div className="tickets-list" aria-hidden="true">
        {[0, 1].map((index) => (
          <div className="ticket ticket--skeleton" key={index}>
            <div className="ticket__main">
              <Skeleton variant="text-short" />
              <Skeleton variant="title" />
              <Skeleton variant="text" />
              <Skeleton variant="text-short" />
            </div>
            <div className="ticket__stub ticket__stub--skeleton" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function TicketsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = useMemo(() => readTicketsPage(searchParams), [searchParams]);

  const ticketsQuery = useQuery({
    queryKey: queryKeys.tickets.list({ page }),
    queryFn: ({ signal }) => listTickets({ page }, signal),
    placeholderData: keepPreviousData,
  });

  const data = ticketsQuery.data;
  const items = data?.items ?? [];
  const total = data?.meta.total ?? 0;
  const totalPages = Math.max(1, data?.meta.totalPages ?? 1);
  const currentPage = data?.meta.page ?? page;
  const isInitialLoading = ticketsQuery.isPending;
  const isRefreshing = ticketsQuery.isFetching && !ticketsQuery.isPending;

  const goToPage = (next: number) => {
    const params = new URLSearchParams(searchParams);
    if (next <= 1) params.delete('page');
    else params.set('page', String(next));
    setSearchParams(params);
  };

  // Clamp an out-of-range ?page= to the last real page (replace, no history entry).
  const pageOutOfRange = data !== undefined && total > 0 && page > totalPages;
  useEffect(() => {
    if (!pageOutOfRange) return;
    const params = new URLSearchParams(searchParams);
    if (totalPages <= 1) params.delete('page');
    else params.set('page', String(totalPages));
    setSearchParams(params, { replace: true });
  }, [pageOutOfRange, totalPages, searchParams, setSearchParams]);

  const awaitingPage = pageOutOfRange || (isRefreshing && items.length === 0 && total > 0);

  let content: ReactNode;
  if (isInitialLoading || awaitingPage) {
    content = <TicketsSkeleton />;
  } else if (ticketsQuery.isError) {
    content = (
      <StateView
        status="error"
        titleAs="h2"
        title={TICKETS_ERROR_TITLE}
        description={
          isNetworkError(ticketsQuery.error)
            ? 'اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.'
            : 'فهرست بلیت‌ها دریافت نشد. دوباره تلاش کنید.'
        }
        onRetry={() => void ticketsQuery.refetch()}
      />
    );
  } else if (items.length === 0) {
    content = (
      <div className="tickets-empty">
        <span className="tickets-empty__icon" aria-hidden="true">
          <svg className="icon" viewBox="0 0 24 24" focusable="false">
            <path d="M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1a2 2 0 0 0 0-4V9Z" />
            <path d="M15 7v10" strokeDasharray="2 3" />
          </svg>
        </span>
        <h2>{TICKETS_EMPTY_TITLE}</h2>
        <p>{TICKETS_EMPTY_LEDE}</p>
        <LinkButton to="/" variant="primary">
          {TICKETS_EMPTY_CTA}
        </LinkButton>
      </div>
    );
  } else {
    content = (
      <>
        <ul
          className="tickets-list"
          aria-busy={isRefreshing ? 'true' : undefined}
          aria-label="فهرست بلیت‌ها"
        >
          {items.map((ticket) => (
            <li key={ticket.id} className="tickets-list__item">
              <TicketStub ticket={ticket} />
            </li>
          ))}
        </ul>
        {isRefreshing ? (
          <p className="tickets-updating" role="status">
            در حال به‌روزرسانی فهرست…
          </p>
        ) : null}
        {totalPages > 1 ? (
          <nav className="pagination tickets-pagination" aria-label="صفحه‌بندی بلیت‌ها">
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
            >
              <ChevronEndIcon className="icon icon--sm" />
              {TICKETS_PREV_LABEL}
            </Button>
            <span className="pagination__status" aria-live="polite">
              صفحه {toPersianDigits(currentPage)} از {toPersianDigits(totalPages)} ·{' '}
              {formatNumber(total)} بلیت
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
            >
              {TICKETS_NEXT_LABEL}
              <ChevronStartIcon className="icon icon--sm" />
            </Button>
          </nav>
        ) : null}
      </>
    );
  }

  return (
    <div className="container" data-page="tickets">
      <div className="page-head">
        <div className="page-head__row">
          <div>
            <h1 className="page-title">{TICKETS_TITLE}</h1>
            <p className="page-lede">
              بلیت‌های پرداخت‌شده و بازپرداخت‌شده شما. کد بلیت را در ورودی رویداد نشان دهید.
            </p>
          </div>
          {items.length > 0 ? (
            <LinkButton to="/" variant="secondary">
              دیدن رویدادهای پیشِ رو
            </LinkButton>
          ) : null}
        </div>
      </div>

      {content}
    </div>
  );
}
