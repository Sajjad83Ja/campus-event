// Toast notifications (B6): a polite live-region container + item.
//   <ToastRegion toasts={toasts} onDismiss={(id) => …} />
//   const { toasts, push, dismiss } = useToasts();  push('رویداد ثبت شد', 'success')
// The region is always in the DOM (role="status" aria-live="polite") so insertions are announced.
import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cx } from '../../lib/cx';

export type ToastTone = 'default' | 'success' | 'error';

export interface ToastItem {
  id: string;
  message: ReactNode;
  tone?: ToastTone;
}

export const TOAST_DISMISS_LABEL = 'بستن پیام';

export function Toast({
  message,
  tone = 'default',
  onDismiss,
}: {
  message: ReactNode;
  tone?: ToastTone;
  onDismiss?: () => void;
}) {
  return (
    <div className={cx('toast', tone !== 'default' && `toast--${tone}`)}>
      {tone === 'error' ? (
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16h.01" />
        </svg>
      ) : (
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="9" />
          <path d="m8.5 12.5 2.5 2.5 4.5-5" />
        </svg>
      )}
      <span className="toast__message">{message}</span>
      {onDismiss ? (
        <button type="button" className="toast__dismiss" aria-label={TOAST_DISMISS_LABEL} onClick={onDismiss}>
          <svg className="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      ) : null}
    </div>
  );
}

export interface ToastRegionProps {
  toasts: readonly ToastItem[];
  onDismiss?: (id: string) => void;
  className?: string;
}

/** Fixed, polite live region (role="status") holding the active toasts. */
export function ToastRegion({ toasts, onDismiss, className }: ToastRegionProps) {
  return (
    <div
      className={cx('toast-region', className)}
      role="status"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((toast) => (
        <Toast
          key={toast.id}
          message={toast.message}
          tone={toast.tone}
          onDismiss={onDismiss ? () => onDismiss(toast.id) : undefined}
        />
      ))}
    </div>
  );
}

export interface UseToastsResult {
  toasts: ToastItem[];
  push: (message: ReactNode, tone?: ToastTone) => string;
  dismiss: (id: string) => void;
}

/** Small local toast queue for feature pages (auto-dismiss after `durationMs`). */
export function useToasts(durationMs = 4000): UseToastsResult {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (message: ReactNode, tone: ToastTone = 'default') => {
      counter.current += 1;
      const id = `toast-${counter.current}`;
      setToasts((current) => [...current, { id, message, tone }]);
      if (durationMs > 0 && typeof window !== 'undefined') {
        window.setTimeout(() => dismiss(id), durationMs);
      }
      return id;
    },
    [dismiss, durationMs],
  );

  return { toasts, push, dismiss };
}
