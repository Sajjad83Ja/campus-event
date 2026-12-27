// Loading skeleton block (B6). Decorative (aria-hidden); wrap groups in aria-busy="true".
//   <Skeleton variant="title" />  |  <Skeleton variant="text-short" />
// No inline styles: sizing comes from variant classes (CSP style-src 'self' safe).
import { cx } from '../../lib/cx';

export type SkeletonVariant = 'text' | 'text-short' | 'title' | 'block' | 'circle';

export interface SkeletonProps {
  variant?: SkeletonVariant;
  className?: string;
}

export function Skeleton({ variant = 'text', className }: SkeletonProps) {
  return (
    <span
      className={cx('skeleton', variant !== 'text' && `skeleton--${variant}`, className)}
      aria-hidden="true"
    />
  );
}
