// Discovery page (/) — URL-driven search + Jalali date range over the ruled programme list.
// R10 (list), R11 (filters), R14 (pagination), R50 (Persian digits), R51 (Jalali dates),
// R56 (loading / empty / error states with retry).
//
// The h1 «رویدادهای پیشِ رو» is persistent above every state (loading, error, empty, list).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';

import { isNetworkError } from '../../api/client';
import { fetchEvents, queryKeys } from '../../api/queries';
import type { EventSummary } from '../../api/types.gen';
import { StateView } from '../../components/StateView';
import { Alert, Button, Field, Input, LinkButton, Skeleton } from '../../components/ui';
import { focusById } from '../../lib/a11y';
import {
  formatJalaliDateTime,
  formatJalaliTime,
  formatNumber,
  formatToman,
  toJalaliParts,
  toPersianDigits,
} from '../../lib/format';

import {
  buildEventsListParams,
  buildFilterSearchParams,
  hasActiveFilters,
  readEventsUrlState,
  validateDateInput,
  validateFilterInput,
} from './filterParams';
import type { FilterFieldErrors } from './filterParams';
import { CalendarIcon, ChevronStartIcon, ClockIcon, PinIcon } from './icons';
import './events.css';

export const EVENTS_PAGE_TITLE = 'رویدادهای پیشِ رو';
export const EVENTS_LOADING_TEXT = 'در حال بارگذاری رویدادها…';
export const EVENTS_ERROR_TITLE = 'رویدادها بارگذاری نشد';
export const EVENTS_EMPTY_FILTERED_TITLE = 'رویدادی پیدا نشد';
export const EVENTS_EMPTY_TITLE = 'فعلاً رویدادی ثبت نشده است';
export const CLEAR_FILTERS_LABEL = 'پاک کردن فیلترها';
export const EVENTS_FEATURED_LABEL = 'رویداد ویژه';
export const EVENTS_FEATURED_CTA = 'دیدن جزئیات و انتخاب صندلی';

function FilterSkeleton() {
  return (
    <div
      className="state-view state-view--loading"
      role="status"
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">{EVENTS_LOADING_TEXT}</span>
      {[0, 1, 2].map((index) => (
        <div className="skeleton-row" key={index} aria-hidden="true">
          <Skeleton variant="block" className="events-skeleton__date" />
          <Skeleton variant="title" />
          <Skeleton variant="text-short" />
        </div>
      ))}
    </div>
  );
}

// Loading placeholder for the featured playbill (CLS / R56). It occupies the same slot and
// footprint as `FeaturedPlaybill` above the section heading, so when the first page arrives
// the heading and list below keep their position instead of jumping.
function FeaturedPlaybillSkeleton() {
  return (
    <section className="featured featured--skeleton" aria-hidden="true">
      <div className="playbill featured-skeleton">
        <Skeleton variant="text-short" className="featured-skeleton__cat" />
        <Skeleton variant="title" className="featured-skeleton__title" />
        <Skeleton variant="text" className="featured-skeleton__date" />
        <Skeleton variant="text-short" className="featured-skeleton__meta" />
        <Skeleton variant="text" className="featured-skeleton__foot" />
      </div>
    </section>
  );
}

function EventRow({ event }: { event: EventSummary }) {
  const parts = toJalaliParts(event.startAt);
  const priceText = event.priceToman > 0 ? formatToman(event.priceToman) : 'رایگان';
  const seatCount = event.availableSeats;
  const hasSeatCount = typeof seatCount === 'number' && Number.isFinite(seatCount);
  const soldOut = hasSeatCount && seatCount === 0;

  return (
    <div className="ruled-list__row" role="listitem">
      <Link className="ruled-list__link" to={`/events/${encodeURIComponent(event.id)}`}>
        <span className="date-index" aria-hidden="true">
          {parts ? (
            <>
              <span className="date-index__day">{toPersianDigits(parts.day)}</span>
              <span className="date-index__month">{parts.monthName}</span>
              <span className="date-index__weekday">{parts.weekdayName}</span>
            </>
          ) : (
            <span className="date-index__day">—</span>
          )}
        </span>

        <div className="ruled-list__body">
          <h2 className="ruled-list__title">{event.title}</h2>
          <div className="ruled-list__meta">
            <span className="ruled-list__meta-item">
              <PinIcon className="icon icon--sm" />
              {event.venue}
            </span>
            <span className="ruled-list__meta-item">
              <ClockIcon className="icon icon--sm" />
              {formatJalaliDateTime(event.startAt)}
            </span>
          </div>
        </div>

        <div className="ruled-list__side">
          <span className="ruled-list__price">{priceText}</span>
          {hasSeatCount ? (
            soldOut ? (
              <span className="ruled-list__seats ruled-list__seats--full">ظرفیت تکمیل شد</span>
            ) : (
              <span className="ruled-list__seats">
                {formatNumber(seatCount)} صندلی موجود
              </span>
            )
          ) : (
            <span
              className="ruled-list__seats ruled-list__seats--unknown"
              aria-label="تعداد صندلی موجود نامشخص است"
            >
              —
            </span>
          )}
        </div>

        <ChevronStartIcon className="icon ruled-list__chev" />
      </Link>
    </div>
  );
}

