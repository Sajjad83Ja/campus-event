// Event detail page (/events/:id) — playbill + seat map + selection panel (R12, R13, R15,
// R50–R52, R56). The selection lives in client state and is mirrored to `?seats=id1,id2` so
// that login redirects (401 -> /login?next=…) and refreshes restore it (WCAG 3.3.7).
//
// States: loading (skeleton), 404 (رویداد پیدا نشد), other error (retry), empty seats,
// cancelled/started notice with a read-only map, hold errors (409/422/429/401/network).
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';

import { ERROR_MESSAGES } from '@shared/error-codes';

import {
  NETWORK_ERROR_MESSAGE,
  isApiError,
  isNetworkError,
  isUnauthorizedError,
  isValidationError,
} from '../../api/client';
import { createHold, fetchEvent, queryKeys, useMe } from '../../api/queries';
import type { ApiError } from '../../api/client';
import type { EventDetail, Hold, HoldCreateRequest, Seat } from '../../api/types.gen';
import { SeatMap } from '../../components/SeatMap';
import type { SeatMapSeat } from '../../components/SeatMap';
import { StateView } from '../../components/StateView';
import { Alert, Button, LinkButton, Skeleton } from '../../components/ui';
import {
  formatJalaliDateTime,
  formatJalaliTime,
  formatNumber,
  formatSeatLabel,
  formatToman,
  toPersianDigits,
} from '../../lib/format';
import {
  HOLD_LIMIT_BASE_MESSAGE,
  MAX_SELECTABLE_SEATS,
  SEAT_CAP_MESSAGE,
  buildLoginPathForEvent,
  holdLimitRetryHint,
  parseSeatsParam,
  restoreSelection,
  seatUnavailableMessage,
  selectionTotalToman,
  serializeSeatsParam,
  toggleSeatSelection,
} from '../seats/selection';
import {
  CalendarIcon,
  ChevronEndIcon,
  CloseIcon,
  LockIcon,
  RefreshIcon,
} from './icons';
import './event-detail.css';

export const EVENT_DETAIL_TITLE = 'جزئیات رویداد';
export const EVENT_DETAIL_LOADING_TEXT = 'در حال بارگذاری رویداد…';
export const EVENT_NOT_FOUND_TITLE = 'رویداد پیدا نشد';
export const EVENT_LOAD_ERROR_TITLE = 'اطلاعات رویداد دریافت نشد';
export const EVENT_CANCELLED_NOTICE = 'این رویداد لغو شده است';
export const EVENT_STARTED_NOTICE = 'زمان این رویداد فرا رسیده است';
export const HOLD_BUTTON_LABEL = 'نگه‌داشتن صندلی‌ها';
export const HOLD_BUTTON_BUSY_LABEL = 'در حال نگه‌داشتن…';
export const HOLD_BUTTON_EMPTY_LABEL = 'ابتدا صندلی انتخاب کنید';
export const HOLD_BUTTON_CLOSED_LABEL = 'رزرو برای این رویداد ممکن نیست';
export const REFRESH_MAP_LABEL = 'به‌روزرسانی نقشه';
export const EMPTY_SEATS_MESSAGE = 'برای این رویداد صندلی تعریف نشده است';
export const EMPTY_SELECTION_MESSAGE = 'هنوز صندلی‌ای انتخاب نشده است.';

type ClosedReason = 'cancelled' | 'started' | null;

// Derive the closed state from the loaded event so an already-cancelled or already-started
// event is never presented as bookable (flow 01: notice + read-only map).
export function closedReasonForEvent(
  event: Pick<EventDetail, 'status' | 'startAt'>,
  now: number = Date.now(),
): ClosedReason {
  if ((event.status as string) === 'cancelled') return 'cancelled';
  const start = new Date(event.startAt).getTime();
  if (Number.isFinite(start) && start <= now) return 'started';
  return null;
}

