import { act, cleanup, fireEvent } from '@testing-library/react';
import { expect, vi } from 'vitest';

/** What a media query's change event tells its listener: the new answer, and which query it is. */
type ChangeListener = (event: { matches: boolean; media: string }) => void;

/**
 * Stubs matchMedia so every media query answers `wide`: true is the desktop layout (the 768 px
 * sheet query matches: centred dialogs), false the phone (bottom sheets). Undo with
 * vi.unstubAllGlobals().
 *
 * Returns `{ resize }`: when the answer changes, it gives each listener a change event (the new
 * answer and the listener's own query), as a window crossing the breakpoint does, for a sheet that
 * switches layout while open; resizing to the same answer tells no one. An object, not the
 * function itself, so `beforeEach(() => stubViewport(true))` keeps the stub: Vitest runs a
 * function a hook returns as its teardown.
 */
export function stubViewport(wide: boolean): { resize: (next: boolean) => void } {
  let current = wide;
  const listeners = new Set<{ listener: ChangeListener; media: string }>();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return current;
    },
    media: query,
    addEventListener: (_event: string, listener: ChangeListener) => {
      listeners.add({ listener, media: query });
    },
    removeEventListener: (_event: string, listener: ChangeListener) => {
      for (const entry of listeners) {
        if (entry.listener === listener && entry.media === query) listeners.delete(entry);
      }
    },
  }));
  return {
    resize: (next: boolean) => {
      // A browser fires change only when the answer flips.
      if (next === current) return;
      current = next;
      for (const { listener, media } of listeners) listener({ matches: next, media });
    },
  };
}

/**
 * The end of every test that renders a sheet, picker or confirmation, for its afterEach: unmount,
 * let Radix give focus back (so that late move never lands in the next test), then undo the stubs,
 * the screen size among them.
 */
export async function afterSheetTest(): Promise<void> {
  cleanup();
  await focusReturned();
  vi.unstubAllGlobals();
}

/**
 * Ends the closing animation of every sheet, picker drawer or confirmation still on the page, as a
 * browser does when it finishes. happy-dom runs no CSS animations, and the phone sheet (vaul) closes
 * with one, so without this its content stays mounted, the rest of the page stays hidden from
 * assistive tech (and from role queries), and its close focus handling never runs. The desktop
 * dialog has none.
 */
function endCloseAnimations(): void {
  for (const sheet of document.querySelectorAll<HTMLElement>(
    ':is([role="dialog"], [role="alertdialog"])[data-state="closed"]',
  )) {
    fireEvent.animationEnd(sheet, { animationName: getComputedStyle(sheet).animationName });
  }
}

/**
 * Lets every closing sheet or picker drawer leave the page, as it does when its animation ends: for
 * a phone picker that closes inside a sheet that stays open.
 */
export async function finishClosing(): Promise<void> {
  await act(async () => {
    endCloseAnimations();
  });
}

/**
 * Lets Radix give focus back after a sheet, dialog or confirmation leaves the page: its FocusScope
 * does that a task later (its own setTimeout(0)). Await it before checking where focus went, and in
 * an afterEach after cleanup(), so that late focus move never lands in the next test.
 */
export async function focusReturned(): Promise<void> {
  await act(async () => {
    // oxlint-disable-next-line promise/avoid-new -- one task later, after Radix's own setTimeout(0)
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}

/**
 * Waits until every sheet has closed and its close focus handling has run, so focus has settled.
 * A sheet leaves the page after its closing animation, and Radix places focus a task after that:
 * checking focus any earlier can pass on a moment that does not last.
 */
export async function sheetsClosed(): Promise<void> {
  await vi.waitFor(() => {
    endCloseAnimations();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });
  await focusReturned();
}
