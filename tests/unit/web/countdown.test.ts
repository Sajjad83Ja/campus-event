// Countdown helpers (R55): remaining seconds, urgency bands, mm:ss formatting and one-shot announcements.
import { describe, expect, it } from 'vitest';

import {
  COUNTDOWN_ANNOUNCEMENTS,
  COUNTDOWN_URGENT_SECONDS,
  COUNTDOWN_WARN_SECONDS,
  INITIAL_COUNTDOWN_STATE,
  advanceCountdown,
  countdownUrgency,
  formatCountdown,
  remainingSeconds,
} from '../../../src/web/src/lib/countdown';

const T0 = Date.parse('2026-12-27T10:00:00.000Z');

describe('countdown', () => {
  it('remainingSeconds rounds up and never goes negative', () => {
    expect(remainingSeconds('2026-12-27T10:10:00.000Z', T0)).toBe(600);
    expect(remainingSeconds('2026-12-27T10:00:00.500Z', T0)).toBe(1);
    expect(remainingSeconds('2026-12-27T09:59:00.000Z', T0)).toBe(0);
    expect(remainingSeconds(new Date(T0 + 30_000), T0)).toBe(30);
    expect(remainingSeconds('not-a-date', T0)).toBe(0);
  });

  it('classifies urgency bands at the documented thresholds', () => {
    expect(COUNTDOWN_WARN_SECONDS).toBe(120);
    expect(COUNTDOWN_URGENT_SECONDS).toBe(30);
    expect(countdownUrgency(600)).toBe('normal');
    expect(countdownUrgency(121)).toBe('normal');
    expect(countdownUrgency(120)).toBe('warning');
    expect(countdownUrgency(31)).toBe('warning');
    expect(countdownUrgency(30)).toBe('urgent');
    expect(countdownUrgency(1)).toBe('urgent');
    expect(countdownUrgency(0)).toBe('expired');
    expect(countdownUrgency(-5)).toBe('expired');
  });

  it('formatCountdown renders Persian mm:ss and clamps negatives', () => {
    expect(formatCountdown(599)).toBe('۰۹:۵۹');
    expect(formatCountdown(65)).toBe('۰۱:۰۵');
    expect(formatCountdown(30)).toBe('۰۰:۳۰');
    expect(formatCountdown(0)).toBe('۰۰:۰۰');
    expect(formatCountdown(-10)).toBe('۰۰:۰۰');
    expect(formatCountdown(3599)).toBe('۵۹:۵۹');
    expect(formatCountdown(599)).not.toMatch(/[0-9]/);
  });

  it('announces each threshold exactly once', () => {
    let state = INITIAL_COUNTDOWN_STATE;

    const calm = advanceCountdown(state, 600);
    expect(calm.announcement).toBeNull();
    expect(calm.urgency).toBe('normal');
    state = calm.state;

    const warn = advanceCountdown(state, 120);
    expect(warn.announcement).toBe('twoMinutes');
    expect(warn.urgency).toBe('warning');
    expect(warn.expired).toBe(false);
    state = warn.state;

    expect(advanceCountdown(state, 119).announcement).toBeNull();
    expect(advanceCountdown(state, 60).announcement).toBeNull();

    const urgent = advanceCountdown(state, 30);
    expect(urgent.announcement).toBe('thirtySeconds');
    expect(urgent.urgency).toBe('urgent');
    state = urgent.state;

    expect(advanceCountdown(state, 29).announcement).toBeNull();

    const expired = advanceCountdown(state, 0);
    expect(expired.announcement).toBe('expired');
    expect(expired.expired).toBe(true);
    expect(expired.urgency).toBe('expired');
    state = expired.state;

    expect(advanceCountdown(state, 0).announcement).toBeNull();
    expect(advanceCountdown(state, -3).announcement).toBeNull();
  });

  it('fires only the most urgent announcement when a tick jumps thresholds', () => {
    const jumpedToUrgent = advanceCountdown(INITIAL_COUNTDOWN_STATE, 10);
    expect(jumpedToUrgent.announcement).toBe('thirtySeconds');
    expect(jumpedToUrgent.state).toEqual({
      announcedTwoMinutes: true,
      announcedThirtySeconds: true,
      announcedExpired: false,
    });
    expect(advanceCountdown(jumpedToUrgent.state, 5).announcement).toBeNull();

    const jumpedToExpired = advanceCountdown(INITIAL_COUNTDOWN_STATE, 0);
    expect(jumpedToExpired.announcement).toBe('expired');
    expect(jumpedToExpired.state.announcedTwoMinutes).toBe(true);
    expect(jumpedToExpired.state.announcedThirtySeconds).toBe(true);
    expect(jumpedToExpired.state.announcedExpired).toBe(true);
  });

  it('provides the Persian announcement copy', () => {
    expect(COUNTDOWN_ANNOUNCEMENTS.twoMinutes).toBe('دو دقیقه تا پایان مهلت رزرو باقی مانده است.');
    expect(COUNTDOWN_ANNOUNCEMENTS.thirtySeconds).toBe('سی ثانیه تا پایان مهلت رزرو باقی مانده است.');
    expect(COUNTDOWN_ANNOUNCEMENTS.expired).toBe('زمان نگه‌داری تمام شد. صندلی‌ها آزاد شدند.');
  });
});
