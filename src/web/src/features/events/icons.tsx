// Inline SVG icons for the events feature (art direction §6: 24×24 viewBox, stroke currentColor,
// 1.75 stroke, round caps/joins, decorative icons aria-hidden). Chevron points inline-start
// (forward in RTL), matching the prototypes.
import type { SVGProps } from 'react';

type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'>;

const BASE = {
  viewBox: '0 0 24 24',
  'aria-hidden': true,
  focusable: false,
} as const;

export function PinIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <path d="M12 21s7-5.5 7-11a7 7 0 1 0-14 0c0 5.5 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function CalendarIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </svg>
  );
}

/** Forward chevron for RTL (points inline-start). */
export function ChevronStartIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

/** Back chevron for RTL (points inline-end), used by the «بازگشت به رویدادها» link. */
export function ChevronEndIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <path d="M21 12a9 9 0 1 1-3-6.7" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function LockIcon(props: IconProps) {
  return (
    <svg {...BASE} {...props}>
      <rect x="4" y="10" width="16" height="10" rx="2" />
      <path d="M8 10V7a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
