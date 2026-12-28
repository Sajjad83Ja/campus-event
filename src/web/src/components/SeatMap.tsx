// Accessible seat map (B6, R52, design §10).
//
//   role="grid" aria-label="نقشه صندلی‌ها"
//     role="row" (one per rowLabel, natural order) -> role="rowheader" («ردیف ۱») + role="gridcell"
//       <button type="button"> per seat with aria-label «ردیف ۲، صندلی ۵، در دسترس»
//       (lib/format formatSeatAriaLabel; selected -> «…، انتخاب شما»)
//   - available seats: aria-pressed reflects selection; held/sold: aria-disabled="true" (focusable
//     for arrow navigation, activation is a no-op).
//   - roving tabindex: exactly one seat is tabbable (selected first, else first available);
//     ArrowLeft = next seat in RTL reading order, ArrowRight = previous, ArrowUp/Down = same
//     column, Home/End = first/last seat of the row, Enter/Space toggles selectable seats.
//   - selection cap: when selectedIds.length >= maxSelectable, unselected seats are marked
//     aria-disabled and do not call onToggle (the page shows the 6-seat cap message).
//   - status is conveyed by shape/pattern + glyph + legend text, never colour alone.
import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';

import type { SeatStatus } from '@shared/constants';

import { normalizeDigits, toPersianDigits } from '../lib/digits';
import { formatRowLabel, formatSeatAriaLabel } from '../lib/format';
import { cx } from '../lib/cx';

export interface SeatMapSeat {
  id: string;
  /** Stored label such as "A-1". */
  label: string;
  /** Stored row label (e.g. "A") — rendered as «ردیف ۱». */
  rowLabel: string;
  seatNumber: number;
  status: SeatStatus;
}

export interface SeatMapProps {
  seats: readonly SeatMapSeat[];
  selectedIds: readonly string[];
  onToggle: (seat: SeatMapSeat) => void;
  /** Maximum selectable seats (6 on the event page). Undefined = unlimited. */
  maxSelectable?: number;
  /** Disables all seats (e.g. event started/cancelled). */
  disabled?: boolean;
  /** Refetch in progress: aria-busy on the grid, activation paused. */
  busy?: boolean;
  /** Show the status legend (default true). */
  legend?: boolean;
  className?: string;
}

export const SEAT_MAP_LABEL = 'نقشه صندلی‌ها';
export const SEAT_MAP_STAGE_LABEL = 'صحنه';

/** Legend rows (order matches the visual swatches in components.css). */
export const SEAT_MAP_LEGEND = [
  { key: 'available', label: 'در دسترس' },
  { key: 'selected', label: 'انتخاب شما' },
  { key: 'held', label: 'رزرو موقت' },
  { key: 'sold', label: 'فروخته‌شده' },
] as const;

interface GridRow {
  rowLabel: string;
  headerLabel: string;
  seats: SeatMapSeat[];
}

