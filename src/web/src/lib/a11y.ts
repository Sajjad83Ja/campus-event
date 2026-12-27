// Small DOM accessibility helpers shared by the shell and feature pages (design §10).
// Framework-light and safe to call in jsdom tests.

export const MAIN_CONTENT_ID = 'main';
export const SKIP_LINK_LABEL = 'رفتن به محتوای اصلی';

export type LivePoliteness = 'polite' | 'assertive';

/** Moves keyboard focus to an element if it is focusable. Returns true when focus landed. */
export function focusElement(element: Element | null | undefined): boolean {
  if (typeof HTMLElement === 'undefined' || !(element instanceof HTMLElement)) return false;
  element.focus();
  return document.activeElement === element;
}

/** Focuses the element with the given id (e.g. a form field referenced by ErrorSummary). */
export function focusById(id: string, root: ParentNode = document): boolean {
  const element = root.querySelector<HTMLElement>(`[id="${id.replace(/["\\]/g, '\\$&')}"]`);
  return focusElement(element);
}

/** Focuses the first field marked aria-invalid="true"; returns it or null. */
export function focusFirstInvalidField(root: ParentNode = document): HTMLElement | null {
  const element = root.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (element) element.focus();
  return element;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]',
].join(', ');

/** Focusable descendants in DOM order (for dialog focus management in B6's Dialog). */
export function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.hasAttribute('hidden') &&
      element.getAttribute('aria-hidden') !== 'true' &&
      !element.hasAttribute('inert'),
  );
}

/** Keeps Tab / Shift+Tab inside `root` (call from a keydown handler on the dialog). */
export function trapTabKey(event: KeyboardEvent, root: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const focusable = getFocusableElements(root);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) {
    event.preventDefault();
    root.focus();
    return;
  }
  const active = document.activeElement;
  if (event.shiftKey) {
    if (active === first || active === root || !root.contains(active)) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last || !root.contains(active)) {
    event.preventDefault();
    first.focus();
  }
}

function createLiveRegion(politeness: LivePoliteness): HTMLElement {
  const region = document.createElement('div');
  region.className = 'sr-only';
  region.dataset.liveRegion = politeness;
  region.setAttribute('aria-live', politeness);
  region.setAttribute('aria-atomic', 'true');
  // CSSOM assignments (not a style attribute) keep the region visually hidden even before
  // base.css loads, and are permitted by the strict `style-src 'self'` CSP.
  region.style.position = 'absolute';
  region.style.width = '1px';
  region.style.height = '1px';
  region.style.margin = '-1px';
  region.style.padding = '0';
  region.style.overflow = 'hidden';
  region.style.clip = 'rect(0 0 0 0)';
  region.style.whiteSpace = 'nowrap';
  region.style.border = '0';
  document.body.appendChild(region);
  return region;
}

/**
 * Announces a message to assistive technology through a shared visually-hidden live region.
 * Polite by default; use 'assertive' only for time-critical outcomes.
 */
export function announce(message: string, politeness: LivePoliteness = 'polite'): void {
  if (typeof document === 'undefined' || !message) return;
  const selector = `[data-live-region="${politeness}"]`;
  let region = document.querySelector<HTMLElement>(selector);
  if (!region) region = createLiveRegion(politeness);
  region.textContent = message;
}

/** True when the user asked for reduced motion (art direction §5). */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
