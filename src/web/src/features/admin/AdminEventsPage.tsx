// Admin events panel (/admin/events) — R38, R39, R40, R50, R51, R56.
// URL-driven status filter + pagination (?status=&page=), table with status badges, seat counts
// and simulated revenue in Persian digits, edit link, and the cancel confirm dialog that lists
// every server effect (R40) before calling POST /api/admin/events/:id/cancel.
// The h1 «پنل مدیریت — رویدادها» renders in every state (loading, error, empty, list).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router';

import { EVENT_STATUSES } from '@shared/constants';

import { isNetworkError } from '../../api/client';
import type { ApiError } from '../../api/client';
import { adminCancelEvent, adminListEvents, queryKeys } from '../../api/queries';
import type {
  AdminEventRow,
  AdminEventsListParams,
  AdminEventsListResponse,
} from '../../api/types.gen';
import { StateView } from '../../components/StateView';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Field,
  LinkButton,
  Select,
  Skeleton,
  ToastRegion,
  useToasts,
} from '../../components/ui';
import { formatJalaliDateTime, formatNumber, formatToman, toPersianDigits } from '../../lib/format';
import { AdminAlert } from './AdminAlert';
import { AdminNav } from './AdminNav';
import { SeatStats } from './AdminSeatStats';
import {
  ADMIN_CLEAR_FILTERS_LABEL,
  ADMIN_COL_ACTIONS,
  ADMIN_COL_EVENT,
  ADMIN_COL_REVENUE,
  ADMIN_COL_SEATS,
  ADMIN_COL_START,
  ADMIN_COL_STATUS,
  ADMIN_EDIT_EVENT_LABEL,
  ADMIN_EVENTS_CAPTION,
  ADMIN_EVENTS_EMPTY_FILTERED_LEDE,
  ADMIN_EVENTS_EMPTY_FILTERED_TITLE,
  ADMIN_EVENTS_EMPTY_LEDE,
  ADMIN_EVENTS_EMPTY_TITLE,
  ADMIN_EVENTS_ERROR_FALLBACK,
  ADMIN_EVENTS_ERROR_TITLE,
  ADMIN_EVENTS_FILTER_INVALID_LEDE,
  ADMIN_EVENTS_FILTER_INVALID_TITLE,
  ADMIN_EVENTS_LEDE,
  ADMIN_EVENTS_LOADING_TEXT,
  ADMIN_EVENTS_TABLE_LABEL,
  ADMIN_EVENTS_TITLE,
  ADMIN_EVENTS_UPDATING,
  ADMIN_NETWORK_MESSAGE,
  ADMIN_NEW_EVENT_CTA,
  ADMIN_NEXT_PAGE_LABEL,
  ADMIN_PAGINATION_LABEL,
  ADMIN_PREV_PAGE_LABEL,
  ADMIN_STATUS_FILTER_LABEL,
  ADMIN_VIEW_SITE_LABEL,
  ALL_EVENT_STATUSES_LABEL,
  CANCEL_CONFIRM_BUSY_LABEL,
  CANCEL_CONFIRM_LABEL,
  CANCEL_CONSEQUENCES,
  CANCEL_DIALOG_INTRO_PREFIX,
  CANCEL_DIALOG_INTRO_SUFFIX,
  CANCEL_DIALOG_TITLE,
  CANCEL_DISABLED_LABEL,
  CANCEL_DISMISS_LABEL,
  CANCEL_ERROR_TITLE,
  CANCEL_PENDING_LABEL,
  CANCEL_WARNING_NOTE,
  EVENT_STATUS_LABELS,
  EVENT_STATUS_TONES,
  cancelSuccessMessage,
} from './labels';
import { ADMIN_PAGE_SIZE, isEventStatus, readAdminEventsUrlState } from './urlState';
import './admin.css';

export { ADMIN_EVENTS_TITLE };

const EVENTS_TABLE_CAPTION_ID = 'admin-events-caption';

/** Stable empty list so `items` keeps a constant identity while the page has no data. */
const EMPTY_ITEMS: readonly AdminEventRow[] = [];

