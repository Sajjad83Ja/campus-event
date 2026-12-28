// Focusable wrapper around the B6 <Alert> for the admin forms/dialogs: B6's Alert has no
// id/ref/tabIndex props, but admin errors need programmatic focus (R53). The wrapper takes
// tabIndex={-1} and moves focus onto itself whenever `focusSignal` increments.
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { Alert } from '../../components/ui';
import type { AlertVariant } from '../../components/ui';
import { cx } from '../../lib/cx';

export interface AdminAlertProps {
  variant?: AlertVariant;
  title?: ReactNode;
  children?: ReactNode;
  className?: string;
  onDismiss?: () => void;
  role?: 'alert' | 'status';
  /** Increment to move focus onto the alert; 0/undefined = never focus. */
  focusSignal?: number;
}

export function AdminAlert({
  focusSignal = 0,
  className,
  ...alertProps
}: AdminAlertProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSignal > 0) ref.current?.focus();
  }, [focusSignal]);

  return (
    <div ref={ref} className={cx('admin-alert-focus', className)} tabIndex={-1}>
      <Alert {...alertProps} />
    </div>
  );
}
