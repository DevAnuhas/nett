// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { focusReturned } from '@/lib/testing/sheet';
import { VoidPicker } from './void-picker';

function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function pickAndAsk(): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /It is a duplicate/u }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Void it' }));
  });
}

describe('<VoidPicker> (voiding cannot be undone)', () => {
  beforeEach(() => {
    viewport(true);
  });
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('asks in the ConfirmSheet, naming the reason, before anything is voided', async () => {
    const onVoid = vi.fn<(reason: string, label: string) => void>();
    render(<VoidPicker onVoid={onVoid} />);
    await pickAndAsk();
    const dialog = screen.getByRole('alertdialog', { name: 'Void this transaction?' });
    expect(dialog.textContent).toContain('It is a duplicate.');
    expect(onVoid).not.toHaveBeenCalled();
  });

  it('voids with the reason only from the destructive confirm button', async () => {
    const onVoid = vi.fn<(reason: string, label: string) => void>();
    render(<VoidPicker onVoid={onVoid} />);
    await pickAndAsk();
    const confirm = screen.getByRole('button', { name: 'Void this transaction' });
    expect(confirm.dataset.variant).toBe('destructive');
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onVoid).toHaveBeenCalledWith('duplicate', 'It is a duplicate');
  });

  it('keeps the transaction when the sheet is cancelled', async () => {
    const onVoid = vi.fn<(reason: string, label: string) => void>();
    render(<VoidPicker onVoid={onVoid} />);
    await pickAndAsk();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    });
    expect(onVoid).not.toHaveBeenCalled();
  });
});
