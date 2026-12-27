// Status badge (B6). Tone maps to a semantic colour; optional icon is decorative.
//   <Badge tone="success">پرداخت‌شده</Badge>  |  <Badge tone="warning" icon={<ClockIcon/>}>در انتظار</Badge>
import type { ReactNode } from 'react';

import { cx } from '../../lib/cx';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  tone?: BadgeTone;
  /** Optional leading icon node (rendered aria-hidden). */
  icon?: ReactNode;
  /** Extra modifier class, e.g. a status alias like `badge--paid`. */
  className?: string;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', icon, className, children }: BadgeProps) {
  return (
    <span className={cx('badge', `badge--${tone}`, className)}>
      {icon ? (
        <span className="badge__icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  );
}
