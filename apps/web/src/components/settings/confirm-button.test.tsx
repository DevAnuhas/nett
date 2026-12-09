// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionResult } from '@/lib/data/result';
import { focusReturned } from '@/lib/testing/sheet';
import { ConfirmButton } from './confirm-button';

function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function revoked(): Promise<ActionResult<unknown>> {
  return { ok: true, data: null };
}

function renderRevoke(onConfirm: () => Promise<ActionResult<unknown>>): void {
  render(
    <ConfirmButton
      label="Revoke Synthetic Phone"
      visibleLabel="Revoke"
      title="Revoke this device?"
      description="Its Shortcut stops sending texts to Nett at once."
      done="Device revoked"
      onConfirm={onConfirm}
    />,
  );
}

describe('<ConfirmButton> (a row action that cannot be undone)', () => {
  beforeEach(() => {
    viewport(true);
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('is a destructive row button named in full, that runs nothing until confirmed', async () => {
    const onConfirm = vi.fn<() => Promise<ActionResult<unknown>>>(revoked);
    renderRevoke(onConfirm);
    const row = screen.getByRole('button', { name: 'Revoke Synthetic Phone' });
    expect(row.textContent).toBe('Revoke');
    expect(row.dataset.variant).toBe('destructive');
    await act(async () => {
      fireEvent.click(row);
    });
    expect(screen.getByRole('alertdialog', { name: 'Revoke this device?' })).toBeDefined();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('confirms with a button of the same name inside the [alertdialog] (the e2e clickAndConfirm contract)', async () => {
    const onConfirm = vi.fn<() => Promise<ActionResult<unknown>>>(revoked);
    renderRevoke(onConfirm);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke Synthetic Phone' }));
    });
    const dialog = screen.getByRole('alertdialog');
    const confirm = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Revoke Synthetic Phone',
    );
    expect(confirm?.dataset.variant).toBe('destructive');
    await act(async () => {
      confirm?.click();
    });
    expect(onConfirm.mock.calls).toStrictEqual([[]]);
  });
});
