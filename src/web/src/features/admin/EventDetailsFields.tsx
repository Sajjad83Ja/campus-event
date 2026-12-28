// Shared form sections for the admin create + edit event pages: event details, Jalali schedule,
// price and publication status. Purely presentational: state + validation live in the pages.
// Every control gets a programmatic label (Field), aria-invalid + aria-describedby, and an id
// matching EVENT_FIELD_IDS so ErrorSummary links focus the right input (R53).
import {
  DESCRIPTION_MAX,
  TITLE_MAX,
  VENUE_MAX,
} from '@shared/constants';

import { Field, Input, Textarea } from '../../components/ui';
import { EVENT_FIELD_IDS, EVENT_STATUS_PUBLISHED_ID } from './eventForm';
import type { EventDetailsField, EventDetailsValues, EventFormErrors } from './eventForm';
import {
  EVENT_FIELD_HINTS,
  EVENT_FIELD_LABELS,
  EVENT_FORM_SECTION_DETAILS,
  EVENT_FORM_SECTION_SCHEDULE,
  EVENT_FORM_SECTION_STATUS,
  EVENT_FORM_TEXT,
} from './labels';

export const EVENT_STATUS_ERROR_ID = 'event-status-error';

export interface EventStatusLock {
  label: string;
  note: string;
}

export interface EventDetailsFieldsProps {
  values: EventDetailsValues;
  errors: EventFormErrors;
  disabled?: boolean;
  /** Extra note shown under the price input (edit page: order totals don't change). */
  priceNote?: string;
  /**
   * When set (cancelled events), the draft/published radios are replaced by a read-only status
   * line so the form never claims a cancelled event is a draft.
   */
  statusLock?: EventStatusLock | undefined;
  onChange: (field: EventDetailsField, value: string) => void;
}

