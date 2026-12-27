// Seat selection helpers for the event detail page (R15, R52). Pure functions so the page,
// tests and B8 (checkout / hold flows) can share the same rules:
//   - at most MAX_SEATS_PER_HOLD (6) seats per hold
//   - selection lives in client state until POST /api/holds, mirrored to ?seats=id1,id2 so that
//     login redirects (401 -> /login?next=<path+search>) and refreshes restore it (R9, WCAG 3.3.7)
//   - conflict labels from 409 SEAT_UNAVAILABLE (details.conflicts, e.g. "A-2") are shown in
//     Persian seat notation via formatSeatLabelFromCode («ردیف ۱، صندلی ۲»).
import { MAX_SEATS_PER_HOLD } from '@shared/constants';

import type { Seat } from '../../api/types.gen';
import { formatSeatLabelFromCode, toPersianDigits } from '../../lib/format';

export const MAX_SELECTABLE_SEATS = MAX_SEATS_PER_HOLD;

/** Inline message shown when the 6-seat cap is reached (R15). */
export const SEAT_CAP_MESSAGE = `حداکثر ${toPersianDigits(MAX_SELECTABLE_SEATS)} صندلی در هر رزرو`;

/** Splits a `?seats=id1,id2` value into unique, non-empty ids (order preserved). */
export function parseSeatsParam(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const part of raw.split(',')) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Serialises selected ids for the `seats` query param; null when nothing is selected. */
export function serializeSeatsParam(ids: readonly string[]): string | null {
  return ids.length > 0 ? ids.join(',') : null;
}

/**
 * Validates `?seats=` ids against the loaded event: only ids that exist and are currently
 * available survive, order preserved, duplicates dropped, capped at MAX_SELECTABLE_SEATS.
 */
export function restoreSelection(rawIds: readonly string[], seats: readonly Seat[]): string[] {
  const available = new Set(
    seats.filter((seat) => seat.status === 'available').map((seat) => seat.id),
  );
  const restored: string[] = [];
  for (const id of rawIds) {
    if (available.has(id) && !restored.includes(id)) restored.push(id);
    if (restored.length >= MAX_SELECTABLE_SEATS) break;
  }
  return restored;
}

export type ToggleSeatResult =
  | { kind: 'added'; selectedIds: string[] }
  | { kind: 'removed'; selectedIds: string[] }
  | { kind: 'cap-reached'; selectedIds: string[] }
  | { kind: 'unavailable'; selectedIds: string[] };

/** Pure toggle with the 6-seat cap: returns a discriminated result so the page can react. */
export function toggleSeatSelection(
  selectedIds: readonly string[],
  seat: Pick<Seat, 'id' | 'status'>,
): ToggleSeatResult {
  if (selectedIds.includes(seat.id)) {
    return { kind: 'removed', selectedIds: selectedIds.filter((id) => id !== seat.id) };
  }
  if (seat.status !== 'available') {
    return { kind: 'unavailable', selectedIds: [...selectedIds] };
  }
  if (selectedIds.length >= MAX_SELECTABLE_SEATS) {
    return { kind: 'cap-reached', selectedIds: [...selectedIds] };
  }
  return { kind: 'added', selectedIds: [...selectedIds, seat.id] };
}

/** Maps 409 SEAT_UNAVAILABLE conflict labels (e.g. "A-2") to display labels. */
export function formatConflictLabels(conflicts: readonly string[] | undefined): string[] {
  return (conflicts ?? []).map((label) => formatSeatLabelFromCode(label));
}

/** Persian message for 409 SEAT_UNAVAILABLE naming the conflicting seats. */
export function seatUnavailableMessage(conflicts: readonly string[] | undefined): string {
  const labels = formatConflictLabels(conflicts);
  if (labels.length === 0) {
    return 'صندلی انتخاب‌شده دیگر در دسترس نیست. صندلی دیگری انتخاب کنید.';
  }
  return `صندلی ${labels.join('، ')} دیگر در دسترس نیست. صندلی دیگری انتخاب کنید.`;
}

/** Base sentence for 429 HOLD_LIMIT (the retry hint is appended separately in the UI). */
export const HOLD_LIMIT_BASE_MESSAGE =
  'حداکثر تعداد رزرو هم‌زمان فعال است؛ یکی از رزروهای فعال را لغو کنید.';

/** Optional retry hint for 429 HOLD_LIMIT when the API sent retryAfterSeconds. */
export function holdLimitRetryHint(retryAfterSeconds?: number): string | null {
  if (
    typeof retryAfterSeconds !== 'number' ||
    !Number.isFinite(retryAfterSeconds) ||
    retryAfterSeconds <= 0
  ) {
    return null;
  }
  return `پس از ${toPersianDigits(Math.ceil(retryAfterSeconds))} ثانیه دوباره تلاش کنید.`;
}

/** Persian message for 429 HOLD_LIMIT (optionally mentioning retryAfterSeconds). */
export function holdLimitMessage(retryAfterSeconds?: number): string {
  const hint = holdLimitRetryHint(retryAfterSeconds);
  return hint ? `${HOLD_LIMIT_BASE_MESSAGE} ${hint}` : HOLD_LIMIT_BASE_MESSAGE;
}

/** Return path used as `?next=` after a guest hold click or a 401: `/events/:id?seats=a,b`. */
export function buildEventReturnPath(eventId: string, seatIds: readonly string[]): string {
  const seats = serializeSeatsParam(seatIds);
  return `/events/${encodeURIComponent(eventId)}${seats ? `?seats=${seats}` : ''}`;
}

/** `/login?next=<encoded /events/:id?seats=…>` preserving the selected seats across auth. */
export function buildLoginPathForEvent(eventId: string, seatIds: readonly string[]): string {
  return `/login?next=${encodeURIComponent(buildEventReturnPath(eventId, seatIds))}`;
}

/** Total price for the current selection: price per seat × seat count (Toman). */
export function selectionTotalToman(priceToman: number, seatCount: number): number {
  return priceToman * seatCount;
}
