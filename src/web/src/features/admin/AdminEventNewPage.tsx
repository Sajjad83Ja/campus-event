// Admin — create event (/admin/events/new) — R38, R50, R51, R53, R56.
// Client-side validation mirrors the frozen server rules; the payload is the exact 9-key
// EventCreateRequest (ISO UTC strings converted from Jalali date + Tehran time).
// The live seat preview shows «rows × seatsPerRow = total» in Persian digits while typing.
// The h1 «رویداد جدید» renders in every state.
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';

import { isNetworkError, isValidationError } from '../../api/client';
import type { ApiError } from '../../api/client';
import { adminCreateEvent, queryKeys } from '../../api/queries';
import type { AdminEventRow, EventCreateRequest } from '../../api/types.gen';
import { ErrorSummary, ERROR_SUMMARY_ID } from '../../components/ErrorSummary';
import { Field, Input, LinkButton, Button } from '../../components/ui';
import { focusById } from '../../lib/a11y';
import { AdminAlert } from './AdminAlert';
import { AdminNav } from './AdminNav';
import { EventDetailsFields } from './EventDetailsFields';
import {
  EMPTY_EVENT_FORM,
  EVENT_FIELD_IDS,
  computeSeatPreview,
  formatLayoutFormula,
  mapServerFieldErrors,
  toSummaryErrors,
  validateNewEvent,
} from './eventForm';
import type {
  EventDetailsField,
  EventFormErrors,
  EventFormValues,
} from './eventForm';
import {
  ADMIN_BACK_TO_EVENTS,
  ADMIN_NETWORK_MESSAGE,
  ADMIN_NEW_EVENT_LEDE,
  ADMIN_NEW_EVENT_TITLE,
  EVENT_FIELD_HINTS,
  EVENT_FIELD_LABELS,
  EVENT_FORM_SECTION_SEATS,
  EVENT_FORM_TEXT,
  newEventSuccessMessage,
} from './labels';
import './admin.css';

export { ADMIN_NEW_EVENT_TITLE };

/** Errors cleared when a given field changes (cross-field messages included). */
const CLEAR_ON_CHANGE: Record<keyof EventFormValues, Array<keyof EventFormErrors>> = {
  title: ['title'],
  description: ['description'],
  venue: ['venue'],
  startDate: ['startDate', 'startTime', 'endDate'],
  startTime: ['startDate', 'startTime', 'endDate'],
  endDate: ['endDate', 'endTime', 'startDate'],
  endTime: ['endDate', 'endTime', 'startDate'],
  priceToman: ['priceToman'],
  rows: ['rows', 'seatsPerRow'],
  seatsPerRow: ['rows', 'seatsPerRow'],
  status: ['status', 'startDate'],
};

function withoutErrors(
  errors: EventFormErrors,
  keys: ReadonlyArray<keyof EventFormErrors>,
): EventFormErrors {
  const next: EventFormErrors = { ...errors };
  for (const key of keys) delete next[key];
  return next;
}

function creationErrorMessage(error: ApiError): string {
  if (isNetworkError(error)) return ADMIN_NETWORK_MESSAGE;
  if (error.status >= 500) return EVENT_FORM_TEXT.newErrorFallback;
  return error.message || EVENT_FORM_TEXT.newErrorFallback;
}