function letterIndex(label: string): number | null {
  const trimmed = label.trim();
  if (!/^[A-Za-z]+$/.test(trimmed)) return null;
  let index = 0;
  for (const char of trimmed.toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index;
}

function rowSortKey(label: string): { kind: 'letter' | 'number' | 'other'; value: number } {
  const letter = letterIndex(label);
  if (letter !== null) return { kind: 'letter', value: letter };
  const latin = normalizeDigits(label.trim());
  if (/^\d+$/.test(latin)) return { kind: 'number', value: Number(latin) };
  return { kind: 'other', value: Number.POSITIVE_INFINITY };
}

function compareRowLabels(a: string, b: string): number {
  const ka = rowSortKey(a);
  const kb = rowSortKey(b);
  if (ka.kind === 'other' && kb.kind === 'other') return a.localeCompare(b, undefined, { numeric: true });
  if (ka.kind === 'other') return 1;
  if (kb.kind === 'other') return -1;
  if (ka.value !== kb.value) return ka.value - kb.value;
  return a.localeCompare(b);
}

function buildGridRows(seats: readonly SeatMapSeat[]): GridRow[] {
  const byRow = new Map<string, SeatMapSeat[]>();
  for (const seat of seats) {
    const key = seat.rowLabel;
    const bucket = byRow.get(key);
    if (bucket) bucket.push(seat);
    else byRow.set(key, [seat]);
  }
  const labels = [...byRow.keys()].sort(compareRowLabels);
  return labels.map((rowLabel) => ({
    rowLabel,
    headerLabel: `ردیف ${formatRowLabel(rowLabel)}`,
    seats: [...(byRow.get(rowLabel) ?? [])].sort((a, b) => a.seatNumber - b.seatNumber),
  }));
}

export function SeatMap({
  seats,
  selectedIds,
  onToggle,
  maxSelectable,
  disabled = false,
  busy = false,
  legend = true,
  className,
}: SeatMapProps) {
  const rows = useMemo(() => buildGridRows(seats), [seats]);
  const orderedSeats = useMemo(() => rows.flatMap((row) => row.seats), [rows]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());

  const atMax = maxSelectable !== undefined && selectedIds.length >= maxSelectable;

  const isSelectable = (seat: SeatMapSeat): boolean => {
    if (disabled || busy) return false;
    if (seat.status !== 'available') return false;
    if (selectedSet.has(seat.id)) return true;
    return !atMax;
  };

  // Roving tabindex: the last focused seat wins; otherwise the first selected seat,
  // otherwise the first available seat, otherwise the first seat.
  const tabbableId = useMemo(() => {
    if (activeId && orderedSeats.some((seat) => seat.id === activeId)) return activeId;
    const selected = orderedSeats.find((seat) => selectedSet.has(seat.id));
    if (selected) return selected.id;
    const available = orderedSeats.find((seat) => seat.status === 'available');
    if (available) return available.id;
    return orderedSeats[0]?.id ?? null;
  }, [activeId, orderedSeats, selectedSet]);

  const activate = (seat: SeatMapSeat) => {
    if (!isSelectable(seat)) return;
    onToggle(seat);
  };

  const focusSeat = (rowIndex: number, colIndex: number) => {
    const row = rows[rowIndex];
    if (!row || row.seats.length === 0) return;
    const clampedCol = Math.max(0, Math.min(colIndex, row.seats.length - 1));
    const target = row.seats[clampedCol];
    if (!target) return;
    setActiveId(target.id);
    buttonRefs.current.get(target.id)?.focus();
  };

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    seat: SeatMapSeat,
    rowIndex: number,
    colIndex: number,
  ) => {
    switch (event.key) {
      // RTL: inline-start is right; ArrowLeft moves forward (next seat), ArrowRight back.
      case 'ArrowLeft':
        event.preventDefault();
        focusSeat(rowIndex, colIndex + 1);
        return;
      case 'ArrowRight':
        event.preventDefault();
        focusSeat(rowIndex, colIndex - 1);
        return;
      case 'ArrowDown':
        event.preventDefault();
        focusSeat(rowIndex + 1, colIndex);
        return;
      case 'ArrowUp':
        event.preventDefault();
        focusSeat(rowIndex - 1, colIndex);
        return;
      case 'Home':
        event.preventDefault();
        focusSeat(rowIndex, 0);
        return;
      case 'End':
        event.preventDefault();
        focusSeat(rowIndex, (rows[rowIndex]?.seats.length ?? 1) - 1);
        return;
      case 'Enter':
      case ' ':
        // Handled explicitly so jsdom tests and browsers behave identically (and no double toggle).
        event.preventDefault();
        activate(seat);
        return;
      default:
        return;
    }
  };

  if (seats.length === 0) return null;

  return (
    <div className={cx('seat-map', className)}>
      {legend ? (
        <ul className="seat-map__legend" aria-label="راهنمای وضعیت صندلی‌ها">
          {SEAT_MAP_LEGEND.map((item) => (
            <li key={item.key}>
              <span className={cx('seat-map__swatch', `seat-map__swatch--${item.key}`)} aria-hidden="true" />
              {item.label}
            </li>
          ))}
        </ul>
      ) : null}

      <p className="seat-map__stage" aria-hidden="true">
        {SEAT_MAP_STAGE_LABEL}
      </p>

      <div className="seat-map__scroll">
        <div
          className="seat-map__grid"
          role="grid"
          aria-label={SEAT_MAP_LABEL}
          aria-busy={busy ? 'true' : undefined}
          aria-rowcount={rows.length}
        >
          {rows.map((row, rowIndex) => (
            <div className="seat-map__row" role="row" key={row.rowLabel}>
              <span className="seat-map__row-header" role="rowheader">
                {row.headerLabel}
              </span>
              {row.seats.map((seat, colIndex) => {
                const isSelected = selectedSet.has(seat.id);
                const selectable = isSelectable(seat);
                const seatDisabled = !selectable;
                const isTabbable = seat.id === tabbableId;
                return (
                  <span className="seat-map__cell" role="gridcell" key={seat.id}>
                    <button
                      ref={(node) => {
                        if (node) buttonRefs.current.set(seat.id, node);
                        else buttonRefs.current.delete(seat.id);
                      }}
                      type="button"
                      className={cx(
                        'seat',
                        `seat--${seat.status}`,
                        isSelected && 'seat--selected',
                      )}
                      aria-label={formatSeatAriaLabel(
                        { rowLabel: seat.rowLabel, seatNumber: seat.seatNumber, status: seat.status },
                        isSelected,
                      )}
                      aria-pressed={seat.status === 'available' ? isSelected : undefined}
                      aria-disabled={seatDisabled ? 'true' : undefined}
                      tabIndex={isTabbable ? 0 : -1}
                      data-seat-id={seat.id}
                      onClick={() => activate(seat)}
                      onFocus={() => setActiveId(seat.id)}
                      onKeyDown={(event) => handleKeyDown(event, seat, rowIndex, colIndex)}
                    >
                      {seat.status === 'sold' ? (
                        <span className="seat__glyph" aria-hidden="true">
                          ×
                        </span>
                      ) : (
                        <span className="seat__num" aria-hidden="true">
                          {toPersianDigits(seat.seatNumber)}
                        </span>
                      )}
                      {isSelected ? (
                        <span className="seat__glyph seat__glyph--check" aria-hidden="true">
                          ✓
                        </span>
                      ) : null}
                    </button>
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <p className="seat-map__foot">
        <span className="seat-map__hint">
          با کلیدهای جهت‌دار بین صندلی‌ها جابه‌جا شوید؛ با <kbd dir="ltr">Enter</kbd> یا{' '}
          <kbd dir="ltr">Space</kbd> انتخاب کنید.
        </span>
      </p>
    </div>
  );
}
