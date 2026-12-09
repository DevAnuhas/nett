// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusReturned } from '@/lib/testing/sheet';
import { DeleteAccountConfirm } from './delete-account-confirm';

/** matchMedia answering the 768 px query: true is the desktop dialog, false the phone sheet. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function deleted(): Promise<void> {
  // The server answers at once.
}

async function openSheet(onDelete = vi.fn<(typed: string) => Promise<void>>(deleted)) {
  render(<DeleteAccountConfirm disabled={false} onDelete={onDelete} />);
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
  });
  const sheet = await screen.findByRole('alertdialog', { name: 'Delete your Nett account?' });
  return {
    onDelete,
    sheet,
    field: screen.getByRole('textbox', { name: 'Type delete my account to confirm' }),
    confirm: screen.getByRole('button', { name: 'Delete my account for good' }),
  };
}

describe('delete account (the shared ConfirmSheet)', () => {
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('says it can’t be undone, and the destructive button works only once the phrase is typed', async () => {
    viewport(true);
    const { onDelete, sheet, field, confirm } = await openSheet();
    expect([
      sheet.textContent?.includes('This can’t be undone.'),
      confirm.dataset.variant,
      confirm.hasAttribute('disabled'),
    ]).toStrictEqual([true, 'destructive', true]);
    fireEvent.change(field, { target: { value: 'delete account' } });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    fireEvent.change(field, { target: { value: 'Delete my account ' } });
    expect(confirm.hasAttribute('disabled')).toBe(false);
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onDelete.mock.calls).toStrictEqual([['Delete my account ']]);
  });

  it('closes on Cancel without deleting anything', async () => {
    viewport(true);
    const { onDelete } = await openSheet();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect([screen.queryByRole('alertdialog'), onDelete.mock.calls]).toStrictEqual([null, []]);
  });

  it('on a phone, is the bottom sheet with the same names', async () => {
    viewport(false);
    const { onDelete, field, confirm } = await openSheet();
    fireEvent.change(field, { target: { value: 'delete my account' } });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(onDelete.mock.calls).toStrictEqual([['delete my account']]);
  });

  it('cannot be opened in the demo', async () => {
    viewport(true);
    render(<DeleteAccountConfirm disabled onDelete={deleted} />);
    const button = screen.getByRole('button', { name: 'Delete account' });
    await act(async () => {
      fireEvent.click(button);
    });
    expect([button.hasAttribute('disabled'), screen.queryByRole('alertdialog')]).toStrictEqual([true, null]);
  });
});
