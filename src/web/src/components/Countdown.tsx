// Hold countdown (B6, R55, design §10).
//   - remaining time is computed from the server-provided `expiresAt` (ISO) on every tick via
//     lib/countdown remainingSeconds(expiresAt, serverNow()) — never accumulated locally, so
//     client clock skew and background-tab throttling are compensated.
//   - displayed as mm:ss (hh:mm:ss when ≥ 1h) in Persian digits with tabular figures.
//   - a polite live region announces ONCE at 2:00 and ONCE at 0:30 (lib COUNTDOWN_ANNOUNCEMENTS);
//     it never changes on ordinary ticks.
//   - at zero: a Persian role="alert" message replaces the time, onExpire fires exactly once and
//     the interval stops. `data-urgency` = normal | warning | urgent | expired (lib countdownUrgency).
//   - no pulsing under prefers-reduced-motion (CSS only).
import { useEffect, useRef, useState } from 'react';
import type { Ref } from 'react';

import {
  COUNTDOWN_ANNOUNCEMENTS,
  INITIAL_COUNTDOWN_STATE,
  advanceCountdown,
  countdownUrgency,
  formatCountdown,
  remainingSeconds,
} from '../lib/countdown';
import type { CountdownState } from '../lib/countdown';
import { toPersianDigits } from '../lib/digits';
import { cx } from '../lib/cx';

export const COUNTDOWN_EXPIRED_TITLE = 'مهلت رزرو به پایان رسید.';
export const COUNTDOWN_DEFAULT_LABEL = 'زمان باقی‌مانده تا پایان مهلت';

export interface CountdownProps {
  /** Server expiry timestamp (ISO-8601 UTC). */
  expiresAt: string;
  /** Called exactly once when the countdown reaches zero. */
  onExpire?: () => void;
  className?: string;
  /** Visible label above the time (pass `null` to hide). */
  label?: string | null;
  /** Clock injection for tests / server-time offset; defaults to Date.now. */
  serverNow?: () => number;
  /** Optional ref to the root element (e.g. to focus the expired alert). */
  rootRef?: Ref<HTMLDivElement>;
}

/** «۹ دقیقه و ۴۲ ثانیه» — spoken description for the timer's accessible name. */
export function describeRemaining(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${toPersianDigits(hours)} ساعت`);
  if (minutes > 0) parts.push(`${toPersianDigits(minutes)} دقیقه`);
  if (seconds > 0 || parts.length === 0) parts.push(`${toPersianDigits(seconds)} ثانیه`);
  return parts.join(' و ');
}

/** mm:ss in Persian digits, or hh:mm:ss when at least one hour remains. */
export function formatRemaining(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  if (total < 3600) return formatCountdown(total);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds]
    .map((part) => toPersianDigits(String(part).padStart(2, '0')))
    .join(':');
}

interface RunState {
  expiresAt: string;
  state: CountdownState;
  fired: boolean;
}

export function Countdown({
  expiresAt,
  onExpire,
  className,
  label = COUNTDOWN_DEFAULT_LABEL,
  serverNow = Date.now,
  rootRef,
}: CountdownProps) {
  const [remaining, setRemaining] = useState(() => remainingSeconds(expiresAt, serverNow()));
  const [expired, setExpired] = useState(() => remainingSeconds(expiresAt, serverNow()) <= 0);
  const [announcement, setAnnouncement] = useState('');

  const serverNowRef = useRef(serverNow);
  serverNowRef.current = serverNow;
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const runRef = useRef<RunState>({
    expiresAt: '',
    state: INITIAL_COUNTDOWN_STATE,
    fired: false,
  });

  useEffect(() => {
    const evaluate = (): boolean => {
      const nowMs = serverNowRef.current();
      const rem = remainingSeconds(expiresAt, nowMs);
      setRemaining(rem);

      if (runRef.current.expiresAt !== expiresAt) {
        runRef.current = { expiresAt, state: INITIAL_COUNTDOWN_STATE, fired: false };
        setExpired(false);
        setAnnouncement('');
      }

      const tick = advanceCountdown(runRef.current.state, rem);
      runRef.current.state = tick.state;

      if (tick.expired) {
        setExpired(true);
        if (!runRef.current.fired) {
          runRef.current.fired = true;
          onExpireRef.current?.();
        }
        return true;
      }

      // Only the two polite thresholds touch the live region; expiry uses role="alert".
      if (tick.announcement === 'twoMinutes' || tick.announcement === 'thirtySeconds') {
        setAnnouncement(COUNTDOWN_ANNOUNCEMENTS[tick.announcement]);
      }
      return false;
    };

    const initiallyExpired = evaluate();
    if (initiallyExpired) return undefined;

    let timerId = 0;
    timerId = window.setInterval(() => {
      if (evaluate()) window.clearInterval(timerId);
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [expiresAt]);

  const urgency = expired ? 'expired' : countdownUrgency(remaining);

  return (
    <div
      ref={rootRef}
      className={cx('countdown', className)}
      data-urgency={urgency}
    >
      {label ? <span className="countdown__label">{label}</span> : null}

      {expired ? (
        <p className="countdown__expired" role="alert">
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v5M12 16h.01" />
          </svg>
          <span>
            <strong>{COUNTDOWN_EXPIRED_TITLE}</strong> {COUNTDOWN_ANNOUNCEMENTS.expired}
          </span>
        </p>
      ) : (
        <span
          className="countdown__time"
          role="timer"
          aria-label={`زمان باقی‌مانده: ${describeRemaining(remaining)}`}
          dir="ltr"
        >
          {formatRemaining(remaining)}
        </span>
      )}

      {/* Polite live region: text changes only at the 2:00 and 0:30 thresholds. */}
      <span className="countdown__announce sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </div>
  );
}
