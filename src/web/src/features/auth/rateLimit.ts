// Shared 429 rate-limit helpers for the auth pages (R4, R53): the «تلاش‌های زیاد…» wording,
// a Retry-After lock window, and a countdown hook that re-enables submit once the wait elapses.
import { useEffect, useState } from 'react';

import { toPersianDigits } from '../../lib/format';

export const RATE_LIMIT_TITLE = 'تلاش‌های زیاد';
export const DEFAULT_RETRY_AFTER_SECONDS = 60;

export interface RateLimitInfo {
  /** Epoch ms when the lock ends. */
  until: number;
  /** Server-provided wait in seconds (clamps the first render before the tick starts). */
  seconds: number;
}

/** «تلاش‌های زیاد؛ X دقیقه دیگر دوباره امتحان کنید» (X ≥ 1, Persian digits). */
export function rateLimitMessage(minutes: number): string {
  return `تلاش‌های زیاد؛ ${toPersianDigits(Math.max(1, minutes))} دقیقه دیگر دوباره امتحان کنید`;
}

export function createRateLimitInfo(
  retryAfterSeconds: number | undefined,
  now: number = Date.now(),
): RateLimitInfo {
  const seconds = Math.max(1, retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS);
  return { until: now + seconds * 1000, seconds };
}

export interface RateLimitLock {
  /** True while the Retry-After window is still running (submit must stay disabled). */
  locked: boolean;
  /** Remaining whole minutes (≥ 1) for the «X دقیقه دیگر» copy. */
  minutes: number;
}

/** Ticks twice a second while a lock is active; unlocks when the Retry-After window elapses. */
export function useRateLimitLock(limit: RateLimitInfo | null): RateLimitLock {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!limit) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [limit]);

  if (!limit) return { locked: false, minutes: 0 };
  const remainingMs = Math.min(limit.seconds * 1000, Math.max(0, limit.until - now));
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  return {
    locked: remainingSeconds > 0,
    minutes: Math.max(1, Math.ceil(remainingSeconds / 60)),
  };
}
