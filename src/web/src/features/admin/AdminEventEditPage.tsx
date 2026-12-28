// Admin — edit event (/admin/events/:id/edit) — R39, R50, R51, R53, R56.
// There is no single-event admin GET, so the page finds the row in the paginated admin list
// (page size 50, walking meta.totalPages). The form is prefilled with Jalali date + Tehran time,
// sends only changed fields (EventUpdateRequest, addRows only when > 0), and mirrors the server's
// merge rules: end > start, published result needs a future start, appended rows keep total ≤ 500.
// Cancelled events render a read-only notice with the form disabled and a read-only status line
// («لغوشده») instead of the draft/published radios.
// The h1 «ویرایش رویداد» renders in every state (loading, error, not found, form).
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router';

import { MAX_ROWS, MAX_SEATS_PER_EVENT } from '@shared/constants';

import { isNetworkError } from '../../api/client';
import type { ApiError } from '../../api/client';
import { adminListEvents, adminUpdateEvent, queryKeys } from '../../api/queries';
import type { AdminEventRow, EventUpdateRequest } from '../../api/types.gen';
import { ErrorSummary, ERROR_SUMMARY_ID } from '../../components/ErrorSummary';
import { StateView } from '../../components/StateView';
import { Button, Field, Input, LinkButton } from '../../components/ui';
import { focusById } from '../../lib/a11y';
import { formatToman } from '../../lib/format';
import { AdminAlert } from './AdminAlert';
import { AdminNav } from './AdminNav';
import { SeatStats } from './AdminSeatStats';
import { EventDetailsFields } from './EventDetailsFields';
import {
  EVENT_ERROR_MESSAGES,
  EVENT_FIELD_IDS,
  baselineEditValues,
  buildEditPatch,
  formatLayoutFormula,
  mapServerFieldErrors,
  toSummaryErrors,
} from './eventForm';
import type {
  EventDetailsField,
  EventEditValues,
  EventFormErrors,
} from './eventForm';
import {
  ADMIN_BACK_TO_EVENTS,
  ADMIN_EDIT_EVENT_LEDE,
  ADMIN_EDIT_EVENT_TITLE,
  ADMIN_NETWORK_MESSAGE,
  CANCELLED_EVENT_NOTE,
  CANCELLED_EVENT_TITLE,
  CANCELLED_STATUS_LOCKED_NOTE,
  EDIT_NETWORK_ERROR_TITLE,
  EDIT_PRICE_NOTE,
  EVENT_CANCELLED_MESSAGE,
  EVENT_CANCELLED_TITLE,
  EVENT_FIELD_HINTS,
  EVENT_FIELD_LABELS,
  EVENT_FORM_SECTION_SEATS,
  EVENT_FORM_TEXT,
  EVENT_LOADING_TEXT,
  EVENT_LOAD_ERROR_FALLBACK,
  EVENT_LOAD_ERROR_TITLE,
  EVENT_NOT_FOUND_ALERT_MESSAGE,
  EVENT_NOT_FOUND_ALERT_TITLE,
  EVENT_NOT_FOUND_LEDE,
  EVENT_NOT_FOUND_TITLE,
  EVENT_STATUS_LABELS,
  LAYOUT_READONLY_NOTE,
  LAYOUT_READONLY_TITLE,
  REVENUE_NOTE,
  SEAT_IN_USE_MESSAGE,
  SEAT_IN_USE_TITLE,
} from './labels';
import { parseIntegerInput } from './schedule';
import { ADMIN_LOOKUP_PAGE_SIZE } from './urlState';
import './admin.css';

export { ADMIN_EDIT_EVENT_TITLE };

/** Safety cap for the list walk (200 pages × 50 = 10 000 events). */
const MAX_LOOKUP_PAGES = 200;

async function findAdminEvent(
  id: string,
  signal?: AbortSignal,
): Promise<AdminEventRow | null> {
  let page = 1;
  let totalPages = 1;
  do {
    const response = await adminListEvents(
      { page, pageSize: ADMIN_LOOKUP_PAGE_SIZE },
      signal,
    );
    const found = response.items.find((item) => item.id === id);
    if (found) return found;
    totalPages = Math.min(Math.max(1, response.meta.totalPages), MAX_LOOKUP_PAGES);
    page += 1;
  } while (page <= totalPages);
  return null;
}

const CLEAR_ON_CHANGE: Record<keyof EventEditValues, Array<keyof EventFormErrors>> = {
  title: ['title'],
  description: ['description'],
  venue: ['venue'],
  startDate: ['startDate', 'startTime', 'endDate'],
  startTime: ['startDate', 'startTime', 'endDate'],
  endDate: ['endDate', 'endTime', 'startDate'],
  endTime: ['endDate', 'endTime', 'startDate'],
  priceToman: ['priceToman'],
  status: ['status', 'startDate'],
  addRows: ['addRows'],
};

