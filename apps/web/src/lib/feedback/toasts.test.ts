import { describe, expect, it } from 'vitest';
import { ACTION_TOAST_MS, toastOptions } from './toasts';

function ignore(): void {
  // The action is not pressed here.
}

describe('toastOptions', () => {
  it('keeps a toast with an action (Undo, View) up for at least 8 seconds', () => {
    const options = toastOptions('Groceries', { label: 'Undo', onClick: ignore });
    expect(ACTION_TOAST_MS).toBeGreaterThanOrEqual(8000);
    expect(options.duration).toBe(ACTION_TOAST_MS);
    expect(options.action).toStrictEqual({ label: 'Undo', onClick: ignore });
  });

  it("leaves a plain toast at sonner's default length, with its description", () => {
    expect(toastOptions('Saved')).toStrictEqual({ description: 'Saved' });
  });
});
