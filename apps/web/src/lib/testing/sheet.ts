import { act, fireEvent } from '@testing-library/react';
import { expect, vi } from 'vitest';

/**
 * Stubs matchMedia so every media query answers `wide`: true is the desktop layout (the 768 px
 * sheet query matches: centred dialogs), false the phone (bottom sheets). Undo with
 * vi.unstubAllGlobals().
 */
export function stubViewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

/**
 * Ends the closing animation of every sheet still on the page, as a browser does when it finishes.
 * happy-dom runs no CSS animations, and the phone sheet (vaul) closes with one, so without this its
 * content stays mounted and its close focus handling never runs. The desktop dialog has none.
 */
function endCloseAnimations(): void {
  for (const sheet of document.querySelectorAll<HTMLElement>('[role="alertdialog"][data-state="closed"]')) {
    fireEvent.animationEnd(sheet, { animationName: getComputedStyle(sheet).animationName });
  }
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