type HoldErrorState =
  | { kind: 'conflict'; message: string }
  | { kind: 'limit'; retryAfterSeconds?: number }
  | { kind: 'validation'; message: string }
  | { kind: 'network' }
  | { kind: 'generic'; message: string };

function isNotFoundError(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.code === 'NOT_FOUND');
}

function formatEventDuration(startAt: string, endAt: string): string {
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '—';
  const totalMinutes = Math.round((end - start) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) {
    return `${toPersianDigits(hours)} ساعت و ${toPersianDigits(minutes)} دقیقه`;
  }
  if (hours > 0) return `${toPersianDigits(hours)} ساعت`;
  return `${toPersianDigits(minutes)} دقیقه`;
}

function EventDetailLoading() {
  return (
    <div className="container" data-page="event-detail">
      <div role="status" aria-busy="true" aria-live="polite">
        <h1 className="sr-only">{EVENT_DETAIL_TITLE}</h1>
        <span className="sr-only">{EVENT_DETAIL_LOADING_TEXT}</span>
        {/* The skeleton mirrors the loaded page's block sequence and heights (back link,
            playbill, seat + about panels, selection panel) so the header, footer and
            panels keep their position when the event arrives (CLS / R56). */}
        <div className="back-link event-skeleton__back" aria-hidden="true">
          <Skeleton variant="text-short" />
        </div>
        <div className="playbill playbill--skeleton" aria-hidden="true">
          <Skeleton variant="text-short" className="event-skeleton__cat" />
          <Skeleton variant="title" className="event-skeleton__title" />
          <Skeleton variant="text" className="event-skeleton__title-line" />
          <Skeleton variant="text-short" className="event-skeleton__date" />
          <Skeleton variant="text-short" className="event-skeleton__meta" />
          <Skeleton variant="text" className="event-skeleton__foot" />
        </div>
        <div className="event-layout event-layout--skeleton" aria-hidden="true">
          <div className="event-layout__main">
            <section className="panel event-skeleton__seats">
              <Skeleton variant="title" className="event-skeleton__panel-title" />
              <div className="skeleton-seat-grid">
                {[0, 1, 2].map((row) => (
                  <div className="skeleton-seat-row" key={row}>
                    {[0, 1, 2, 3, 4, 5].map((seat) => (
                      <span className="skeleton-seat" key={seat} />
                    ))}
                  </div>
                ))}
              </div>
            </section>
            <section className="panel event-skeleton__about">
              <Skeleton variant="title" className="event-skeleton__panel-title" />
              <Skeleton variant="text" />
              <Skeleton variant="text-short" />
            </section>
          </div>
          <aside className="selection-panel event-skeleton__selection">
            <Skeleton variant="title" />
            <Skeleton variant="text" />
            <Skeleton variant="text-short" />
            <Skeleton variant="block" className="event-skeleton__cta" />
          </aside>
        </div>
      </div>
    </div>
  );
}

function EventNotFound() {
  return (
    <div className="container" data-page="event-detail">
      <StateView
        status="empty"
        titleAs="h1"
        title={EVENT_NOT_FOUND_TITLE}
        description="رویدادی با این نشانی پیدا نشد. ممکن است حذف شده باشد یا نشانی آن اشتباه باشد."
      >
        <LinkButton to="/" variant="primary">
          رفتن به رویدادها
        </LinkButton>
      </StateView>
    </div>
  );
}

function EventLoadError({ error, onRetry }: { error: ApiError | null; onRetry: () => void }) {
  return (
    <div className="container" data-page="event-detail">
      <h1 className="sr-only">{EVENT_DETAIL_TITLE}</h1>
      <StateView
        status="error"
        title={EVENT_LOAD_ERROR_TITLE}
        description={
          isNetworkError(error)
            ? NETWORK_ERROR_MESSAGE
            : 'جزئیات رویداد دریافت نشد. دوباره تلاش کنید.'
        }
        onRetry={onRetry}
      />
    </div>
  );
}