// Art direction §4: the first programme entry of the unfiltered first page is promoted to the
// lapis featured playbill above the ruled list. Filters or later pages show the plain list.
function FeaturedPlaybill({ event }: { event: EventSummary }) {
  const href = `/events/${encodeURIComponent(event.id)}`;
  const seatCount = event.availableSeats;
  const hasSeatCount = typeof seatCount === 'number' && Number.isFinite(seatCount);
  const soldOut = hasSeatCount && seatCount === 0;
  const totalSeats =
    typeof event.totalSeats === 'number' && Number.isFinite(event.totalSeats)
      ? event.totalSeats
      : null;

  return (
    <section className="featured" aria-labelledby="featured-title">
      <h2 id="featured-title" className="sr-only">
        {EVENTS_FEATURED_LABEL}
      </h2>
      <article className="playbill">
        <span className="playbill__cat">{EVENTS_FEATURED_LABEL}</span>
        <div className="playbill__grid">
          <div>
            <h3 className="playbill__title">
              <Link className="playbill__title-link" to={href}>
                {event.title}
              </Link>
            </h3>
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
              <dt>پایان</dt>
              <dd>{formatJalaliTime(event.endAt)}</dd>
            </div>
          </dl>
        </div>
        <div className="playbill__foot">
          <p className="playbill__left">
            {hasSeatCount ? (
              soldOut ? (
                'ظرفیت تکمیل شد'
              ) : (
                <>
                  <b>{formatNumber(seatCount)}</b>
                  {totalSeats !== null
                    ? ` صندلی آزاد از ${formatNumber(totalSeats)} صندلی`
                    : ' صندلی آزاد'}
                </>
              )
            ) : (
              'تعداد صندلی موجود نامشخص است'
            )}
          </p>
          <p className="playbill__price">
            {event.priceToman > 0 ? (
              <>
                <small>هر صندلی</small>
                {formatToman(event.priceToman)}
              </>
            ) : (
              'رایگان'
            )}
          </p>
          <LinkButton variant="secondary" size="sm" to={href}>
            {EVENTS_FEATURED_CTA}
          </LinkButton>
        </div>
      </article>
    </section>
  );
}