function withoutErrors(
  errors: EventFormErrors,
  keys: ReadonlyArray<keyof EventFormErrors>,
): EventFormErrors {
  const next: EventFormErrors = { ...errors };
  for (const key of keys) delete next[key];
  return next;
}

/** True when any raw input differs from the loaded values (drives the submit button state). */
function hasRawChanges(values: EventEditValues, baseline: EventEditValues): boolean {
  return (Object.keys(baseline) as Array<keyof EventEditValues>).some(
    (key) => values[key] !== baseline[key],
  );
}

interface ServerAlert {
  title: string;
  message: string;
  showEventsLink: boolean;
}

function EditEventForm({ event }: { event: AdminEventRow }) {
  const queryClient = useQueryClient();
  const cancelled = event.status === 'cancelled';

  const [baseline, setBaseline] = useState<AdminEventRow>(event);
  const [values, setValues] = useState<EventEditValues>(() => baselineEditValues(event));
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [clientAttempted, setClientAttempted] = useState(false);
  const [serverAlert, setServerAlert] = useState<ServerAlert | null>(null);
  const [alertSignal, setAlertSignal] = useState(0);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [savedSignal, setSavedSignal] = useState(0);
  const [summarySignal, setSummarySignal] = useState(0);

  const summaryFocusedRef = useRef(0);
  useEffect(() => {
    if (summarySignal === 0 || summaryFocusedRef.current === summarySignal) return;
    summaryFocusedRef.current = summarySignal;
    focusById(ERROR_SUMMARY_ID);
  }, [summarySignal]);

  const updateMutation = useMutation<AdminEventRow, ApiError, EventUpdateRequest>({
    mutationFn: (patch) => adminUpdateEvent(event.id, patch),
    onSuccess: (updated) => {
      // Stay on the page with refreshed values: re-baseline from the server's response.
      queryClient.setQueryData(queryKeys.admin.event(updated.id), updated);
      setBaseline(updated);
      setValues(baselineEditValues(updated));
      setErrors({});
      setClientAttempted(false);
      setServerAlert(null);
      setSavedMessage(EVENT_FORM_TEXT.editSaved);
      setSavedSignal((n) => n + 1);
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.events.all() });
    },
    onError: (error) => {
      // 401/403 are handled globally (session-expired / forbidden redirect).
      if (error.status === 401 || error.status === 403) return;
      setSavedMessage(null);

      if (error.status === 409 && error.code === 'EVENT_CANCELLED') {
        setServerAlert({
          title: EVENT_CANCELLED_TITLE,
          message: EVENT_CANCELLED_MESSAGE,
          showEventsLink: true,
        });
        setAlertSignal((n) => n + 1);
        return;
      }
      if (error.status === 409 && error.code === 'SEAT_IN_USE') {
        setServerAlert({
          title: SEAT_IN_USE_TITLE,
          message: SEAT_IN_USE_MESSAGE,
          showEventsLink: false,
        });
        setAlertSignal((n) => n + 1);
        return;
      }
      if (error.status === 404) {
        setServerAlert({
          title: EVENT_NOT_FOUND_ALERT_TITLE,
          message: EVENT_NOT_FOUND_ALERT_MESSAGE,
          showEventsLink: true,
        });
        setAlertSignal((n) => n + 1);
        return;
      }
      if (error.status === 422) {
        const mapped = mapServerFieldErrors(error.fields ?? []);
        setClientAttempted(false);
        setErrors(mapped.errors);
        if (mapped.general.length > 0 || Object.keys(mapped.errors).length === 0) {
          setServerAlert({
            title: EVENT_FORM_TEXT.editErrorTitle,
            message: mapped.general.join(' ') || error.message || EVENT_FORM_TEXT.editErrorFallback,
            showEventsLink: false,
          });
          setAlertSignal((n) => n + 1);
        } else {
          setServerAlert(null);
          setSummarySignal((n) => n + 1);
        }
        return;
      }
      setServerAlert({
        title: isNetworkError(error) ? EDIT_NETWORK_ERROR_TITLE : EVENT_FORM_TEXT.editErrorTitle,
        message: isNetworkError(error)
          ? ADMIN_NETWORK_MESSAGE
          : error.status >= 500
            ? EVENT_FORM_TEXT.editErrorFallback
            : error.message || EVENT_FORM_TEXT.editErrorFallback,
        showEventsLink: false,
      });
      setAlertSignal((n) => n + 1);
    },
  });

  const submitting = updateMutation.isPending;
  const baselineValues = baselineEditValues(baseline);
  // Save is possible once the raw inputs differ AND that difference produces a patch or an error.
  // (Typing «۰» in addRows or adding whitespace that trims away is not a change; a pre-existing
  // baseline violation on an untouched past published event does not enable the button either.)
  const liveResult = buildEditPatch(values, baseline, Date.now());
  const changed =
    hasRawChanges(values, baselineValues) &&
    (Object.keys(liveResult.patch).length > 0 || Object.keys(liveResult.errors).length > 0);
  const summaryErrors = toSummaryErrors(errors);

  const handleChange = (field: EventDetailsField | 'addRows', value: string) => {
    const next = { ...values, [field]: value } as EventEditValues;
    setValues(next);
    if (savedMessage) setSavedMessage(null);
    if (serverAlert) setServerAlert(null);
    if (clientAttempted) {
      setErrors(buildEditPatch(next, baseline, Date.now()).errors);
    } else {
      setErrors((prev) => withoutErrors(prev, CLEAR_ON_CHANGE[field]));
    }
  };

  const handleSubmit = (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (submitting || cancelled) return;
    setSavedMessage(null);
    const result = buildEditPatch(values, baseline, Date.now());
    if (Object.keys(result.errors).length > 0) {
      setErrors(result.errors);
      setClientAttempted(true);
      setSummarySignal((n) => n + 1);
      return;
    }
    setErrors({});
    if (Object.keys(result.patch).length === 0) {
      setServerAlert({
        title: EVENT_FORM_TEXT.editErrorTitle,
        message: EVENT_ERROR_MESSAGES.emptyPatch,
        showEventsLink: false,
      });
      setAlertSignal((n) => n + 1);
      return;
    }
    updateMutation.mutate(result.patch);
  };

  // --- appended rows preview (always 0–500, merged total ≤ 500) ---------------------------
  const addRowsParsed = parseIntegerInput(values.addRows);
  const addRowsPositive = !cancelled && addRowsParsed !== null && addRowsParsed > 0;
  const mergedRows = addRowsPositive ? baseline.rows + (addRowsParsed as number) : baseline.rows;
  const mergedTotal = mergedRows * baseline.seatsPerRow;
  const mergedOutOfRange =
    addRowsPositive &&
    (mergedRows > MAX_ROWS ||
      mergedTotal > MAX_SEATS_PER_EVENT ||
      (addRowsParsed as number) > MAX_ROWS);

  return (
    <form
      className="admin-form-card"
      noValidate
      onSubmit={handleSubmit}
      aria-busy={submitting || undefined}
    >
      {cancelled ? (
        <AdminAlert variant="warning" title={CANCELLED_EVENT_TITLE}>
          {CANCELLED_EVENT_NOTE}
        </AdminAlert>
      ) : null}

      {savedMessage ? (
        <AdminAlert
          variant="success"
          title={savedMessage}
          role="status"
          focusSignal={savedSignal}
        >
          {EVENT_FORM_TEXT.editSavedHint}
        </AdminAlert>
      ) : null}

      {serverAlert ? (
        <AdminAlert
          variant="error"
          title={serverAlert.title}
          focusSignal={alertSignal}
        >
          <p>{serverAlert.message}</p>
          {serverAlert.showEventsLink ? (
            <p className="admin-alert-link">
              <LinkButton to="/admin/events" variant="secondary" size="sm">
                {ADMIN_BACK_TO_EVENTS}
              </LinkButton>
            </p>
          ) : null}
        </AdminAlert>
      ) : null}

      <ErrorSummary errors={summaryErrors} />

      <EventDetailsFields
        values={values}
        errors={errors}
        disabled={cancelled || submitting}
        priceNote={EDIT_PRICE_NOTE}
        statusLock={
          cancelled
            ? { label: EVENT_STATUS_LABELS.cancelled, note: CANCELLED_STATUS_LOCKED_NOTE }
            : undefined
        }
        onChange={(field, value) => handleChange(field, value)}
      />

      {/* Read-only current layout + append-only rows */}
      <fieldset className="fieldset admin-fieldset admin-layout-builder" disabled={cancelled || submitting}>
        <legend>{EVENT_FORM_SECTION_SEATS}</legend>

        <div className="admin-layout-card">
          <p className="admin-layout-card__title">{LAYOUT_READONLY_TITLE}</p>
          <p className="admin-layout-card__formula">
            {formatLayoutFormula(baseline.rows, baseline.seatsPerRow)}
          </p>
          <SeatStats event={baseline} />
          <p className="admin-layout-card__revenue">
            <span>{REVENUE_NOTE}:</span>{' '}
            <strong className="num">{formatToman(baseline.simulatedRevenueToman)}</strong>
          </p>
          <p className="admin-form-note">{LAYOUT_READONLY_NOTE}</p>
        </div>

        {cancelled ? null : (
          <div className="admin-add-rows">
            <Field
              label={EVENT_FIELD_LABELS.addRows}
              id={EVENT_FIELD_IDS.addRows}
              error={errors.addRows}
              hint={EVENT_FIELD_HINTS.addRows}
            >
              <Input
                name="addRows"
                type="text"
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                placeholder={EVENT_FORM_TEXT.addRowsPlaceholder}
                value={values.addRows}
                onChange={(changeEvent) => handleChange('addRows', changeEvent.target.value)}
                disabled={submitting}
              />
            </Field>

            {addRowsPositive ? (
              <div
                className={
                  mergedOutOfRange
                    ? 'admin-seat-preview admin-seat-preview--warn'
                    : 'admin-seat-preview'
                }
                aria-live="polite"
              >
                <p className="admin-seat-preview__label">چیدمان پس از افزودن</p>
                <p className="admin-seat-preview__value">
                  {formatLayoutFormula(mergedRows, baseline.seatsPerRow)}
                </p>
                {mergedOutOfRange ? (
                  <p className="admin-seat-preview__warn">{EVENT_ERROR_MESSAGES.addRowsTotal}</p>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </fieldset>

      {cancelled ? (
        <div className="form-actions admin-form-actions">
          <LinkButton to="/admin/events" variant="primary">
            {ADMIN_BACK_TO_EVENTS}
          </LinkButton>
        </div>
      ) : (
        <div className="form-actions admin-form-actions">
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={!changed}
          >
            {submitting ? EVENT_FORM_TEXT.submitEditBusy : EVENT_FORM_TEXT.submitEdit}
          </Button>
          <LinkButton to="/admin/events" variant="secondary">
            {EVENT_FORM_TEXT.cancel}
          </LinkButton>
          {!changed ? (
            <p className="admin-form-actions__note">{EVENT_FORM_TEXT.editNoChanges}</p>
          ) : null}
        </div>
      )}
    </form>
  );
}

export default function AdminEventEditPage() {
  const params = useParams<{ id: string }>();
  const eventId = params.id ?? '';

  const eventQuery = useQuery<AdminEventRow | null, ApiError>({
    queryKey: queryKeys.admin.event(eventId),
    queryFn: ({ signal }) => findAdminEvent(eventId, signal),
    enabled: eventId !== '',
  });

  const notFound =
    !eventId ||
    (eventQuery.isSuccess && !eventQuery.data) ||
    (eventQuery.isError && eventQuery.error.status === 404);

  let content;
  if (notFound) {
    content = (
      <StateView
        status="empty"
        title={EVENT_NOT_FOUND_TITLE}
        description={EVENT_NOT_FOUND_LEDE}
      >
        <LinkButton to="/admin/events" variant="primary">
          {ADMIN_BACK_TO_EVENTS}
        </LinkButton>
      </StateView>
    );
  } else if (eventQuery.isPending) {
    content = (
      <>
        <p className="sr-only" role="status">
          {EVENT_LOADING_TEXT}
        </p>
        <StateView status="loading" skeletonCount={6} />
      </>
    );
  } else if (eventQuery.isError) {
    content = (
      <StateView
        status="error"
        title={EVENT_LOAD_ERROR_TITLE}
        description={
          isNetworkError(eventQuery.error)
            ? ADMIN_NETWORK_MESSAGE
            : EVENT_LOAD_ERROR_FALLBACK
        }
        onRetry={() => void eventQuery.refetch()}
      />
    );
  } else if (eventQuery.data) {
    const loaded = eventQuery.data;
    content = <EditEventForm key={loaded.id} event={loaded} />;
  } else {
    content = (
      <StateView
        status="empty"
        title={EVENT_NOT_FOUND_TITLE}
        description={EVENT_NOT_FOUND_LEDE}
      >
        <LinkButton to="/admin/events" variant="primary">
          {ADMIN_BACK_TO_EVENTS}
        </LinkButton>
      </StateView>
    );
  }

  return (
    <div className="container admin-page" data-page="admin-event-edit">
      <AdminNav />

      <p className="back-link-row">
        <LinkButton to="/admin/events" variant="ghost" size="sm">
          {ADMIN_BACK_TO_EVENTS}
        </LinkButton>
      </p>

      <div className="page-head">
        <h1 className="page-title">{ADMIN_EDIT_EVENT_TITLE}</h1>
        <p className="page-lede">{ADMIN_EDIT_EVENT_LEDE}</p>
      </div>

      {content}
    </div>
  );
}
