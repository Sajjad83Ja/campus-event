// Accessible tabs (B6): role="tablist" / role="tab" / role="tabpanel".
//   - roving tabindex (only the selected tab is tabbable)
//   - ArrowLeft/ArrowRight move in RTL reading order (ArrowLeft = next, ArrowRight = previous),
//     ArrowUp/ArrowDown likewise, Home/End jump to first/last; selection follows focus
//   - aria-selected, aria-controls, aria-labelledby, tabIndex=0 on the active panel
// Usage:
//   <Tabs ariaLabel="ورود یا ثبت‌نام" items={[{ id: 'login', label: 'ورود', content: <LoginForm/> }, …]} />
import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

import { cx } from '../../lib/cx';

export interface TabItem {
  id: string;
  label: ReactNode;
  content: ReactNode;
  /** Optional disabled tab. */
  disabled?: boolean;
}

export interface TabsProps {
  items: readonly TabItem[];
  /** Controlled value; when omitted the component manages its own state. */
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name for the tablist. */
  ariaLabel: string;
  /** Visual variant: default (border on --border) or ink (playbill rule on --ink). */
  variant?: 'default' | 'ink';
  className?: string;
  panelClassName?: string;
}

export function Tabs({
  items,
  value,
  defaultValue,
  onValueChange,
  ariaLabel,
  variant = 'default',
  className,
  panelClassName,
}: TabsProps) {
  const baseId = useId();
  const firstEnabled = items.find((item) => !item.disabled)?.id ?? items[0]?.id ?? '';
  const [internal, setInternal] = useState(defaultValue ?? firstEnabled);
  const selected = value ?? internal;
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const select = (id: string) => {
    if (value === undefined) setInternal(id);
    onValueChange?.(id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const enabled = items
      .map((item, i) => ({ item, i }))
      .filter(({ item }) => !item.disabled);
    const currentPos = enabled.findIndex(({ i }) => i === index);
    if (currentPos === -1) return;

    let nextPos: number | null = null;
    switch (event.key) {
      // RTL: inline-start is right. ArrowLeft moves forward (next tab), ArrowRight back.
      case 'ArrowLeft':
      case 'ArrowDown':
        nextPos = (currentPos + 1) % enabled.length;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        nextPos = (currentPos - 1 + enabled.length) % enabled.length;
        break;
      case 'Home':
        nextPos = 0;
        break;
      case 'End':
        nextPos = enabled.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = enabled[nextPos];
    if (!target) return;
    select(target.item.id);
    tabRefs.current[target.item.id]?.focus();
  };

  const tabId = (id: string) => `${baseId}-tab-${id}`;
  const panelId = (id: string) => `${baseId}-panel-${id}`;

  return (
    <div className={cx('tabs-root', className)}>
      <div className={cx('tabs', variant === 'ink' && 'tabs--ink')} role="tablist" aria-label={ariaLabel}>
        {items.map((item, index) => {
          const isSelected = item.id === selected;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabRefs.current[item.id] = node;
              }}
              type="button"
              role="tab"
              id={tabId(item.id)}
              className="tab"
              aria-selected={isSelected}
              aria-controls={panelId(item.id)}
              tabIndex={isSelected ? 0 : -1}
              disabled={item.disabled}
              onClick={() => select(item.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {items.map((item) => {
        const isSelected = item.id === selected;
        return (
          <div
            key={item.id}
            role="tabpanel"
            id={panelId(item.id)}
            aria-labelledby={tabId(item.id)}
            className={cx('tab-panel', panelClassName)}
            tabIndex={0}
            hidden={!isSelected}
          >
            {isSelected ? item.content : null}
          </div>
        );
      })}
    </div>
  );
}
