// Accessible modal dialog (B6) built on role="dialog" aria-modal="true" (works in jsdom too).
//   - focus moves into the dialog on open (first focusable or the dialog itself)
//   - Tab / Shift+Tab are trapped inside (lib/a11y trapTabKey)
//   - Escape closes; backdrop click closes unless closeOnBackdrop={false}
//   - focus returns to the element that opened it on close
// Usage: <Dialog open={open} onClose={() => setOpen(false)} title="لغو رویداد" actions={…}>…</Dialog>
import { useCallback, useEffect, useId, useRef } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { getFocusableElements, trapTabKey } from '../../lib/a11y';
import { cx } from '../../lib/cx';

export const DIALOG_CLOSE_LABEL = 'بستن';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** Optional id for aria-labelledby (generated when omitted). */
  titleId?: string;
  /** Optional description node id (aria-describedby). */
  describedBy?: string;
  children?: ReactNode;
  /** Footer action buttons (rendered inside .dialog__actions). */
  actions?: ReactNode;
  /** Close when the backdrop is clicked (default true). */
  closeOnBackdrop?: boolean;
  /** Show the header close button (default true). */
  showClose?: boolean;
  className?: string;
}

export function Dialog({
  open,
  onClose,
  title,
  titleId,
  describedBy,
  children,
  actions,
  closeOnBackdrop = true,
  showClose = true,
  className,
}: DialogProps) {
  const generatedId = useId();
  const resolvedTitleId = titleId ?? `dialog-title-${generatedId}`;
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  // Remember the opener, move focus in, restore on close.
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    restoreFocusRef.current = previous instanceof HTMLElement ? previous : null;

    const dialog = dialogRef.current;
    if (dialog) {
      const focusable = getFocusableElements(dialog);
      const target = focusable[0] ?? dialog;
      target.focus();
    }

    return () => {
      const toRestore = restoreFocusRef.current;
      restoreFocusRef.current = null;
      if (toRestore && document.contains(toRestore)) {
        toRestore.focus();
      }
    };
  }, [open]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        onClose();
        return;
      }
      trapTabKey(event.nativeEvent, dialog);
    },
    [onClose],
  );

  const handleBackdropClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (!closeOnBackdrop) return;
      if (event.target === event.currentTarget) onClose();
    },
    [closeOnBackdrop, onClose],
  );

  if (!open) return null;
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="dialog-backdrop" onMouseDown={handleBackdropClick} data-testid="dialog-backdrop">
      <div
        ref={dialogRef}
        className={cx('dialog', className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={resolvedTitleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className="dialog__head">
          <h2 className="dialog__title" id={resolvedTitleId}>
            {title}
          </h2>
          {showClose ? (
            <button
              type="button"
              className="dialog__close"
              aria-label={DIALOG_CLOSE_LABEL}
              onClick={onClose}
            >
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          ) : null}
        </div>
        {children != null ? <div className="dialog__body">{children}</div> : null}
        {actions ? <div className="dialog__actions">{actions}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