export default function EventsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlState = useMemo(() => readEventsUrlState(searchParams), [searchParams]);
  const listParams = useMemo(() => buildEventsListParams(urlState), [urlState]);

  const [qInput, setQInput] = useState(urlState.q);
  const [fromInput, setFromInput] = useState(urlState.from);
  const [toInput, setToInput] = useState(urlState.to);
  const [fieldErrors, setFieldErrors] = useState<FilterFieldErrors>({});
  const focusErrorRef = useRef(false);

  // Keep the form in sync with the URL (submit normalises, clear resets, back/forward navigates).
  useEffect(() => {
    setQInput(urlState.q);
    setFromInput(urlState.from);
    setToInput(urlState.to);
    setFieldErrors({});
  }, [urlState.q, urlState.from, urlState.to]);

  // On a failed submit, move focus to the first invalid filter field.
  useEffect(() => {
    if (!focusErrorRef.current) return;
    focusErrorRef.current = false;
    const firstId = fieldErrors.q ? 'filter-q' : fieldErrors.from ? 'filter-from' : fieldErrors.to ? 'filter-to' : null;
    if (firstId) focusById(firstId);
  }, [fieldErrors]);

  const eventsQuery = useQuery({
    queryKey: queryKeys.events.list(listParams),
    queryFn: ({ signal }) => fetchEvents(listParams, signal),
    placeholderData: keepPreviousData,
  });

  const hasFilters = hasActiveFilters(urlState);

  const clearFilters = () => {
    setFieldErrors({});
    setQInput('');
    setFromInput('');
    setToInput('');
    if (searchParams.toString() !== '') setSearchParams(new URLSearchParams());
  };

  const handleSubmit = (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    const validated = validateFilterInput({ q: qInput, from: fromInput, to: toInput });
    if (validated.errors.q || validated.errors.from || validated.errors.to) {
      focusErrorRef.current = true;
      setFieldErrors(validated.errors);
      return;
    }
    setFieldErrors({});
    const next = buildFilterSearchParams(validated);
    if (next.toString() !== searchParams.toString()) setSearchParams(next);
  };

  const validateDateOnBlur = (field: 'from' | 'to', value: string) => {
    const result = validateDateInput(value, field);
    setFieldErrors((previous) => {
      const next = { ...previous };
      if (result.error) next[field] = result.error;
      else delete next[field];
      return next;
    });
  };

  const goToPage = (page: number) => {
    const next = new URLSearchParams(searchParams);
    if (page <= 1) next.delete('page');
    else next.set('page', String(page));
    setSearchParams(next);
  };

  const data = eventsQuery.data;
  const items = data?.items ?? [];
  const total = data?.meta.total ?? 0;
  const totalPages = Math.max(1, data?.meta.totalPages ?? 1);
  const currentPage = data?.meta.page ?? urlState.page;
  const isInitialLoading = eventsQuery.isPending;
  const isRefreshing = eventsQuery.isFetching && !eventsQuery.isPending;

  // The API echoes the requested page even when it is past the end. Clamp `?page=` to the last
  // real page (replace, no history entry) so an out-of-range URL never dead-ends on the
  // unfiltered-empty copy. When nothing is published at all, the empty state is correct.
  const pageOutOfRange = data !== undefined && total > 0 && urlState.page > totalPages;
  useEffect(() => {
    if (!pageOutOfRange) return;
    const next = new URLSearchParams(searchParams);
    if (totalPages <= 1) next.delete('page');
    else next.set('page', String(totalPages));
    setSearchParams(next, { replace: true });
  }, [pageOutOfRange, totalPages, searchParams, setSearchParams]);

  // Featured playbill: only the unfiltered first page, and only with real data for this query
  // (never a keepPreviousData placeholder from a different filter/page).
  const showFeatured =
    !eventsQuery.isError &&
    !eventsQuery.isPlaceholderData &&
    !pageOutOfRange &&
    !hasFilters &&
    urlState.page === 1 &&
    items.length > 0;
  const featuredEvent = showFeatured ? items[0] : undefined;
  const listItems = featuredEvent ? items.slice(1) : items;

  // While an out-of-range page is being replaced, or a clamp lands on an empty placeholder,
  // keep the skeleton up instead of flashing the empty state.
  const awaitingPage = pageOutOfRange || (isRefreshing && items.length === 0 && total > 0);

  let content;
  if (isInitialLoading || awaitingPage) {
    content = <FilterSkeleton />;
  } else if (eventsQuery.isError) {
    if (eventsQuery.error.status === 422) {
      content = (
        <div className="state-view state-view--error">
          <Alert variant="error" title="فیلترها معتبر نیستند">
            بازه تاریخ یا عبارت جستجو را بررسی کنید و دوباره امتحان کنید.
          </Alert>
          <div className="state-view__actions">
            <Button variant="secondary" onClick={clearFilters}>
              {CLEAR_FILTERS_LABEL}
            </Button>
          </div>
        </div>
      );
    } else {
      content = (
        <StateView
          status="error"
          title={EVENTS_ERROR_TITLE}
          description={
            isNetworkError(eventsQuery.error)
              ? 'اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.'
              : 'فهرست رویدادها دریافت نشد. دوباره تلاش کنید.'
          }
          onRetry={() => void eventsQuery.refetch()}
        />
      );
    }
  } else if (items.length === 0) {
    content = hasFilters ? (
      <StateView
        status="empty"
        title={EVENTS_EMPTY_FILTERED_TITLE}
        description="عبارت دیگری امتحان کنید یا فیلترها را پاک کنید تا همه رویدادها را ببینید."
      >
        <Button variant="secondary" onClick={clearFilters}>
          {CLEAR_FILTERS_LABEL}
        </Button>
      </StateView>
    ) : (
      <StateView
        status="empty"
        title={EVENTS_EMPTY_TITLE}
        description="به‌زودی همایش‌ها و کارگاه‌های ترم جدید اینجا می‌آید."
      >
        <Button variant="secondary" onClick={() => void eventsQuery.refetch()}>
          بررسی دوباره
        </Button>
      </StateView>
    );
  } else {
    content = (
      <>
        {listItems.length > 0 ? (
          <div
            className="ruled-list"
            role="list"
            aria-label="فهرست رویدادها"
            aria-busy={isRefreshing ? 'true' : undefined}
          >
            {listItems.map((event) => (
              <EventRow key={event.id} event={event} />
            ))}
          </div>
        ) : null}
        {isRefreshing ? (
          <p className="events-updating" role="status">
            در حال به‌روزرسانی فهرست…
          </p>
        ) : null}
        {totalPages > 1 ? (
          <nav className="pagination" aria-label="صفحه‌بندی رویدادها">
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
            >
              صفحه قبل
            </Button>
            <span className="pagination__status" aria-live="polite">
              صفحه {toPersianDigits(currentPage)} از {toPersianDigits(totalPages)}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
            >
              صفحه بعد
            </Button>
          </nav>
        ) : null}
      </>
    );
  }

  return (
    <div className="container" data-page="events">
      <div className="page-head">
        <div className="page-head__row">
          <div>
            <h1 className="page-title">{EVENTS_PAGE_TITLE}</h1>
            <p className="page-lede">
              همایش‌ها، کارگاه‌ها و جشنواره‌های این ترم دانشگاه را ببینید، صندلی شماره‌دار انتخاب کنید و
              بلیت بگیرید.
            </p>
          </div>
        </div>
      </div>

      <div className="discovery">
        <details className="filter-panel" open>
          <summary>
            جستجو و فیلتر
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <form
            className="filter-panel__form"
            role="search"
            aria-label="جستجوی رویدادها"
            noValidate
            onSubmit={handleSubmit}
          >
            <div className="filter-group">
              <Field label="جستجوی رویداد" id="filter-q" error={fieldErrors.q}>
                <Input
                  type="search"
                  name="q"
                  placeholder="مثلاً هوش مصنوعی یا تالار"
                  autoComplete="off"
                  maxLength={120}
                  value={qInput}
                  onChange={(changeEvent) => {
                    setQInput(changeEvent.target.value);
                    if (fieldErrors.q) setFieldErrors((previous) => ({ ...previous, q: undefined }));
                  }}
                />
              </Field>
            </div>

            <div className="filter-group">
              <span className="filter-group__label" id="filter-date-label">
                بازه تاریخ (شمسی)
              </span>
              <div className="filter-range" role="group" aria-labelledby="filter-date-label">
                <Field label="از تاریخ" id="filter-from" error={fieldErrors.from}>
                  <Input
                    className="filter-date"
                    type="text"
                    name="from"
                    dir="ltr"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="۱۴۰۵/۱۰/۱۲"
                    value={fromInput}
                    onChange={(changeEvent) => {
                      setFromInput(changeEvent.target.value);
                      if (fieldErrors.from) setFieldErrors((previous) => ({ ...previous, from: undefined }));
                    }}
                    onBlur={(blurEvent) => validateDateOnBlur('from', blurEvent.target.value)}
                  />
                </Field>
                <Field label="تا تاریخ" id="filter-to" error={fieldErrors.to}>
                  <Input
                    className="filter-date"
                    type="text"
                    name="to"
                    dir="ltr"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="۱۴۰۵/۱۰/۱۲"
                    value={toInput}
                    onChange={(changeEvent) => {
                      setToInput(changeEvent.target.value);
                      if (fieldErrors.to) setFieldErrors((previous) => ({ ...previous, to: undefined }));
                    }}
                    onBlur={(blurEvent) => validateDateOnBlur('to', blurEvent.target.value)}
                  />
                </Field>
              </div>
              <p className="filter-note">
                تاریخ‌ها شمسی هستند و با اعداد فارسی یا انگلیسی پذیرفته می‌شوند.
              </p>
            </div>

            <div className="filter-group filter-actions">
              <Button type="submit" variant="primary" size="sm" block>
                اعمال فیلترها
              </Button>
              <Button type="button" variant="secondary" size="sm" block onClick={clearFilters}>
                {CLEAR_FILTERS_LABEL}
              </Button>
            </div>
          </form>
        </details>

        <div
          className={
            isInitialLoading || awaitingPage ? 'discovery__main discovery__main--loading' : 'discovery__main'
          }
        >
          {featuredEvent ? (
            <FeaturedPlaybill event={featuredEvent} />
          ) : isInitialLoading || awaitingPage ? (
            <FeaturedPlaybillSkeleton />
          ) : null}
          <div className="section-head">
            <h2>برنامه رویدادها</h2>
            <span className="section-head__count" aria-live="polite">
              {data && !eventsQuery.isError ? `${formatNumber(total)} رویداد` : ''}
            </span>
          </div>
          {content}
        </div>
      </div>
    </div>
  );
}
