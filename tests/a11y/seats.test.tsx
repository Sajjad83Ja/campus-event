// @vitest-environment jsdom
// @R52 — SeatMap: role=grid with row/rowheader/gridcell, Persian aria-labels, aria-pressed /
// aria-disabled, roving tabindex, RTL-aware arrow keys + Home/End, Enter/Space toggling,
// max-selectable cap, legend text for every status.
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SeatMap, SEAT_MAP_LABEL } from '../../src/web/src/components/SeatMap';
import type { SeatMapSeat } from '../../src/web/src/components/SeatMap';

/** 3 rows (A, B, C → ردیف ۱..۳) × 4 seats, with held and sold seats mixed in. */
const FIXTURE: SeatMapSeat[] = [
  { id: 'A1', label: 'A-1', rowLabel: 'A', seatNumber: 1, status: 'available' },
  { id: 'A2', label: 'A-2', rowLabel: 'A', seatNumber: 2, status: 'available' },
  { id: 'A3', label: 'A-3', rowLabel: 'A', seatNumber: 3, status: 'held' },
  { id: 'A4', label: 'A-4', rowLabel: 'A', seatNumber: 4, status: 'sold' },
  { id: 'B1', label: 'B-1', rowLabel: 'B', seatNumber: 1, status: 'available' },
  { id: 'B2', label: 'B-2', rowLabel: 'B', seatNumber: 2, status: 'available' },
  { id: 'B3', label: 'B-3', rowLabel: 'B', seatNumber: 3, status: 'available' },
  { id: 'B4', label: 'B-4', rowLabel: 'B', seatNumber: 4, status: 'available' },
  { id: 'C1', label: 'C-1', rowLabel: 'C', seatNumber: 1, status: 'sold' },
  { id: 'C2', label: 'C-2', rowLabel: 'C', seatNumber: 2, status: 'available' },
  { id: 'C3', label: 'C-3', rowLabel: 'C', seatNumber: 3, status: 'available' },
  { id: 'C4', label: 'C-4', rowLabel: 'C', seatNumber: 4, status: 'held' },
];

function seatButton(id: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(`[data-seat-id="${id}"]`);
  if (!button) throw new Error(`Seat ${id} not rendered`);
  return button;
}

function renderMap(overrides: Partial<React.ComponentProps<typeof SeatMap>> = {}) {
  const onToggle = vi.fn();
  const props: React.ComponentProps<typeof SeatMap> = {
    seats: FIXTURE,
    selectedIds: [],
    onToggle,
    maxSelectable: 6,
    ...overrides,
  };
  const view = render(<SeatMap {...props} />);
  return { ...view, onToggle };
}

beforeEach(() => {
  document.documentElement.setAttribute('dir', 'rtl');
  document.documentElement.setAttribute('lang', 'fa');
});

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('dir');
  document.documentElement.removeAttribute('lang');
});

