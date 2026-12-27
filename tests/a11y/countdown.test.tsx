// @vitest-environment jsdom
// @R55 — Countdown: Persian digits from server expiresAt, polite announcements once at 2:00
// and once at 0:30 (not every second), alert + onExpire exactly once at zero, interval stops.
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  COUNTDOWN_EXPIRED_TITLE,
  Countdown,
  describeRemaining,
  formatRemaining,
} from '../../src/web/src/components/Countdown';
import { COUNTDOWN_ANNOUNCEMENTS } from '../../src/web/src/lib/countdown';

const START = Date.parse('2027-01-02T12:00:00.000Z');

function makeClock(startMs: number) {
  let now = startMs;
  return {
    now: () => now,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function tick(seconds: number) {
  act(() => {
    vi.advanceTimersByTime(seconds * 1000);
  });
}

function liveRegionText(container: HTMLElement): string {
  const region = container.querySelector('.countdown__announce');
  return region?.textContent ?? '';
}

describe('Countdown display (@R55)', () => {
  it('formats remaining time in Persian digits with mm:ss (hh:mm:ss at ≥ 1h)', () => {
    expect(formatRemaining(582)).toBe('۰۹:۴۲');
    expect(formatRemaining(59)).toBe('۰۰:۵۹');
    expect(formatRemaining(3600)).toBe('۰۱:۰۰:۰۰');
    expect(formatRemaining(3661)).toBe('۰۱:۰۱:۰۱');
    expect(describeRemaining(582)).toBe('۹ دقیقه و ۴۲ ثانیه');
    expect(describeRemaining(30)).toBe('۳۰ ثانیه');
  });

  it('renders Persian digits computed from the server expiresAt via injected serverNow', () => {
    const clock = makeClock(START);
    const expiresAt = new Date(START + 600_000).toISOString(); // 10:00
    render(<Countdown expiresAt={expiresAt} serverNow={clock.now} />);

    const timer = screen.getByRole('timer');
    expect(timer).toHaveTextContent('۱۰:۰۰');
    expect(timer.textContent).toMatch(/^[۰-۹:]+$/);

    clock.advance(18); // server clock moves, not the local one
    tick(18);
    expect(screen.getByRole('timer')).toHaveTextContent('۰۹:۴۲');
    expect(screen.getByRole('timer')).toHaveAttribute('aria-label', 'زمان باقی‌مانده: ۹ دقیقه و ۴۲ ثانیه');
  });

  it('shows the visible label and urgency data attribute', () => {
    const clock = makeClock(START);
    const { container } = render(
      <Countdown expiresAt={new Date(START + 600_000).toISOString()} serverNow={clock.now} label="مهلت پرداخت" />,
    );
    expect(screen.getByText('مهلت پرداخت')).toBeInTheDocument();
    expect(container.querySelector('.countdown')).toHaveAttribute('data-urgency', 'normal');

    clock.advance(500); // 100s left → warning
    tick(500);
    expect(container.querySelector('.countdown')).toHaveAttribute('data-urgency', 'warning');

    clock.advance(80); // 20s left → urgent
    tick(80);
    expect(container.querySelector('.countdown')).toHaveAttribute('data-urgency', 'urgent');
  });

  it('renders --:-- style placeholder? no: clamps invalid dates to expired immediately', () => {
    const onExpire = vi.fn();
    render(<Countdown expiresAt="not-a-date" onExpire={onExpire} />);
    expect(screen.getByRole('alert')).toHaveTextContent(COUNTDOWN_EXPIRED_TITLE);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });
});

describe('Countdown announcements (@R55)', () => {
  it('announces once at 2:00 and once at 0:30 — never on ordinary ticks', () => {
    const clock = makeClock(START);
    const expiresAt = new Date(START + 150_000).toISOString(); // 2:30 remaining
    const { container } = render(<Countdown expiresAt={expiresAt} serverNow={clock.now} />);

    // 2:30 → 2:01: no announcement yet.
    for (let i = 0; i < 29; i += 1) {
      clock.advance(1);
      tick(1);
      expect(liveRegionText(container)).toBe('');
    }

    // 2:00 → announce «دو دقیقه …» exactly once.
    clock.advance(1);
    tick(1);
    expect(liveRegionText(container)).toBe(COUNTDOWN_ANNOUNCEMENTS.twoMinutes);

    // 1:59 → 0:31: the live region text stays frozen (no per-second chatter).
    for (let i = 0; i < 89; i += 1) {
      clock.advance(1);
      tick(1);
      expect(liveRegionText(container)).toBe(COUNTDOWN_ANNOUNCEMENTS.twoMinutes);
    }

    // 0:30 → announce «سی ثانیه …» once.
    clock.advance(1);
    tick(1);
    expect(liveRegionText(container)).toBe(COUNTDOWN_ANNOUNCEMENTS.thirtySeconds);

    // 0:29 → 0:01: frozen again.
    for (let i = 0; i < 29; i += 1) {
      clock.advance(1);
      tick(1);
      expect(liveRegionText(container)).toBe(COUNTDOWN_ANNOUNCEMENTS.thirtySeconds);
    }
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses an aria-live="polite" region for thresholds', () => {
    const clock = makeClock(START);
    const { container } = render(
      <Countdown expiresAt={new Date(START + 60_000).toISOString()} serverNow={clock.now} />,
    );
    const region = container.querySelector('.countdown__announce');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveAttribute('aria-atomic', 'true');
  });

  it('jumping straight past a threshold still announces the most urgent one only', () => {
    const clock = makeClock(START);
    const { container } = render(
      <Countdown expiresAt={new Date(START + 300_000).toISOString()} serverNow={clock.now} />,
    );
    expect(liveRegionText(container)).toBe('');
    // Background tab: 280 seconds pass in one tick → 20s left.
    clock.advance(280);
    tick(1);
    expect(liveRegionText(container)).toBe(COUNTDOWN_ANNOUNCEMENTS.thirtySeconds);
  });
});

describe('Countdown expiry (@R55)', () => {
  it('shows an alert, calls onExpire exactly once and stops ticking at zero', () => {
    const clock = makeClock(START);
    const onExpire = vi.fn();
    const expiresAt = new Date(START + 5_000).toISOString();
    render(<Countdown expiresAt={expiresAt} onExpire={onExpire} serverNow={clock.now} />);

    expect(onExpire).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    clock.advance(3);
    tick(3);
    expect(onExpire).not.toHaveBeenCalled();
    expect(screen.getByRole('timer')).toHaveTextContent('۰۰:۰۲');

    clock.advance(2);
    tick(2);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(COUNTDOWN_EXPIRED_TITLE);
    expect(alert).toHaveTextContent(COUNTDOWN_ANNOUNCEMENTS.expired);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(onExpire).toHaveBeenCalledTimes(1);

    // Interval stopped: more time passing (and further timers) never re-fire onExpire.
    clock.advance(10);
    tick(10);
    tick(30);
    expect(onExpire).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent(COUNTDOWN_EXPIRED_TITLE);
  });

  it('marks the root data-urgency="expired"', () => {
    const clock = makeClock(START);
    const { container } = render(
      <Countdown expiresAt={new Date(START + 2_000).toISOString()} serverNow={clock.now} />,
    );
    clock.advance(2);
    tick(2);
    expect(container.querySelector('.countdown')).toHaveAttribute('data-urgency', 'expired');
  });

  it('calls onExpire once immediately when already expired at mount', () => {
    const clock = makeClock(START + 60_000);
    const onExpire = vi.fn();
    render(
      <Countdown expiresAt={new Date(START).toISOString()} onExpire={onExpire} serverNow={clock.now} />,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onExpire).toHaveBeenCalledTimes(1);
    tick(5);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('cleans up its interval on unmount (no state updates or onExpire after unmount)', () => {
    const clock = makeClock(START);
    const onExpire = vi.fn();
    const { unmount } = render(
      <Countdown expiresAt={new Date(START + 3_000).toISOString()} onExpire={onExpire} serverNow={clock.now} />,
    );
    unmount();
    clock.advance(10);
    tick(10);
    expect(onExpire).not.toHaveBeenCalled();
  });
});
