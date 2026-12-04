'use client';
import { useCallback, useRef } from 'react';

export interface SheetFocusHandlers {
  handleOpenAutoFocus: (event: Event) => void;
  handleCloseAutoFocus: (event: Event) => void;
  /**
   * Sends focus to `target` when the sheet closes, instead of back to the control that opened it:
   * for an action that shows its result elsewhere while its opener may be leaving the page (Undo
   * rule). When the sheet has closed already, focuses `target` at once.
   */
  focusOnClose: (target: HTMLElement) => void;
}

/**
 * Focus for a sheet or dialog opened from state rather than a Radix trigger (Radix returns focus
 * only to its own Trigger, so these would leave it on the page body when they close).
 *
 * On open: remembers the control that opened it, and focuses the element marked `data-autofocus`
 * inside, if any (else Radix or vaul focus the first control). On close: returns focus to the
 * remembered control while it is still on the page, or to the element `focusOnClose` named.
 */
export function useSheetFocus(): SheetFocusHandlers {
  const returnTo = useRef<HTMLElement | null>(null);
  // Between the sheet's open and close focus handling: until its close, focus is the sheet's to place.
  const open = useRef(false);
  const handleOpenAutoFocus = useCallback((event: Event) => {
    open.current = true;
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const content = event.target instanceof HTMLElement ? event.target : null;
    const first = content?.querySelector<HTMLElement>('[data-autofocus]') ?? null;
    if (first === null) return;
    event.preventDefault();
    first.focus();
  }, []);
  const handleCloseAutoFocus = useCallback((event: Event) => {
    open.current = false;
    const target = returnTo.current;
    returnTo.current = null;
    if (target === null || !target.isConnected) return;
    event.preventDefault();
    target.focus();
  }, []);
  const focusOnClose = useCallback((target: HTMLElement) => {
    if (open.current) {
      returnTo.current = target;
      return;
    }
    if (target.isConnected) target.focus();
  }, []);
  return { handleOpenAutoFocus, handleCloseAutoFocus, focusOnClose };
}
