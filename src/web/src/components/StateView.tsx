// Shared loading / empty / error / success state renderer (docs/ux/screen-states.md).
//
// CSS hooks (styled by B6 in styles/**):
//   .state-view, .state-view--loading|empty|error, .state-view__icon, .state-view__title,
//   .state-view__description, .state-view__actions, .skeleton-row > .skeleton, .alert.alert--error,
//   .alert__title, .sr-only, .btn.btn--secondary
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export type StateViewStatus = 'loading' | 'empty' | 'error' | 'success';

export interface StateViewProps {
  status: StateViewStatus;
  /** Heading for empty/error states. Defaults to sensible Persian copy. */
  title?: string;
  description?: string;
  /** Error only: renders the «تلاش دوباره» button when provided. */
  onRetry?: () => void;
  retryLabel?: string;
  /** Loading only: number of skeleton rows (default 3). */
  skeletonCount?: number;
  /** Empty only: decorative icon node (rendered aria-hidden). */
  icon?: ReactNode;
  /** Heading level for title in empty/error states (default h2). */
  titleAs?: 'h1' | 'h2' | 'h3';
  className?: string;
  /** Success: content. Empty: optional actions (e.g. a link button). */
  children?: ReactNode;
}

export const STATE_VIEW_COPY = {
  loading: 'در حال بارگذاری…',
  errorTitle: 'خطا در دریافت اطلاعات',
  errorFallback: 'اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.',
  retry: 'تلاش دوباره',
} as const;

function SkeletonRows({ count }: { count: number }) {
  const rows = Math.max(1, Math.min(count, 12));
  return (
    <div className="state-view__skeletons" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div className="skeleton-row" key={index}>
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ))}
    </div>
  );
}

export function StateView({
  status,
  title,
  description,
  onRetry,
  retryLabel = STATE_VIEW_COPY.retry,
  skeletonCount = 3,
  icon,
  titleAs = 'h2',
  className,
  children,
}: StateViewProps) {
  if (status === 'success') {
    return <>{children ?? null}</>;
  }

  if (status === 'loading') {
    return (
      <div
        className={cx('state-view', 'state-view--loading', className)}
        role="status"
        aria-busy="true"
        aria-live="polite"
      >
        <span className="sr-only">{STATE_VIEW_COPY.loading}</span>
        <SkeletonRows count={skeletonCount} />
      </div>
    );
  }

  const Heading = titleAs;

  if (status === 'empty') {
    return (
      <div className={cx('state-view', 'state-view--empty', className)}>
        {icon ? (
          <div className="state-view__icon" aria-hidden="true">
            {icon}
          </div>
        ) : null}
        {title ? <Heading className="state-view__title">{title}</Heading> : null}
        {description ? <p className="state-view__description">{description}</p> : null}
        {children ? <div className="state-view__actions">{children}</div> : null}
      </div>
    );
  }

  // error
  const errorTitle = title ?? STATE_VIEW_COPY.errorTitle;
  const errorDescription = description ?? STATE_VIEW_COPY.errorFallback;
  return (
    <div className={cx('state-view', 'state-view--error', className)}>
      <div className="alert alert--error" role="alert">
        <svg
          className="icon"
          viewBox="0 0 20 20"
          width="18"
          height="18"
          aria-hidden="true"
          focusable="false"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        >
          <circle cx="10" cy="10" r="8" />
          <path d="M10 6v5" />
          <circle cx="10" cy="14" r="0.6" fill="currentColor" />
        </svg>
        <div>
          <strong className="alert__title">{errorTitle}</strong>
          <span>{errorDescription}</span>
        </div>
      </div>
      {onRetry ? (
        <div className="state-view__actions">
          <button type="button" className="btn btn--secondary" onClick={onRetry}>
            {retryLabel}
          </button>
        </div>
      ) : null}
      {children}
    </div>
  );
}