/**
 * The post-cancel focus move may run only while focus is (still) ours to place:
 *   - on <body>: the disabled opener button dropped focus to the body;
 *   - on the opener button itself (or its now-disabled replacement inside the row);
 *   - on anything inside the cancelled row (the user is still in that row).
 * Anywhere else means the user already moved focus (e.g. to the filters, pagination, another
 * row) between the mutation succeeding and the refetch settling, so focus must not be stolen.
 */
function mayMoveFocusAfterCancel(
  opener: HTMLElement | null,
  cancelledId: string,
): boolean {
  const active = document.activeElement;
  if (!active || active === document.body) return true;
  if (opener && active === opener) return true;
  const rows = document.querySelectorAll<HTMLElement>('tr[data-event-id]');
  for (const row of rows) {
    if (row.getAttribute('data-event-id') === cancelledId) return row.contains(active);
  }
  return false;
}

function cancelErrorMessage(error: ApiError): string {
  if (isNetworkError(error)) return ADMIN_NETWORK_MESSAGE;
  if (error.status === 404 || error.code === 'NOT_FOUND') {
    return 'رویداد پیدا نشد؛ ممکن است قبلاً حذف یا جابه‌جا شده باشد.';
  }
  return error.message || 'رویداد لغو نشد. دوباره تلاش کنید.';
}

