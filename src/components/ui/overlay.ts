import { useEffect, useRef, type RefObject } from 'react';

/**
 * Shared behaviour for anything that opens over the page (Modal, Drawer):
 *  - Escape closes only the top-most overlay, so a confirm opened over a modal
 *    closes alone instead of taking the modal with it;
 *  - Tab and Shift+Tab stay inside the overlay;
 *  - focus moves in on open and back to whatever opened it on close;
 *  - the page behind does not scroll.
 * Escape an inner control already handled (a dropdown marks it with
 * preventDefault) is left alone.
 */

const stack: symbol[] = [];

// The element focused before the current one. A dialog whose button takes focus
// on mount (autoFocus) has already moved focus by the time its effect runs, so
// "what opened me" is the one before.
let lastFocused: HTMLElement | null = null;
let previousFocused: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener(
    'focusin',
    e => {
      previousFocused = lastFocused;
      lastFocused = e.target as HTMLElement;
    },
    true,
  );
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    el => el.offsetParent !== null || el === document.activeElement,
  );
}

export function useOverlay(
  open: boolean,
  panelRef: RefObject<HTMLElement | null>,
  onRequestClose: () => void,
) {
  const closeRef = useRef(onRequestClose);
  closeRef.current = onRequestClose;

  useEffect(() => {
    if (!open) return;
    const id = Symbol('overlay');
    stack.push(id);
    const active = document.activeElement as HTMLElement | null;
    const opener = active && panelRef.current?.contains(active) ? previousFocused : active;

    // Focus in: an element marked autofocus, else the first control that is
    // not the close button, else the panel itself.
    const t = window.setTimeout(() => {
      const panel = panelRef.current;
      if (!panel || panel.contains(document.activeElement)) return;
      const marked = panel.querySelector<HTMLElement>('[autofocus], [data-autofocus]');
      // Never straight into editable report text: focusing it starts an edit.
      const first = focusables(panel).find(el => !el.hasAttribute('data-overlay-close') && !el.isContentEditable);
      (marked ?? first ?? panel).focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key === 'Tab') {
        const panel = panelRef.current;
        if (!panel) return;
        const items = focusables(panel);
        if (items.length === 0) {
          e.preventDefault();
          panel.focus();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || !panel.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keydown', onKeyDown);
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      if (stack.length === 0) document.body.style.overflow = prevOverflow;
      // Back to whatever opened it, if it is still on the page.
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [open, panelRef]);
}