export function EventDetailsFields({
  values,
  errors,
  disabled = false,
  priceNote,
  statusLock,
  onChange,
}: EventDetailsFieldsProps) {
  const statusDescribedBy = errors.status ? EVENT_STATUS_ERROR_ID : undefined;

  return (
    <div className="admin-form-sections">
      <fieldset className="fieldset admin-fieldset" disabled={disabled}>
        <legend>{EVENT_FORM_SECTION_DETAILS}</legend>
        <div className="form-grid admin-form-grid">
          <div className="field--full">
            <Field
              label={EVENT_FIELD_LABELS.title}
              id={EVENT_FIELD_IDS.title}
              error={errors.title}
              required
            >
              <Input
                name="title"
                type="text"
                autoComplete="off"
                maxLength={TITLE_MAX}
                placeholder={EVENT_FORM_TEXT.titlePlaceholder}
                value={values.title}
                onChange={(event) => onChange('title', event.target.value)}
                disabled={disabled}
              />
            </Field>
          </div>

          <div className="field--full">
            <Field
              label={EVENT_FIELD_LABELS.description}
              id={EVENT_FIELD_IDS.description}
              error={errors.description}
              hint={EVENT_FIELD_HINTS.description}
              required
            >
              <Textarea
                name="description"
                rows={5}
                maxLength={DESCRIPTION_MAX}
                placeholder={EVENT_FORM_TEXT.descriptionPlaceholder}
                value={values.description}
                onChange={(event) => onChange('description', event.target.value)}
                disabled={disabled}
              />
            </Field>
          </div>

          <div className="field--full">
            <Field
              label={EVENT_FIELD_LABELS.venue}
              id={EVENT_FIELD_IDS.venue}
              error={errors.venue}
              required
            >
              <Input
                name="venue"
                type="text"
                autoComplete="off"
                maxLength={VENUE_MAX}
                placeholder={EVENT_FORM_TEXT.venuePlaceholder}
                value={values.venue}
                onChange={(event) => onChange('venue', event.target.value)}
                disabled={disabled}
              />
            </Field>
          </div>
        </div>
      </fieldset>

      <fieldset className="fieldset admin-fieldset" disabled={disabled}>
        <legend>{EVENT_FORM_SECTION_SCHEDULE}</legend>
        <div className="admin-schedule-grid">
          <fieldset className="fieldset admin-schedule-part">
            <legend>{EVENT_FORM_TEXT.startLegend}</legend>
            <div className="admin-schedule-row">
              <Field
                label={EVENT_FIELD_LABELS.startDate}
                id={EVENT_FIELD_IDS.startDate}
                error={errors.startDate}
                required
              >
                <Input
                  className="admin-date-input"
                  name="startDate"
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={EVENT_FORM_TEXT.datePlaceholder}
                  value={values.startDate}
                  onChange={(event) => onChange('startDate', event.target.value)}
                  disabled={disabled}
                />
              </Field>
              <Field
                label={EVENT_FIELD_LABELS.startTime}
                id={EVENT_FIELD_IDS.startTime}
                error={errors.startTime}
                required
              >
                <Input
                  className="admin-time-input"
                  name="startTime"
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={EVENT_FORM_TEXT.startTimePlaceholder}
                  value={values.startTime}
                  onChange={(event) => onChange('startTime', event.target.value)}
                  disabled={disabled}
                />
              </Field>
            </div>
          </fieldset>

          <fieldset className="fieldset admin-schedule-part">
            <legend>{EVENT_FORM_TEXT.endLegend}</legend>
            <div className="admin-schedule-row">
              <Field
                label={EVENT_FIELD_LABELS.endDate}
                id={EVENT_FIELD_IDS.endDate}
                error={errors.endDate}
                required
              >
                <Input
                  className="admin-date-input"
                  name="endDate"
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={EVENT_FORM_TEXT.datePlaceholder}
                  value={values.endDate}
                  onChange={(event) => onChange('endDate', event.target.value)}
                  disabled={disabled}
                />
              </Field>
              <Field
                label={EVENT_FIELD_LABELS.endTime}
                id={EVENT_FIELD_IDS.endTime}
                error={errors.endTime}
                required
              >
                <Input
                  className="admin-time-input"
                  name="endTime"
                  type="text"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={EVENT_FORM_TEXT.endTimePlaceholder}
                  value={values.endTime}
                  onChange={(event) => onChange('endTime', event.target.value)}
                  disabled={disabled}
                />
              </Field>
            </div>
          </fieldset>
        </div>
        <p className="admin-form-note">{EVENT_FIELD_HINTS.schedule}</p>
      </fieldset>

      <div className="admin-form-row">
        <fieldset className="fieldset admin-fieldset admin-fieldset--price" disabled={disabled}>
          <legend>{EVENT_FORM_TEXT.priceLegend}</legend>
          <Field
            label={EVENT_FIELD_LABELS.priceToman}
            id={EVENT_FIELD_IDS.priceToman}
            error={errors.priceToman}
            hint={priceNote ? `${EVENT_FIELD_HINTS.priceToman} ${priceNote}` : EVENT_FIELD_HINTS.priceToman}
            required
          >
            <Input
              name="priceToman"
              type="text"
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              placeholder={EVENT_FORM_TEXT.pricePlaceholder}
              value={values.priceToman}
              onChange={(event) => onChange('priceToman', event.target.value)}
              disabled={disabled}
            />
          </Field>
        </fieldset>

        <fieldset
          className="fieldset admin-fieldset admin-fieldset--status"
          disabled={disabled}
          aria-describedby={statusLock ? undefined : statusDescribedBy}
        >
          <legend>{EVENT_FORM_SECTION_STATUS}</legend>
          {statusLock ? (
            <p className="admin-status-locked">
              <strong>{statusLock.label}</strong>
              <small>{statusLock.note}</small>
            </p>
          ) : (
            <>
              <div className="radio-row admin-status-options" role="radiogroup" aria-label={EVENT_FIELD_LABELS.status}>
                <label className="radio admin-radio">
                  <input
                    type="radio"
                    id={EVENT_FIELD_IDS.status}
                    name="status"
                    value="draft"
                    checked={values.status === 'draft'}
                    onChange={() => onChange('status', 'draft')}
                    aria-invalid={errors.status ? true : undefined}
                    aria-describedby={statusDescribedBy}
                    disabled={disabled}
                  />
                  <span className="admin-radio__text">
                    <strong>پیش‌نویس</strong>
                    <small>{EVENT_FIELD_HINTS.statusDraft}</small>
                  </span>
                </label>
                <label className="radio admin-radio">
                  <input
                    type="radio"
                    id={EVENT_STATUS_PUBLISHED_ID}
                    name="status"
                    value="published"
                    checked={values.status === 'published'}
                    onChange={() => onChange('status', 'published')}
                    aria-invalid={errors.status ? true : undefined}
                    aria-describedby={statusDescribedBy}
                    disabled={disabled}
                  />
                  <span className="admin-radio__text">
                    <strong>منتشرشده</strong>
                    <small>{EVENT_FIELD_HINTS.statusPublished}</small>
                  </span>
                </label>
              </div>
              {errors.status ? (
                <p className="field__error" id={EVENT_STATUS_ERROR_ID}>
                  {errors.status}
                </p>
              ) : null}
            </>
          )}
        </fieldset>
      </div>
    </div>
  );
}
