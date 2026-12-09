import { act } from '@testing-library/react';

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
