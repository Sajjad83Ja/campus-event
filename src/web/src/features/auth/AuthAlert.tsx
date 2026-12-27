// Focusable inline alert for the auth forms. B6's <Alert> has no id/ref/tabIndex props, but the
// auth flow needs focus to move onto the 401 / 429 / 409 alert (docs/ux/flows/02-auth.md), so
// this renders the same .alert.alert--* markup with tabIndex={-1} and an effect-driven focus.
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { cx } from '../../lib/cx';

export type AuthAlertVariant = 'error' | 'warning' | 'info' | 'success';

export interface AuthAlertProps {
  variant?: AuthAlertVariant;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  role?: 'alert' | 'status';
  /** Increment to move focus onto the alert (tabIndex=-1); 0 or undefined = never focus. */
  focusSignal?: number;
}

function AlertGlyph({ variant }: { variant: AuthAlertVariant }) {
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
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}

export function AuthAlert({
  variant = 'error',
  title,
  children,
  className,
  role,
  focusSignal = 0,
}: AuthAlertProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSignal > 0) ref.current?.focus();
  }, [focusSignal]);

  const resolvedRole = role ?? (variant === 'error' ? 'alert' : 'status');
  return (
    <div
      ref={ref}
      className={cx('alert', `alert--${variant}`, 'auth-alert', className)}
      role={resolvedRole}
      tabIndex={-1}
    >
      <AlertGlyph variant={variant} />
      <div className="alert__body">
        {title ? <strong className="alert__title">{title}</strong> : null}
        {children != null ? <div className="alert__content">{children}</div> : null}
      </div>
    </div>
  );
}