function HoldErrorAlert({
  error,
  onRetry,
  retrying,
}: {
  error: HoldErrorState;
  onRetry: () => void;
  retrying: boolean;
}) {
  if (error.kind === 'limit') {
    const hint = holdLimitRetryHint(error.retryAfterSeconds);
    return (
      <Alert variant="warning" title="محدودیت رزرو هم‌زمان" className="selection-panel__alert">
        <p>{HOLD_LIMIT_BASE_MESSAGE}</p>
        {hint ? <p>{hint}</p> : null}
      </Alert>
    );
  }
  if (error.kind === 'network') {
    return (
      <Alert variant="error" title="خطای اتصال" className="selection-panel__alert">
        <p>{NETWORK_ERROR_MESSAGE}</p>
        <Button variant="secondary" size="sm" onClick={onRetry} disabled={retrying}>
          تلاش دوباره
        </Button>
      </Alert>
    );
  }
  const title =
    error.kind === 'conflict'
      ? 'صندلی انتخاب‌شده در دسترس نیست'
      : error.kind === 'validation'
        ? 'انتخاب صندلی معتبر نیست'
        : 'رزرو صندلی انجام نشد';
  return (
    <Alert variant="error" title={title} className="selection-panel__alert">
      <p>{error.message}</p>
    </Alert>
  );
}