describe('SeatMap semantics and labels (@R52)', () => {
  it('renders an ARIA grid named «نقشه صندلی‌ها» with one row per rowLabel', () => {
    renderMap();
    const grid = screen.getByRole('grid', { name: SEAT_MAP_LABEL });
    expect(grid).toHaveAttribute('aria-label', 'نقشه صندلی‌ها');
    const rows = within(grid).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('ردیف ۱');
    expect(within(rows[1]!).getByRole('rowheader')).toHaveTextContent('ردیف ۲');
    expect(within(rows[2]!).getByRole('rowheader')).toHaveTextContent('ردیف ۳');
    expect(within(grid).getAllByRole('gridcell')).toHaveLength(12);
  });

  it('gives every seat a button with the Persian aria-label pattern', () => {
    renderMap();
    expect(seatButton('B2')).toHaveAttribute('aria-label', 'ردیف ۲، صندلی ۲، در دسترس');
    expect(seatButton('A3')).toHaveAttribute('aria-label', 'ردیف ۱، صندلی ۳، رزروشده');
    expect(seatButton('C1')).toHaveAttribute('aria-label', 'ردیف ۳، صندلی ۱، فروخته‌شده');
    // Visible label is just the seat number in Persian digits.
    expect(seatButton('B2')).toHaveTextContent('۲');
    // Every seat is a real <button type="button"> inside a gridcell.
    const cell = seatButton('B2').closest('[role="gridcell"]');
    expect(cell).not.toBeNull();
    expect(seatButton('B2')).toHaveAttribute('type', 'button');
  });

  it('marks held/sold seats aria-disabled="true" and available seats aria-pressed', () => {
    renderMap({ selectedIds: ['B2'] });
    expect(seatButton('A3')).toHaveAttribute('aria-disabled', 'true');
    expect(seatButton('A4')).toHaveAttribute('aria-disabled', 'true');
    expect(seatButton('C4')).toHaveAttribute('aria-disabled', 'true');
    expect(seatButton('A3')).not.toHaveAttribute('aria-pressed');
    expect(seatButton('A4')).not.toHaveAttribute('aria-pressed');

    expect(seatButton('B2')).toHaveAttribute('aria-pressed', 'true');
    expect(seatButton('B2')).toHaveAttribute('aria-label', 'ردیف ۲، صندلی ۲، انتخاب شما');
    expect(seatButton('B3')).toHaveAttribute('aria-pressed', 'false');
    expect(seatButton('B3')).not.toHaveAttribute('aria-disabled');
  });

  it('sorts rows and seats naturally even when input is unordered', () => {
    const shuffled = [...FIXTURE].reverse();
    renderMap({ seats: shuffled });
    const rows = screen.getAllByRole('row');
    expect(within(rows[0]!).getByRole('rowheader')).toHaveTextContent('ردیف ۱');
    const firstRowButtons = within(rows[0]!).getAllByRole('button');
    expect(firstRowButtons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'ردیف ۱، صندلی ۱، در دسترس',
      'ردیف ۱، صندلی ۲، در دسترس',
      'ردیف ۱، صندلی ۳، رزروشده',
      'ردیف ۱، صندلی ۴، فروخته‌شده',
    ]);
  });

  it('shows a legend with text for all four statuses (not colour only)', () => {
    renderMap();
    const legend = screen.getByRole('list', { name: 'راهنمای وضعیت صندلی‌ها' });
    const items = within(legend).getAllByRole('listitem').map((li) => li.textContent?.trim());
    expect(items).toEqual(['در دسترس', 'انتخاب شما', 'رزرو موقت', 'فروخته‌شده']);
    // Shapes/patterns accompany the text: swatches carry state classes.
    expect(legend.querySelectorAll('.seat-map__swatch--selected')).toHaveLength(1);
    expect(legend.querySelectorAll('.seat-map__swatch--held')).toHaveLength(1);
    expect(legend.querySelectorAll('.seat-map__swatch--sold')).toHaveLength(1);
  });

  it('renders nothing when there are no seats', () => {
    const { container } = renderMap({ seats: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('exposes aria-busy while refetching', () => {
    renderMap({ busy: true });
    expect(screen.getByRole('grid')).toHaveAttribute('aria-busy', 'true');
  });

  it('marks the Persian key names in the hint as plain <kbd> elements, with no Latin text (@R49)', () => {
    renderMap();
    const hint = document.querySelector('.seat-map__hint');
    expect(hint).not.toBeNull();
    const keys = Array.from(hint!.querySelectorAll('kbd'));
    expect(keys.map((k) => k.textContent)).toEqual(['اینتر', 'فاصله']);
    // Key names are Persian and stay in the RTL flow: no dir="ltr" isolation on the <kbd>
    // elements or anywhere in the hint. This also keeps the event-detail page Latin-free so
    // it never requests Vazirmatn-latin.woff2 (DEF-01).
    for (const key of keys) expect(key).not.toHaveAttribute('dir');
    expect(hint!.querySelectorAll('[dir]')).toHaveLength(0);
    // The whole hint, key caps included, contains no Latin letters.
    expect(hint!.textContent).not.toMatch(/[A-Za-z]/);
    // Visible text still reads as the original sentence.
    expect(hint!.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'با کلیدهای جهت‌دار بین صندلی‌ها جابه‌جا شوید؛ با اینتر یا فاصله انتخاب کنید.',
    );
  });
});

describe('SeatMap roving tabindex and keyboard navigation (@R52)', () => {
  it('makes exactly one seat tabbable: the selected seat first, else the first available', () => {
    const { unmount } = renderMap();
    let tabbable = Array.from(document.querySelectorAll<HTMLButtonElement>('.seat')).filter(
      (b) => b.tabIndex === 0,
    );
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]?.dataset.seatId).toBe('A1');
    unmount();

    renderMap({ selectedIds: ['B3'] });
    tabbable = Array.from(document.querySelectorAll<HTMLButtonElement>('.seat')).filter(
      (b) => b.tabIndex === 0,
    );
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]?.dataset.seatId).toBe('B3');
  });

  it('moves with RTL-aware ArrowLeft (next) / ArrowRight (previous) and ArrowUp/ArrowDown', () => {
    renderMap();
    const a1 = seatButton('A1');
    a1.focus();
    expect(a1).toHaveFocus();

    // RTL: ArrowLeft moves to the next seat in reading order (seat 2), ArrowRight goes back.
    fireEvent.keyDown(a1, { key: 'ArrowLeft' });
    expect(seatButton('A2')).toHaveFocus();
    fireEvent.keyDown(seatButton('A2'), { key: 'ArrowRight' });
    expect(seatButton('A1')).toHaveFocus();

    // Down/Up keep the column.
    fireEvent.keyDown(seatButton('A1'), { key: 'ArrowDown' });
    expect(seatButton('B1')).toHaveFocus();
    fireEvent.keyDown(seatButton('B1'), { key: 'ArrowDown' });
    expect(seatButton('C1')).toHaveFocus();
    fireEvent.keyDown(seatButton('C1'), { key: 'ArrowUp' });
    expect(seatButton('B1')).toHaveFocus();

    // Roving tabindex follows focus: still exactly one tabbable seat.
    const tabbable = Array.from(document.querySelectorAll<HTMLButtonElement>('.seat')).filter(
      (b) => b.tabIndex === 0,
    );
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]?.dataset.seatId).toBe('B1');
  });

  it('moves over held/sold seats without skipping them, and does not toggle them', () => {
    const { onToggle } = renderMap();
    seatButton('A2').focus();
    fireEvent.keyDown(seatButton('A2'), { key: 'ArrowLeft' });
    expect(seatButton('A3')).toHaveFocus(); // held
    fireEvent.keyDown(seatButton('A3'), { key: 'ArrowLeft' });
    expect(seatButton('A4')).toHaveFocus(); // sold

    fireEvent.keyDown(seatButton('A3'), { key: 'Enter' });
    fireEvent.keyDown(seatButton('A3'), { key: ' ' });
    fireEvent.click(seatButton('A3'));
    fireEvent.keyDown(seatButton('A4'), { key: 'Enter' });
    fireEvent.click(seatButton('A4'));
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('Home/End jump to the first/last seat of the current row', () => {
    renderMap();
    seatButton('B2').focus();
    fireEvent.keyDown(seatButton('B2'), { key: 'End' });
    expect(seatButton('B4')).toHaveFocus();
    fireEvent.keyDown(seatButton('B4'), { key: 'Home' });
    expect(seatButton('B1')).toHaveFocus();
  });

  it('Enter and Space call onToggle for an available seat', () => {
    const { onToggle } = renderMap();
    const b3 = seatButton('B3');
    b3.focus();
    fireEvent.keyDown(b3, { key: 'Enter' });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'B3', rowLabel: 'B', seatNumber: 3 }));

    fireEvent.keyDown(b3, { key: ' ' });
    expect(onToggle).toHaveBeenCalledTimes(2);

    fireEvent.click(b3);
    expect(onToggle).toHaveBeenCalledTimes(3);
  });

  it('blocks selecting beyond maxSelectable but still allows deselecting a selected seat', () => {
    const { onToggle } = renderMap({ selectedIds: ['A1', 'A2'], maxSelectable: 2 });

    // Available but unselected at the cap: aria-disabled, activation is a no-op.
    const b4 = seatButton('B4');
    expect(b4).toHaveAttribute('aria-disabled', 'true');
    b4.focus();
    fireEvent.keyDown(b4, { key: 'Enter' });
    fireEvent.click(b4);
    expect(onToggle).not.toHaveBeenCalled();

    // Selected seats remain toggleable so the user can free a slot.
    const a1 = seatButton('A1');
    expect(a1).not.toHaveAttribute('aria-disabled');
    a1.focus();
    fireEvent.keyDown(a1, { key: 'Enter' });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onToggle).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'A1' }));
  });

  it('does not call onToggle for any seat when the map is disabled or busy', () => {
    const { onToggle, unmount } = renderMap({ disabled: true });
    expect(seatButton('A1')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(seatButton('A1'));
    expect(onToggle).not.toHaveBeenCalled();
    unmount();

    const busy = renderMap({ busy: true });
    fireEvent.click(seatButton('A1'));
    expect(busy.onToggle).not.toHaveBeenCalled();
  });
});
