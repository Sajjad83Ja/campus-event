// Pure hold-countdown helpers (design §10, R55). Used by Countdown.tsx (B6) and checkout/payment
// pages (B8). No timers or DOM here: callers pass `nowMs` and keep the returned state.
import { toPersianDigits } from '@shared/format';

/** Announce once at 2 minutes remaining. */
export const COUNTDOWN_WARN_SECONDS = 120;
/** Announce once at 30 seconds remaining. */
export const COUNTDOWN_URGENT_SECONDS = 30;

export type CountdownUrgency = 'normal' | 'warning' | 'urgent' | 'expired';

export type CountdownAnnouncement = 'twoMinutes' | 'thirtySeconds' | 'expired';

/** Persian announcements for the polite live region (R55, screen-states). */
export const COUNTDOWN_ANNOUNCEMENTS: Record<CountdownAnnouncement, string> = {
  twoMinutes: 'دو دقیقه تا پایان مهلت رزرو باقی مانده است.',
  thirtySeconds: 'سی ثانیه تا پایان مهلت رزرو باقی مانده است.',
  expired: 'زمان نگه‌داری تمام شد. صندلی‌ها آزاد شدند.',
};

/** Whole seconds remaining until `expiresAt` (never negative). Invalid dates yield 0. */
export function remainingSeconds(
  expiresAt: string | Date | number,
  nowMs: number = Date.now(),
): number {
  const expiresMs = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  if (Number.isNaN(expiresMs)) return 0;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

export function countdownUrgency(remaining: number): CountdownUrgency {
  if (remaining <= 0) return 'expired';
  if (remaining <= COUNTDOWN_URGENT_SECONDS) return 'urgent';
  if (remaining <= COUNTDOWN_WARN_SECONDS) return 'warning';
  return 'normal';
}

/** «۰۹:۵۹» in Persian digits; clamps negative values to zero. */
export function formatCountdown(remaining: number): string {
  const total = Math.max(0, Math.floor(remaining));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const mm = toPersianDigits(String(minutes).padStart(2, '0'));
  const ss = toPersianDigits(String(seconds).padStart(2, '0'));
  return `${mm}:${ss}`;
}

/** Persistent per-countdown state so each threshold is announced exactly once. */
export interface CountdownState {
  announcedTwoMinutes: boolean;
  announcedThirtySeconds: boolean;
  announcedExpired: boolean;
}

export const INITIAL_COUNTDOWN_STATE: CountdownState = {
  announcedTwoMinutes: false,
  announcedThirtySeconds: false,
  announcedExpired: false,
};

export interface CountdownTick {
  state: CountdownState;
  /** What the live region should announce on this tick, or null. */
  announcement: CountdownAnnouncement | null;
  urgency: CountdownUrgency;
  expired: boolean;
}

/**
 * Advances the announcement state for a tick with `remaining` seconds left.
 * If a tick jumps past several thresholds (e.g. a background tab), only the most urgent
 * announcement fires; lower thresholds are marked as already announced.
 */
export function advanceCountdown(state: CountdownState, remaining: number): CountdownTick {
  const urgency = countdownUrgency(remaining);

  if (remaining <= 0) {
    if (state.announcedExpired) {
      return { state, announcement: null, urgency, expired: true };
    }
    return {
      state: { announcedTwoMinutes: true, announcedThirtySeconds: true, announcedExpired: true },
      announcement: 'expired',
      urgency,
      expired: true,
    };
  }

  if (remaining <= COUNTDOWN_URGENT_SECONDS) {
    if (state.announcedThirtySeconds) {
      return { state, announcement: null, urgency, expired: false };
    }
    return {
      state: { ...state, announcedTwoMinutes: true, announcedThirtySeconds: true },
      announcement: 'thirtySeconds',
      urgency,
      expired: false,
    };
  }

  if (remaining <= COUNTDOWN_WARN_SECONDS) {
    if (state.announcedTwoMinutes) {
      return { state, announcement: null, urgency, expired: false };
    }
    return {
      state: { ...state, announcedTwoMinutes: true },
      announcement: 'twoMinutes',
      urgency,
      expired: false,
    };
  }

  return { state, announcement: null, urgency, expired: false };
}