function EventDetailContent({ event, eventId }: { event: EventDetail; eventId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const meQuery = useMe();

  // Same cache entry as the parent observer: used for manual/background refresh state.
  const eventQuery = useQuery<EventDetail, ApiError>({
    queryKey: queryKeys.events.detail(eventId),
    queryFn: ({ signal }) => fetchEvent(eventId, signal),
  });

  // Already-cancelled / already-started events arrive closed; a closed event never restores
  // a seat selection from the URL.
  const closedFromEvent = closedReasonForEvent(event);

  // Pre-seed the selection from `?seats=id1,id2` once per mounted event (the parent keys this
  // component by event id, so navigating to another event remounts with fresh state).
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    closedFromEvent
      ? []
      : restoreSelection(parseSeatsParam(searchParams.get('seats')), event.seats),
  );
  const [closedReason, setClosedReason] = useState<ClosedReason>(() => closedFromEvent);
  const [holdError, setHoldError] = useState<HoldErrorState | null>(null);

  // A refresh can reveal a newly cancelled or started event; close and clear the selection.
  useEffect(() => {
    if (!closedFromEvent) return;
    setClosedReason((prev) => (prev === closedFromEvent ? prev : closedFromEvent));
    setSelectedIds([]);
  }, [closedFromEvent]);

  // Keep the selection valid when the seat map refreshes (a seat may have been taken/removed).
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.length === 0) return prev;
      const available = new Set(
        event.seats.filter((seat) => seat.status === 'available').map((seat) => seat.id),
      );
      const next = prev.filter((seatId) => available.has(seatId));
      return next.length === prev.length ? prev : next;
    });
  }, [event.seats]);

  // Mirror the selection into the URL so login redirects and reloads can restore it.
  useEffect(() => {
    const next = serializeSeatsParam(selectedIds);
    const current = searchParams.get('seats') || null;
    if (current === next) return;
    const params = new URLSearchParams(searchParams);
    if (next) params.set('seats', next);
    else params.delete('seats');
    setSearchParams(params, { replace: true });
  }, [selectedIds, searchParams, setSearchParams]);

  const seatById = useMemo(() => {
    const map = new Map<string, Seat>();
    for (const seat of event.seats) map.set(seat.id, seat);
    return map;
  }, [event.seats]);

  const selectedSeats = useMemo(
    () =>
      selectedIds
        .map((seatId) => seatById.get(seatId))
        .filter((seat): seat is Seat => seat !== undefined),
    [selectedIds, seatById],
  );

  const availableCount = useMemo(
    () => event.seats.filter((seat) => seat.status === 'available').length,
    [event.seats],
  );

  const effectiveClosed: ClosedReason = closedReason ?? closedFromEvent;
  const closed = effectiveClosed !== null;

  const handleHoldError = (error: ApiError, variables: HoldCreateRequest) => {
    if (isUnauthorizedError(error)) {
      setHoldError(null);
      navigate(buildLoginPathForEvent(eventId, variables.seatIds), { replace: true });
      return;
    }
    if (isNetworkError(error)) {
      setHoldError({ kind: 'network' });
      return;
    }
    const retryAfter = error.retryAfterSeconds ?? error.details?.retryAfterSeconds;
    switch (error.code) {
      case 'SEAT_UNAVAILABLE': {
        // Flow 01: name the taken seats, refresh the map and clear the whole selection so
        // the student re-picks against the fresh map.
        const conflicts = error.details?.conflicts ?? [];
        setSelectedIds([]);
        setHoldError({ kind: 'conflict', message: seatUnavailableMessage(conflicts) });
        void eventQuery.refetch();
        return;
      }
      case 'EVENT_CANCELLED':
        setClosedReason('cancelled');
        setHoldError(null);
        setSelectedIds([]);
        return;
      case 'EVENT_STARTED':
        setClosedReason('started');
        setHoldError(null);
        setSelectedIds([]);
        return;
      case 'HOLD_LIMIT':
        setHoldError({ kind: 'limit', retryAfterSeconds: retryAfter });
        return;
      case 'SEAT_NOT_IN_EVENT':
        setHoldError({
          kind: 'validation',
          message: error.message || ERROR_MESSAGES.SEAT_NOT_IN_EVENT,
        });
        void eventQuery.refetch();
        return;
      default:
        break;
    }
    if (isValidationError(error)) {
      setHoldError({
        kind: 'validation',
        message: error.message || ERROR_MESSAGES.VALIDATION_FAILED,
      });
      void eventQuery.refetch();
      return;
    }
    setHoldError({
      kind: 'generic',
      message: error.message || 'رزرو صندلی انجام نشد. دوباره تلاش کنید.',
    });
  };

  const holdMutation = useMutation<Hold, ApiError, HoldCreateRequest>({
    mutationFn: (body) => createHold(body),
    onSuccess: (hold) => {
      queryClient.setQueryData(queryKeys.holds.detail(hold.id), hold);
      navigate(`/checkout/${encodeURIComponent(hold.id)}`);
    },
    onError: (error, variables) => handleHoldError(error, variables),
  });

  const booking = holdMutation.isPending;

  const handleToggle = (seat: SeatMapSeat) => {
    if (closed || booking) return;
    setHoldError(null);
    const result = toggleSeatSelection(selectedIds, seat);
    // SeatMap disables unselected seats at the cap, so only added/removed reach here; the
    // cap message is rendered inline below the map whenever the cap is reached.
    if (result.kind === 'added' || result.kind === 'removed') {
      setSelectedIds(result.selectedIds);
    }
  };

  const handleRemove = (seatId: string) => {
    if (booking) return;
    setHoldError(null);
    setSelectedIds((prev) => prev.filter((id) => id !== seatId));
  };

  const submitHold = () => {
    setHoldError(null);
    holdMutation.mutate({ eventId, seatIds: selectedIds });
  };

  const handleHoldClick = async () => {
    if (booking || closed || selectedIds.length === 0) return;
    setHoldError(null);
    let user = meQuery.data;
    if (!user && meQuery.isPending) {
      const result = await meQuery.refetch();
      user = result.data;
    }
    if (!user) {
      navigate(buildLoginPathForEvent(eventId, selectedIds));
      return;
    }
    holdMutation.mutate({ eventId, seatIds: selectedIds });
  };

  const retryHold = () => {
    if (booking || closed || selectedIds.length === 0) return;
    submitHold();
  };

  const capReached = selectedSeats.length >= MAX_SELECTABLE_SEATS;
  const totalToman = selectionTotalToman(event.priceToman, selectedSeats.length);

  const holdButtonLabel = booking
    ? HOLD_BUTTON_BUSY_LABEL
    : closed
      ? HOLD_BUTTON_CLOSED_LABEL
      : selectedSeats.length === 0
        ? HOLD_BUTTON_EMPTY_LABEL
        : HOLD_BUTTON_LABEL;

  const refreshMap = () => {
    void eventQuery.refetch();
  };

  const descriptionParagraphs = event.description
    .split(/\n+/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  return (
    <div className="container" data-page="event-detail">
      <Link to="/" className="back-link">
        <ChevronEndIcon className="icon icon--sm" />
        بازگشت به رویدادها
      </Link>

      <section className="playbill" aria-labelledby="event-title">
        <span className="playbill__cat">
          {toPersianDigits(event.rows)} ردیف · {toPersianDigits(event.seatsPerRow)} صندلی در هر ردیف
        </span>
        <div className="playbill__grid">
          <div>
            <h1 className="playbill__title" id="event-title">
              {event.title}
            </h1>
            <p className="playbill__date">
              <CalendarIcon className="icon icon--sm" />
              {formatJalaliDateTime(event.startAt)}
            </p>
          </div>
          <dl className="playbill__meta">
            <div>
              <dt>محل برگزاری</dt>
              <dd>{event.venue}</dd>
            </div>
            <div>
              <dt>مدت</dt>
              <dd>{formatEventDuration(event.startAt, event.endAt)}</dd>
            </div>
            <div>
              <dt>پایان</dt>
              <dd>{formatJalaliTime(event.endAt)}</dd>
            </div>
          </dl>
        </div>
        <div className="playbill__foot">
          <p className="playbill__price">
            <small>هر صندلی</small>
            {event.priceToman === 0 ? 'رایگان' : formatToman(event.priceToman)}
          </p>
          <p className="playbill__left">
            <b>{formatNumber(availableCount)}</b> صندلی آزاد از {formatNumber(event.seats.length)}{' '}
            صندلی
          </p>
        </div>
      </section>

      <div className="event-layout">
        <div className="event-layout__main">
          <section className="panel" aria-labelledby="seat-title">
            <div className="panel__head">
              <h2 id="seat-title">انتخاب صندلی</h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={refreshMap}
                disabled={eventQuery.isFetching}
              >
                <RefreshIcon className="icon icon--sm" />
                {REFRESH_MAP_LABEL}
              </Button>
            </div>

            {effectiveClosed === 'cancelled' ? (
              <Alert variant="warning" title={EVENT_CANCELLED_NOTICE} className="seat-panel__alert">
                امکان انتخاب صندلی و رزرو برای این رویداد وجود ندارد.
              </Alert>
            ) : null}
            {effectiveClosed === 'started' ? (
              <Alert variant="warning" title={EVENT_STARTED_NOTICE} className="seat-panel__alert">
                امکان رزرو صندلی برای رویدادهای آغازشده وجود ندارد.
              </Alert>
            ) : null}

            {eventQuery.isError ? (
              <Alert variant="error" title="به‌روزرسانی نقشه ناموفق بود" className="seat-panel__alert">
                <p>
                  {isNetworkError(eventQuery.error)
                    ? NETWORK_ERROR_MESSAGE
                    : 'آخرین نقشه صندلی نمایش داده می‌شود. دوباره تلاش کنید.'}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={refreshMap}
                  disabled={eventQuery.isFetching}
                >
                  تلاش دوباره
                </Button>
              </Alert>
            ) : null}

            {eventQuery.isFetching && !booking ? (
              <p className="map-updating" role="status">
                در حال به‌روزرسانی نقشه…
              </p>
            ) : null}

            {event.seats.length === 0 ? (
              <p className="seat-empty">{EMPTY_SEATS_MESSAGE}</p>
            ) : (
              <SeatMap
                seats={event.seats}
                selectedIds={selectedIds}
                onToggle={handleToggle}
                maxSelectable={MAX_SELECTABLE_SEATS}
                disabled={closed || booking}
                busy={booking}
                legend
              />
            )}

            {capReached ? (
              <p className="seat-cap" role="status">
                {SEAT_CAP_MESSAGE}
              </p>
            ) : null}
          </section>

          <section className="panel" aria-labelledby="about-title">
            <div className="panel__head">
              <h2 id="about-title">درباره رویداد</h2>
            </div>
            <div className="prose">
              {descriptionParagraphs.length > 0 ? (
                descriptionParagraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)
              ) : (
                <p>توضیحی برای این رویداد ثبت نشده است.</p>
              )}
            </div>
          </section>
        </div>

        <aside className="selection-panel" aria-labelledby="selection-title">
          <h2 id="selection-title">صندلی‌های شما</h2>
          <p className="selection-panel__hint">
            تا {toPersianDigits(MAX_SELECTABLE_SEATS)} صندلی انتخاب کنید. پس از «نگه‌داشتن»،
            صندلی‌ها ۱۰ دقیقه برای شما رزرو می‌شوند.
          </p>

          <div className="picked">
            {selectedSeats.length === 0 ? (
              <p className="picked__empty">{EMPTY_SELECTION_MESSAGE}</p>
            ) : (
              <ul className="picked__list" aria-label="صندلی‌های انتخاب‌شده">
                {selectedSeats.map((seat) => {
                  const label = formatSeatLabel(seat.rowLabel, seat.seatNumber);
                  return (
                    <li className="picked__item" key={seat.id}>
                      <span>{label}</span>
                      <button
                        type="button"
                        className="picked__remove"
                        aria-label={`حذف ${label}`}
                        onClick={() => handleRemove(seat.id)}
                        disabled={booking || closed}
                      >
                        <CloseIcon className="icon icon--sm" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {selectedSeats.length > 0 ? (
            <div className="sum-row sum-row--total">
              <span>جمع ({formatNumber(selectedSeats.length)} صندلی)</span>
              <b>{event.priceToman === 0 ? 'رایگان' : formatToman(totalToman)}</b>
            </div>
          ) : null}

          <Button
            variant="primary"
            size="lg"
            block
            loading={booking}
            disabled={booking || closed || selectedSeats.length === 0}
            onClick={() => void handleHoldClick()}
          >
            {holdButtonLabel}
          </Button>

          {holdError ? (
            <HoldErrorAlert error={holdError} onRetry={retryHold} retrying={booking} />
          ) : null}

          <p className="selection-panel__note">
            <LockIcon className="icon" />
            پرداخت در درگاه شبیه‌سازی‌شده انجام می‌شود و هیچ مبلغ واقعی کم نمی‌شود.
          </p>
        </aside>
      </div>
    </div>
  );
}

export default function EventDetailPage() {
  const { id } = useParams<{ id: string }>();
  const eventId = id ?? '';

  const eventQuery = useQuery<EventDetail, ApiError>({
    queryKey: queryKeys.events.detail(eventId),
    queryFn: ({ signal }) => fetchEvent(eventId, signal),
    enabled: Boolean(eventId),
  });
  const { refetch } = eventQuery;

  // Seat availability changes as other students hold/buy seats: refresh on focus / tab return.
  useEffect(() => {
    if (!eventId) return;
    const handleFocus = () => {
      void refetch();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refetch();
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [eventId, refetch]);

  if (eventQuery.data) {
    return <EventDetailContent key={eventQuery.data.id} event={eventQuery.data} eventId={eventId} />;
  }
  if (eventQuery.isError) {
    if (isNotFoundError(eventQuery.error)) return <EventNotFound />;
    return <EventLoadError error={eventQuery.error} onRetry={() => void refetch()} />;
  }
  return <EventDetailLoading />;
}
