// Admin — reservations (/admin/reservations) — R41, R50, R51, R56.
// Read-only list of every order with filters mirrored to the URL (?eventId=&status=&page=).
// Invalid filter values in the URL are never sent to the API and are cleaned with a replace.
// There are deliberately NO edit / status-change controls on this page.
// The h1 «رزروها» renders in every state (loading, error, empty, list).
import { useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';

import { ORDER_STATUSES } from '@shared/constants';

import { isNetworkError } from '../../api/client';
import type { ApiError } from '../../api/client';
import { adminListEvents, adminListReservations, queryKeys } from '../../api/queries';
import type {
  AdminEventsListResponse,
  AdminReservationsParams,
  AdminReservationsResponse,
} from '../../api/types.gen';
import { StateView } from '../../components/StateView';
import { Alert, Badge, Button, Field, LinkButton, Select, Skeleton } from '../../components/ui';
import {
  formatJalaliDateTime,
  formatSeatLabelFromCode,
  formatToman,
  toPersianDigits,
} from '../../lib/format';
import { AdminNav } from './AdminNav';
import {
  ADMIN_CLEAR_FILTERS_LABEL,
  ADMIN_NETWORK_MESSAGE,
  ADMIN_NEXT_PAGE_LABEL,
  ADMIN_PREV_PAGE_LABEL,
  ADMIN_RESERVATIONS_CAPTION,
  ADMIN_RESERVATIONS_EMPTY_CTA,
  ADMIN_RESERVATIONS_EMPTY_FILTERED_LEDE,
  ADMIN_RESERVATIONS_EMPTY_FILTERED_TITLE,
  ADMIN_RESERVATIONS_EMPTY_LEDE,
  ADMIN_RESERVATIONS_EMPTY_TITLE,
  ADMIN_RESERVATIONS_ERROR_FALLBACK,
  ADMIN_RESERVATIONS_ERROR_TITLE,
  ADMIN_RESERVATIONS_FILTER_INVALID_LEDE,
  ADMIN_RESERVATIONS_FILTER_INVALID_TITLE,
  ADMIN_RESERVATIONS_LEDE,
  ADMIN_RESERVATIONS_LOADING_TEXT,
  ADMIN_RESERVATIONS_PAGINATION_LABEL,
  ADMIN_RESERVATIONS_READONLY_NOTE,
  ADMIN_RESERVATIONS_TABLE_LABEL,
  ADMIN_RESERVATIONS_TITLE,
  ADMIN_RESERVATIONS_UPDATING,
  ALL_EVENTS_LABEL,
  ALL_ORDER_STATUSES_LABEL,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TONES,
  RESERVATION_COL_AMOUNT,
  RESERVATION_COL_CREATED,
  RESERVATION_COL_EVENT,
  RESERVATION_COL_PAID,
  RESERVATION_COL_SEATS,
  RESERVATION_COL_STATUS,
  RESERVATION_COL_STUDENT,
  RESERVATION_EMPTY_VALUE,
  RESERVATION_FILTER_EVENT_LABEL,
  RESERVATION_FILTER_STATUS_LABEL,
  RESERVATION_REFUND_PREFIX,
  RESERVATION_SEAT_SEPARATOR,
  RESERVATION_SELECTED_EVENT_FALLBACK,
  reservationCountMessage,
} from './labels';
import { ADMIN_LOOKUP_PAGE_SIZE, ADMIN_PAGE_SIZE, hasReservationFilters, readAdminReservationsUrlState } from './urlState';
import './admin.css';

export { ADMIN_RESERVATIONS_TITLE };

const RESERVATIONS_TABLE_CAPTION_ID = 'admin-reservations-caption';

function ReservationsSkeleton() {
  return (
    <div
      className="state-view state-view--loading admin-table-skeleton"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{ADMIN_RESERVATIONS_LOADING_TEXT}</span>
      <div aria-hidden="true">
        {[0, 1, 2, 3, 4].map((index) => (
          <div className="admin-table-skeleton__row" key={index}>
            <Skeleton variant="title" />
            <Skeleton variant="text-short" />
            <Skeleton variant="text-short" />
            <Skeleton variant="text-short" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AdminReservationsPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const urlState = useMemo(() => readAdminReservationsUrlState(searchParams), [searchParams]);
  const listParams = useMemo<AdminReservationsParams>(() => {
    const params: AdminReservationsParams = { page: urlState.page, pageSize: ADMIN_PAGE_SIZE };
    if (urlState.eventId) params.eventId = urlState.eventId;
    if (urlState.status) params.status = urlState.status;
    return params;
  }, [urlState]);

  // Event titles for the filter select (first 50 events — the same cap used by the edit lookup).
  const eventsQuery = useQuery<AdminEventsListResponse, ApiError>({
    queryKey: queryKeys.admin.events({ page: 1, pageSize: ADMIN_LOOKUP_PAGE_SIZE }),
    queryFn: ({ signal }) =>
      adminListEvents({ page: 1, pageSize: ADMIN_LOOKUP_PAGE_SIZE }, signal),
  });

  const reservationsQuery = useQuery<AdminReservationsResponse, ApiError>({
    queryKey: queryKeys.admin.reservations(listParams),
    queryFn: ({ signal }) => adminListReservations(listParams, signal),
    placeholderData: keepPreviousData,
  });

  const data = reservationsQuery.data;
  const items = data?.items ?? [];
  const total = data?.meta.total ?? 0;
  const totalPages = Math.max(1, data?.meta.totalPages ?? 1);
  const currentPage = data?.meta.page ?? urlState.page;
  const isInitialLoading = reservationsQuery.isPending;
  const isRefreshing = reservationsQuery.isFetching && !reservationsQuery.isPending;
  const filtered = hasReservationFilters(urlState);

  // --- URL normalisation: drop invalid ?eventId=/?status=, clamp out-of-range ?page= -------
  const pageOutOfRange = data !== undefined && total > 0 && urlState.page > totalPages;
  useEffect(() => {
    if (!urlState.invalidEventId && !urlState.invalidStatus && !pageOutOfRange) return;
    const next = new URLSearchParams(searchParams);
    if (urlState.invalidEventId) next.delete('eventId');
    if (urlState.invalidStatus) next.delete('status');
    if (pageOutOfRange) {
      if (totalPages <= 1) next.delete('page');
      else next.set('page', String(totalPages));
    }
    setSearchParams(next, { replace: true });
  }, [
    urlState.invalidEventId,
    urlState.invalidStatus,
    pageOutOfRange,
    totalPages,
    searchParams,
    setSearchParams,
  ]);

  const setFilter = (key: 'eventId' | 'status', value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value !== '') next.set(key, value);
    else next.delete(key);
    next.delete('page');
    setSearchParams(next);
  };

  const clearFilters = () => {
    setSearchParams(new URLSearchParams());
  };

  const goToPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page <= 1) next.delete('page');
    else next.set('page', String(page));
    setSearchParams(next);
  };

  // --- event options ----------------------------------------------------------------------
  const eventItems = eventsQuery.data?.items ?? [];
  const selectedEventMissing =
    urlState.eventId !== '' && !eventItems.some((event) => event.id === urlState.eventId);

  // --- content ----------------------------------------------------------------------------
  const awaitingPage = pageOutOfRange || (isRefreshing && items.length === 0 && total > 0);

  let content: ReactNode;
  if (isInitialLoading || awaitingPage) {
    content = <ReservationsSkeleton />;
  } else if (reservationsQuery.isError) {
    if (reservationsQuery.error.status === 422) {
      content = (
        <div className="state-view state-view--error">
          <Alert variant="error" title={ADMIN_RESERVATIONS_FILTER_INVALID_TITLE}>
            {ADMIN_RESERVATIONS_FILTER_INVALID_LEDE}
          </Alert>
          <div className="state-view__actions">
            <Button variant="secondary" onClick={clearFilters}>
              {ADMIN_CLEAR_FILTERS_LABEL}
            </Button>
          </div>
        </div>
      );
    } else {
      content = (
        <StateView
          status="error"
          title={ADMIN_RESERVATIONS_ERROR_TITLE}
          description={
            isNetworkError(reservationsQuery.error)
              ? ADMIN_NETWORK_MESSAGE
              : ADMIN_RESERVATIONS_ERROR_FALLBACK
          }
          onRetry={() => void reservationsQuery.refetch()}
        />
      );
    }
  } else if (items.length === 0) {
    content = filtered ? (
      <StateView
        status="empty"
        title={ADMIN_RESERVATIONS_EMPTY_FILTERED_TITLE}
        description={ADMIN_RESERVATIONS_EMPTY_FILTERED_LEDE}
      >
        <Button variant="secondary" onClick={clearFilters}>
          {ADMIN_CLEAR_FILTERS_LABEL}
        </Button>
      </StateView>
    ) : (
      <StateView
        status="empty"
        title={ADMIN_RESERVATIONS_EMPTY_TITLE}
        description={ADMIN_RESERVATIONS_EMPTY_LEDE}
      >
        <LinkButton to="/admin/events" variant="secondary">
          {ADMIN_RESERVATIONS_EMPTY_CTA}
        </LinkButton>
      </StateView>
    );
  } else {
    content = (
      <>
        <div
          className="table-wrap admin-table-wrap"
          role="region"
          aria-label={ADMIN_RESERVATIONS_TABLE_LABEL}
          tabIndex={0}
        >
          {/* Explicit ARIA roles keep table semantics when the ≤760px CSS switches the
              table/rows/cells to display:block/grid (WebKit otherwise drops the table roles). */}
          <table
            className="data-table admin-table admin-table--stack admin-table--reservations"
            role="table"
            aria-labelledby={RESERVATIONS_TABLE_CAPTION_ID}
          >
            <caption id={RESERVATIONS_TABLE_CAPTION_ID}>{ADMIN_RESERVATIONS_CAPTION}</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">{RESERVATION_COL_STUDENT}</th>
                <th scope="col" role="columnheader">{RESERVATION_COL_EVENT}</th>
                <th scope="col" role="columnheader">{RESERVATION_COL_SEATS}</th>
                <th scope="col" role="columnheader">{RESERVATION_COL_AMOUNT}</th>
                <th scope="col" role="columnheader">{RESERVATION_COL_STATUS}</th>
                <th scope="col" role="columnheader">{RESERVATION_COL_CREATED}</th>
                <th scope="col" role="columnheader">{RESERVATION_COL_PAID}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {items.map((row) => {
                const seats =
                  row.seatLabels.length > 0
                    ? row.seatLabels.map((code) => formatSeatLabelFromCode(code)).join(RESERVATION_SEAT_SEPARATOR)
                    : RESERVATION_EMPTY_VALUE;
                const hasRefund = typeof row.refundAmount === 'number';
                return (
                  <tr key={row.orderId} role="row" data-order-id={row.orderId}>
                    <th scope="row" role="rowheader" className="admin-table__student">
                      <span className="cell-title">{row.studentName}</span>
                      <span className="cell-sub admin-email" dir="ltr">
                        {row.studentEmail}
                      </span>
                    </th>
                    <td role="cell" data-label={RESERVATION_COL_EVENT}>
                      <span className="admin-event-title">{row.eventTitle}</span>
                    </td>
                    <td role="cell" data-label={RESERVATION_COL_SEATS}>
                      <span className="admin-seat-labels">{seats}</span>
                    </td>
                    <td role="cell" className="num" data-label={RESERVATION_COL_AMOUNT}>
                      <span className="admin-amount-stack">
                        <span className="admin-amount">{formatToman(row.totalToman)}</span>
                        {hasRefund ? (
                          <span className="admin-refund">
                            {`${RESERVATION_REFUND_PREFIX}${formatToman(row.refundAmount as number)}`}
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td role="cell" data-label={RESERVATION_COL_STATUS}>
                      <Badge tone={ORDER_STATUS_TONES[row.status]}>
                        {ORDER_STATUS_LABELS[row.status]}
                      </Badge>
                    </td>
                    <td role="cell" className="num" data-label={RESERVATION_COL_CREATED}>
                      {formatJalaliDateTime(row.createdAt)}
                    </td>
                    <td role="cell" className="num" data-label={RESERVATION_COL_PAID}>
                      {row.paidAt ? formatJalaliDateTime(row.paidAt) : RESERVATION_EMPTY_VALUE}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {isRefreshing ? (
          <p className="admin-updating" role="status">
            {ADMIN_RESERVATIONS_UPDATING}
          </p>
        ) : null}
        {totalPages > 1 ? (
          <nav className="admin-pagination" aria-label={ADMIN_RESERVATIONS_PAGINATION_LABEL}>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
            >
              {ADMIN_PREV_PAGE_LABEL}
            </Button>
            <span className="admin-pagination__status" aria-live="polite">
              صفحه {toPersianDigits(currentPage)} از {toPersianDigits(totalPages)}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
            >
              {ADMIN_NEXT_PAGE_LABEL}
            </Button>
          </nav>
        ) : null}
      </>
    );
  }

  const countLabel =
    data && !reservationsQuery.isError && !awaitingPage ? reservationCountMessage(total) : '';

  return (
    <div className="container admin-page" data-page="admin-reservations">
      <AdminNav />

      <div className="page-head">
        <div className="page-head__row">
          <div>
            <h1 className="page-title">{ADMIN_RESERVATIONS_TITLE}</h1>
            <p className="page-lede">{ADMIN_RESERVATIONS_LEDE}</p>
          </div>
          <p className="admin-readonly-note">{ADMIN_RESERVATIONS_READONLY_NOTE}</p>
        </div>
      </div>

      <div className="admin-toolbar admin-toolbar--reservations">
        <Field
          label={RESERVATION_FILTER_EVENT_LABEL}
          id="admin-reservation-event-filter"
          className="admin-toolbar__filter admin-toolbar__filter--wide"
        >
          <Select
            name="eventId"
            value={urlState.eventId}
            onChange={(event) => setFilter('eventId', event.target.value)}
          >
            <option value="">{ALL_EVENTS_LABEL}</option>
            {eventItems.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title}
              </option>
            ))}
            {selectedEventMissing ? (
              <option value={urlState.eventId}>{RESERVATION_SELECTED_EVENT_FALLBACK}</option>
            ) : null}
          </Select>
        </Field>

        <Field
          label={RESERVATION_FILTER_STATUS_LABEL}
          id="admin-reservation-status-filter"
          className="admin-toolbar__filter"
        >
          <Select
            name="status"
            value={urlState.status}
            onChange={(event) => setFilter('status', event.target.value)}
          >
            <option value="">{ALL_ORDER_STATUSES_LABEL}</option>
            {ORDER_STATUSES.map((status) => (
              <option key={status} value={status}>
                {ORDER_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </Field>

        {filtered ? (
          <Button variant="ghost" size="sm" onClick={clearFilters}>
            {ADMIN_CLEAR_FILTERS_LABEL}
          </Button>
        ) : null}

        <p className="admin-toolbar__count" role="status" aria-live="polite">
          {countLabel}
        </p>
      </div>

      {content}
    </div>
  );
}