export default function AdminEventNewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [values, setValues] = useState<EventFormValues>(EMPTY_EVENT_FORM);
  const [errors, setErrors] = useState<EventFormErrors>({});
  const [clientAttempted, setClientAttempted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorSignal, setFormErrorSignal] = useState(0);
  const [summarySignal, setSummarySignal] = useState(0);

  // Focus the error summary after it has been rendered (one commit after validation).
  const summaryFocusedRef = useRef(0);
  useEffect(() => {
    if (summarySignal === 0 || summaryFocusedRef.current === summarySignal) return;
    summaryFocusedRef.current = summarySignal;
    focusById(ERROR_SUMMARY_ID);
  }, [summarySignal]);

  const createMutation = useMutation<AdminEventRow, ApiError, EventCreateRequest>({
    mutationFn: (payload) => adminCreateEvent(payload),
    onSuccess: (created, payload) => {
      queryClient.setQueryData(queryKeys.admin.event(created.id), created);
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.events.all() });
      navigate('/admin/events', {
        state: { flash: newEventSuccessMessage(created.title || payload.title) },
      });
    },
    onError: (error) => {
      // 401/403 are handled globally (session-expired / forbidden redirect).
      if (error.status === 401 || error.status === 403) return;
      if (isValidationError(error) || error.status === 422) {
        const mapped = mapServerFieldErrors(error.fields ?? []);
        setClientAttempted(false);
        setErrors(mapped.errors);
        if (mapped.general.length > 0 || Object.keys(mapped.errors).length === 0) {
          setFormError(mapped.general.join(' ') || error.message || EVENT_FORM_TEXT.newErrorFallback);
          setFormErrorSignal((n) => n + 1);
        } else {
          setFormError(null);
        }
        setSummarySignal((n) => n + 1);
        return;
      }
      setFormError(creationErrorMessage(error));
      setFormErrorSignal((n) => n + 1);
    },
  });

  const submitting = createMutation.isPending;

  const summaryErrors = toSummaryErrors(errors);

  const handleChange = (field: EventDetailsField | 'rows' | 'seatsPerRow', value: string) => {
    const next = { ...values, [field]: value } as EventFormValues;
    setValues(next);
    if (formError) setFormError(null);
    if (clientAttempted) {
      // Live re-validation after the first submit attempt keeps cross-field errors accurate.
      setErrors(validateNewEvent(next, Date.now()).errors);
    } else {
      setErrors((prev) => withoutErrors(prev, CLEAR_ON_CHANGE[field]));
    }
  };

  const handleSubmit = (formEvent: FormEvent<HTMLFormElement>) => {
    formEvent.preventDefault();
    if (submitting) return;
    setClientAttempted(true);
    setFormError(null);
    const result = validateNewEvent(values, Date.now());
    setErrors(result.errors);
    if (!result.payload) {
      setSummarySignal((n) => n + 1);
      return;
    }
    createMutation.mutate(result.payload);
  };

  const preview = computeSeatPreview(values.rows, values.seatsPerRow);
  const previewReady = preview.rows !== null && preview.seatsPerRow !== null;
  const previewFormula = previewReady
    ? formatLayoutFormula(preview.rows as number, preview.seatsPerRow as number)
    : null;
  const previewOutOfRange = preview.outOfRange;

  return (
    <div className="container admin-page" data-page="admin-event-new">
      <AdminNav />

      <p className="back-link-row">
        <LinkButton to="/admin/events" variant="ghost" size="sm">
          {ADMIN_BACK_TO_EVENTS}
        </LinkButton>
      </p>

      <div className="page-head">
        <h1 className="page-title">{ADMIN_NEW_EVENT_TITLE}</h1>
        <p className="page-lede">{ADMIN_NEW_EVENT_LEDE}</p>
      </div>

      <form className="admin-form-card" noValidate onSubmit={handleSubmit} aria-busy={submitting || undefined}>
        <ErrorSummary errors={summaryErrors} />

        {formError ? (
          <AdminAlert
            variant="error"
            title={EVENT_FORM_TEXT.newErrorTitle}
            focusSignal={formErrorSignal}
          >
            {formError}
          </AdminAlert>
        ) : null}

        <EventDetailsFields
          values={values}
          errors={errors}
          disabled={submitting}
          onChange={(field, value) => handleChange(field, value)}
        />

        <fieldset className="fieldset admin-fieldset admin-seat-builder" disabled={submitting}>
          <legend>{EVENT_FORM_SECTION_SEATS}</legend>
          <div className="admin-seat-grid">
            <Field
              label={EVENT_FIELD_LABELS.rows}
              id={EVENT_FIELD_IDS.rows}
              error={errors.rows}
              hint={EVENT_FIELD_HINTS.rows}
              required
            >
              <Input
                name="rows"
                type="text"
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                placeholder={EVENT_FORM_TEXT.rowsPlaceholder}
                value={values.rows}
                onChange={(event) => handleChange('rows', event.target.value)}
                disabled={submitting}
              />
            </Field>
            <Field
              label={EVENT_FIELD_LABELS.seatsPerRow}
              id={EVENT_FIELD_IDS.seatsPerRow}
              error={errors.seatsPerRow}
              hint={EVENT_FIELD_HINTS.seatsPerRow}
              required
            >
              <Input
                name="seatsPerRow"
                type="text"
                dir="ltr"
                inputMode="numeric"
                autoComplete="off"
                placeholder={EVENT_FORM_TEXT.seatsPerRowPlaceholder}
                value={values.seatsPerRow}
                onChange={(event) => handleChange('seatsPerRow', event.target.value)}
                disabled={submitting}
              />
            </Field>
          </div>

          <div
            className={
              previewOutOfRange
                ? 'admin-seat-preview admin-seat-preview--warn'
                : 'admin-seat-preview'
            }
          >
            <p className="admin-seat-preview__label">{EVENT_FORM_TEXT.seatPreviewLabel}</p>
            <p className="admin-seat-preview__value" role="status" aria-live="polite" aria-atomic="true">
              {previewFormula ?? EVENT_FORM_TEXT.seatPreviewEmpty}
            </p>
            {previewOutOfRange ? (
              <p className="admin-seat-preview__warn">{EVENT_FORM_TEXT.seatPreviewWarn}</p>
            ) : null}
          </div>
        </fieldset>

        <div className="form-actions admin-form-actions">
          <Button type="submit" variant="primary" loading={submitting}>
            {submitting ? EVENT_FORM_TEXT.submitNewBusy : EVENT_FORM_TEXT.submitNew}
          </Button>
          <LinkButton to="/admin/events" variant="secondary">
            {EVENT_FORM_TEXT.cancel}
          </LinkButton>
        </div>
      </form>
    </div>
  );
}
