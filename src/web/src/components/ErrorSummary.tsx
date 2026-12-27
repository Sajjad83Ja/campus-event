// Accessible form error summary (GOV.UK pattern): role="alert", focusable, each message links
// to the invalid field by id. Fed by ApiError.fields (VALIDATION_FAILED) or client validation.
//
// CSS hooks: .error-summary, .error-summary strong, .error-summary ul, .error-summary a
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export interface ErrorSummaryItem {
  /** API field name, e.g. "email" or "seats". */
  field: string;
  /** Persian message shown to the user. */
  message: string;
  /** DOM id of the input; defaults to `field` when it matches the element id. */
  fieldId?: string;
}

export interface ErrorSummaryProps {
  errors: readonly ErrorSummaryItem[];
  title?: string;
  id?: string;
  className?: string;
  /** Optional extra content (e.g. a general error line). */
  children?: ReactNode;
}

export const ERROR_SUMMARY_TITLE = 'لطفاً خطاهای زیر را بررسی کنید:';
export const ERROR_SUMMARY_ID = 'error-summary';

export function ErrorSummary({
  errors,
  title = ERROR_SUMMARY_TITLE,
  id = ERROR_SUMMARY_ID,
  className,
  children,
}: ErrorSummaryProps) {
  if (errors.length === 0 && !children) return null;

  return (
    <div
      id={id}
      className={cx('error-summary', className)}
      role="alert"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
    >
      <strong id={`${id}-title`}>{title}</strong>
      {children}
      {errors.length > 0 ? (
        <ul>
          {errors.map((item, index) => {
            const targetId = item.fieldId ?? item.field;
            return (
              <li key={`${item.field}-${index}`}>
                <a href={`#${targetId}`}>{item.message}</a>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
