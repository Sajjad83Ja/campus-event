// Inline alert (B6). Errors are role="alert" (assertive); info/success/warning are role="status".
//   <Alert variant="error" title="خطا">…</Alert>
//   <Alert variant="success" onDismiss={…}>…</Alert>
import type { ReactNode } from 'react';

import { cx } from '../../lib/cx';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps {
  variant?: AlertVariant;
  title?: ReactNode;
  children?: ReactNode;
  /** When provided, renders a dismiss button labelled «بستن» (aria-label). */
  onDismiss?: () => void;
  /** Override the live-region role (default: alert for error, status otherwise). */
  role?: 'alert' | 'status';
  className?: string;
}

export const ALERT_DISMISS_LABEL = 'بستن پیام';

function AlertIcon({ variant }: { variant: AlertVariant }) {
  if (variant === 'error' || variant === 'warning') {
    return (
      <svg className="icon alert__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
        <path d="M12 9v4M12 17h.01" />
      </svg>
    );
  }
  if (variant === 'success') {
    return (
      <svg className="icon alert__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" />
        <path d="m8.5 12.5 2.5 2.5 4.5-5" />
      </svg>
    );
  }
  return (
    <svg className="icon alert__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.5h.01" />
    </svg>
  );
}

export function Alert({
  variant = 'info',
  title,
  children,
  onDismiss,
  role,
  className,
}: AlertProps) {
  const resolvedRole = role ?? (variant === 'error' ? 'alert' : 'status');
  return (
    <div className={cx('alert', `alert--${variant}`, className)} role={resolvedRole}>
      <AlertIcon variant={variant} />
      <div className="alert__body">
        {title ? <strong className="alert__title">{title}</strong> : null}
        {children != null ? <div className="alert__content">{children}</div> : null}
      </div>
      {onDismiss ? (
        <button
          type="button"
          className="alert__dismiss"
          aria-label={ALERT_DISMISS_LABEL}
          onClick={onDismiss}
        >
          <svg className="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