function EventsTableSkeleton() {
  return (
    <div
      className="state-view state-view--loading admin-table-skeleton"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{ADMIN_EVENTS_LOADING_TEXT}</span>
      <div aria-hidden="true">
        {[0, 1, 2, 3].map((index) => (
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

export default function AdminEventsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { toasts, push, dismiss } = useToasts();

  const urlState = useMemo(() => readAdminEventsUrlState(searchParams), [searchParams]);
  const listParams = useMemo<AdminEventsListParams>(() => {
    const params: AdminEventsListParams = { page: urlState.page, pageSize: ADMIN_PAGE_SIZE };
    if (urlState.status) params.status = urlState.status;
    return params;
  }, [urlState]);

  const eventsQuery = useQuery<AdminEventsListResponse, ApiError>({
    queryKey: queryKeys.admin.events(listParams),
    queryFn: ({ signal }) => adminListEvents(listParams, signal),
    placeholderData: keepPreviousData,
  });

  const data = eventsQuery.data;
  const items = data?.items ?? EMPTY_ITEMS;
  const total = data?.meta.total ?? 0;
  const totalPages = Math.max(1, data?.meta.totalPages ?? 1);
  const currentPage = data?.meta.page ?? urlState.page;
  const isInitialLoading = eventsQuery.isPending;
  const isRefreshing = eventsQuery.isFetching && !eventsQuery.isPending;
  const hasStatusFilter = urlState.status !== '';

  // --- flash toast handed over by the create page via navigation state -------------------
  const flash = (location.state as { flash?: unknown } | null)?.flash;
  const handledFlashRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof flash !== 'string' || flash === '') return;
    const key = `${location.key}:${flash}`;
    if (handledFlashRef.current === key) return;
    handledFlashRef.current = key;
    push(flash, 'success');
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [flash, location.key, location.pathname, location.search, navigate, push]);

  // --- URL normalisation: drop invalid ?status=, clamp out-of-range ?page= (replace) -------
  const pageOutOfRange = data !== undefined && total > 0 && urlState.page > totalPages;
  useEffect(() => {
    if (!urlState.invalidStatus && !pageOutOfRange) return;
    const next = new URLSearchParams(searchParams);
    if (urlState.invalidStatus) next.delete('status');
    if (pageOutOfRange) {
      if (totalPages <= 1) next.delete('page');
      else next.set('page', String(totalPages));
    }
    setSearchParams(next, { replace: true });
  }, [urlState.invalidStatus, pageOutOfRange, totalPages, searchParams, setSearchParams]);

  const handleStatusChange = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (isEventStatus(value)) next.set('status', value);
    else next.delete('status');
    next.delete('page');
    setSearchParams(next);
  };

  const clearFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('status');
    next.delete('page');
    setSearchParams(next);
  };

  const goToPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page <= 1) next.delete('page');
    else next.set('page', String(page));
    setSearchParams(next);
  };

  // --- cancel dialog ----------------------------------------------------------------------
  const [cancelTarget, setCancelTarget] = useState<AdminEventRow | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelErrorSignal, setCancelErrorSignal] = useState(0);
  // Id of the event whose cancel just succeeded — used to move focus off the opener button,
  // which the refetch disables (a disabled focused button drops focus to <body>).
  const [lastCancelledId, setLastCancelledId] = useState<string | null>(null);
  const cancelFocusDoneRef = useRef<string | null>(null);
  // The «لغو رویداد» button that opened the dialog: focus may only be moved after the cancel
  // while it still sits on <body>, on this opener, or inside the cancelled row.
  const cancelOpenerRef = useRef<HTMLElement | null>(null);
  const pageTitleRef = useRef<HTMLHeadingElement>(null);

  const cancelMutation = useMutation<AdminEventRow, ApiError, AdminEventRow>({
    mutationFn: (event) => adminCancelEvent(event.id),
    onSuccess: (updated, event) => {
      setCancelTarget(null);
      setCancelError(null);
      setLastCancelledId(event.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.events.all() });
      push(cancelSuccessMessage(event.title || updated.title), 'success');
    },
    onError: (error) => {
      if (error.status === 401 || error.status === 403) return;
      setCancelError(cancelErrorMessage(error));
      setCancelErrorSignal((n) => n + 1);
    },
  });
  const cancelling = cancelMutation.isPending;

  const openCancelDialog = (event: AdminEventRow, opener: HTMLElement) => {
    cancelOpenerRef.current = opener;
    setCancelError(null);
    setCancelTarget(event);
  };

  const closeCancelDialog = () => {
    if (cancelling) return;
    setCancelTarget(null);
    setCancelError(null);
  };

  const confirmCancel = () => {
    if (!cancelTarget || cancelling) return;
    setCancelError(null);
    cancelMutation.mutate(cancelTarget);
  };

  // --- focus after a confirmed cancel ------------------------------------------------------
  // Dialog restores focus to its opener («لغو رویداد»), which the invalidated refetch disables —
  // disabling the focused button drops focus to <body>. Wait until the refreshed list actually
  // renders the row as cancelled (so the disabled re-render already happened), then move focus
  // to that row's still-enabled «ویرایش» link; fall back to the page h1 if the row was filtered
  // out (e.g. ?status=published) and the refetch has settled without it.
  useEffect(() => {
    if (lastCancelledId === null || cancelFocusDoneRef.current === lastCancelledId) return;
    const row = items.find((item) => item.id === lastCancelledId);
    if (row) {
      if (row.status !== 'cancelled') return; // wait for the refetch to show it cancelled
      cancelFocusDoneRef.current = lastCancelledId;
      // Never steal focus the user has already moved elsewhere while the refetch was settling.
      if (!mayMoveFocusAfterCancel(cancelOpenerRef.current, lastCancelledId)) return;
      const editLink = document.getElementById(`admin-event-edit-${lastCancelledId}`);
      if (editLink instanceof HTMLElement) editLink.focus();
      else pageTitleRef.current?.focus();
      return;
    }
    // Row is not in the list: wait for the refetch to settle before falling back.
    if (eventsQuery.isPending || eventsQuery.isFetching) return;
    cancelFocusDoneRef.current = lastCancelledId;
    if (!mayMoveFocusAfterCancel(cancelOpenerRef.current, lastCancelledId)) return;
    pageTitleRef.current?.focus();
  }, [lastCancelledId, items, eventsQuery.isPending, eventsQuery.isFetching]);

  // --- content ----------------------------------------------------------------------------
  const awaitingPage =
    pageOutOfRange || (isRefreshing && items.length === 0 && total > 0);

  let content: ReactNode;
  if (isInitialLoading || awaitingPage) {
    content = <EventsTableSkeleton />;
  } else if (eventsQuery.isError) {
    if (eventsQuery.error.status === 422) {
      content = (
        <div className="state-view state-view--error">
          <Alert variant="error" title={ADMIN_EVENTS_FILTER_INVALID_TITLE}>
            {ADMIN_EVENTS_FILTER_INVALID_LEDE}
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
          title={ADMIN_EVENTS_ERROR_TITLE}
          description={
            isNetworkError(eventsQuery.error)
              ? ADMIN_NETWORK_MESSAGE
              : ADMIN_EVENTS_ERROR_FALLBACK
          }
          onRetry={() => void eventsQuery.refetch()}
        />
      );
    }
  } else if (items.length === 0) {
    content = hasStatusFilter ? (
      <StateView
        status="empty"
        title={ADMIN_EVENTS_EMPTY_FILTERED_TITLE}
        description={ADMIN_EVENTS_EMPTY_FILTERED_LEDE}
      >
        <Button variant="secondary" onClick={clearFilters}>
          {ADMIN_CLEAR_FILTERS_LABEL}
        </Button>
        <LinkButton to="/admin/events/new" variant="primary">
          {ADMIN_NEW_EVENT_CTA}
        </LinkButton>
      </StateView>
    ) : (
      <StateView
        status="empty"
        title={ADMIN_EVENTS_EMPTY_TITLE}
        description={ADMIN_EVENTS_EMPTY_LEDE}
      >
        <LinkButton to="/admin/events/new" variant="primary">
          {ADMIN_NEW_EVENT_CTA}
        </LinkButton>
      </StateView>
    );
  } else {
    content = (
      <>
        <div
          className="table-wrap admin-table-wrap"
          role="region"
          aria-label={ADMIN_EVENTS_TABLE_LABEL}
          tabIndex={0}
        >
          {/* Explicit ARIA roles keep table semantics when the ≤760px CSS switches the
              table/rows/cells to display:block/grid (WebKit otherwise drops the table roles). */}
          <table
            className="data-table admin-table admin-table--stack admin-table--events"
            role="table"
            aria-labelledby={EVENTS_TABLE_CAPTION_ID}
          >
            <caption id={EVENTS_TABLE_CAPTION_ID}>{ADMIN_EVENTS_CAPTION}</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">{ADMIN_COL_EVENT}</th>
                <th scope="col" role="columnheader">{ADMIN_COL_START}</th>
                <th scope="col" role="columnheader">{ADMIN_COL_STATUS}</th>
                <th scope="col" role="columnheader">{ADMIN_COL_SEATS}</th>
                <th scope="col" role="columnheader">{ADMIN_COL_REVENUE}</th>
                <th scope="col" role="columnheader">{ADMIN_COL_ACTIONS}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {items.map((event) => {
                const isCancelled = event.status === 'cancelled';
                const cancelHintId = `admin-cancel-disabled-${event.id}`;
                return (
                  <tr key={event.id} role="row" data-event-id={event.id}>
                    <th scope="row" role="rowheader" className="admin-table__title-cell">
                      <span className="cell-title">{event.title}</span>
                      <span className="cell-sub">{event.venue}</span>
                    </th>
                    <td role="cell" className="num admin-table__date" data-label={ADMIN_COL_START}>
                      {formatJalaliDateTime(event.startAt)}
                    </td>
                    <td role="cell" data-label={ADMIN_COL_STATUS}>
                      <Badge tone={EVENT_STATUS_TONES[event.status]}>
                        {EVENT_STATUS_LABELS[event.status]}
                      </Badge>
                    </td>
                    <td role="cell" data-label={ADMIN_COL_SEATS}>
                      <SeatStats event={event} />
                    </td>
                    <td role="cell" className="num" data-label={ADMIN_COL_REVENUE}>
                      <span className="admin-revenue">
                        {formatToman(event.simulatedRevenueToman)}
                      </span>
                    </td>
                    <td role="cell" className="admin-table__actions" data-label={ADMIN_COL_ACTIONS}>
                      <div className="row-actions">
                        <LinkButton
                          id={`admin-event-edit-${event.id}`}
                          to={`/admin/events/${encodeURIComponent(event.id)}/edit`}
                          variant="secondary"
                          size="sm"
                        >
                          {ADMIN_EDIT_EVENT_LABEL}
                        </LinkButton>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={isCancelled}
                          aria-describedby={isCancelled ? cancelHintId : undefined}
                          title={isCancelled ? CANCEL_DISABLED_LABEL : undefined}
                          onClick={(clickEvent) =>
                            openCancelDialog(event, clickEvent.currentTarget)
                          }
                        >
                          {CANCEL_DIALOG_TITLE}
                        </Button>
                        {isCancelled ? (
                          <span id={cancelHintId} className="sr-only">
                            {CANCEL_DISABLED_LABEL}
                          </span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {isRefreshing ? (
          <p className="admin-updating" role="status">
            {ADMIN_EVENTS_UPDATING}
          </p>
        ) : null}
        {totalPages > 1 ? (
          <nav className="admin-pagination" aria-label={ADMIN_PAGINATION_LABEL}>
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

  const countLabel = data && !eventsQuery.isError ? `${formatNumber(total)} رویداد` : '';

  return (
    <div className="container admin-page" data-page="admin-events">
      <AdminNav />

      <div className="page-head">
        <div className="page-head__row">
          <div>
            <h1 ref={pageTitleRef} tabIndex={-1} className="page-title">
              {ADMIN_EVENTS_TITLE}
            </h1>
            <p className="page-lede">{ADMIN_EVENTS_LEDE}</p>
          </div>
          <div className="admin-head-actions">
            <LinkButton to="/admin/events/new" variant="primary">
              {ADMIN_NEW_EVENT_CTA}
            </LinkButton>
            <LinkButton to="/" variant="ghost">
              {ADMIN_VIEW_SITE_LABEL}
            </LinkButton>
          </div>
        </div>
      </div>

      <div className="admin-toolbar">
        <Field
          label={ADMIN_STATUS_FILTER_LABEL}
          id="admin-status-filter"
          className="admin-toolbar__filter"
        >
          <Select
            name="status"
            value={urlState.status}
            onChange={(event) => handleStatusChange(event.target.value)}
          >
            <option value="">{ALL_EVENT_STATUSES_LABEL}</option>
            {EVENT_STATUSES.map((status) => (
              <option key={status} value={status}>
                {EVENT_STATUS_LABELS[status]}
              </option>
            ))}
          </Select>
        </Field>
        <p className="admin-toolbar__count" role="status" aria-live="polite">
          {countLabel}
        </p>
      </div>

      {content}

      <ToastRegion toasts={toasts} onDismiss={dismiss} />

      <Dialog
        open={cancelTarget !== null}
        onClose={closeCancelDialog}
        title={CANCEL_DIALOG_TITLE}
        closeOnBackdrop={!cancelling}
        showClose={!cancelling}
        className="cancel-dialog"
        actions={
          <>
            <Button variant="secondary" onClick={closeCancelDialog} disabled={cancelling}>
              {CANCEL_DISMISS_LABEL}
            </Button>
            <Button variant="danger" loading={cancelling} onClick={confirmCancel}>
              {cancelling ? CANCEL_CONFIRM_BUSY_LABEL : CANCEL_CONFIRM_LABEL}
            </Button>
          </>
        }
      >
        {cancelTarget ? (
          <>
            <p className="cancel-dialog__intro">
              {`${CANCEL_DIALOG_INTRO_PREFIX}${cancelTarget.title}${CANCEL_DIALOG_INTRO_SUFFIX}`}
            </p>
            <ul className="cancel-dialog__list">
              {CANCEL_CONSEQUENCES.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="cancel-dialog__warning">{CANCEL_WARNING_NOTE}</p>
            {cancelling ? (
              <p className="sr-only" role="status">
                {CANCEL_PENDING_LABEL}
              </p>
            ) : null}
            {cancelError ? (
              <AdminAlert
                variant="error"
                title={CANCEL_ERROR_TITLE}
                focusSignal={cancelErrorSignal}
              >
                {cancelError}
              </AdminAlert>
            ) : null}
          </>
        ) : null}
      </Dialog>
    </div>
  );
}
