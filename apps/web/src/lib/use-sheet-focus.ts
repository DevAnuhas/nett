'use client';
import { useCallback, useRef } from 'react';

export interface SheetFocusHandlers {
  handleOpenAutoFocus: (event: Event) => void;
  handleCloseAutoFocus: (event: Event) => void;
}

/**
 * Focus for a sheet or dialog opened from state rather than a Radix trigger (Radix returns focus
 * only to its own Trigger, so these would leave it on the page body when they close).
 *
 * On open: remembers the control that opened it, and focuses the element marked `data-autofocus`
 * inside, if any (else Radix or vaul focus the first control). On close: returns focus to the
 * remembered control while it is still on the page.
 */
export function useSheetFocus(): SheetFocusHandlers {
  const returnTo = useRef<HTMLElement | null>(null);
  const handleOpenAutoFocus = useCallback((event: Event) => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const content = event.target instanceof HTMLElement ? event.target : null;
    const first = content?.querySelector<HTMLElement>('[data-autofocus]') ?? null;
    if (first === null) return;
    event.preventDefault();
    first.focus();
  }, []);
  const handleCloseAutoFocus = useCallback((event: Event) => {
    const target = returnTo.current;
    returnTo.current = null;
    if (target === null || !target.isConnected) return;
    event.preventDefault();
    target.focus();
  }, []);
  return { handleOpenAutoFocus, handleCloseAutoFocus };
}
