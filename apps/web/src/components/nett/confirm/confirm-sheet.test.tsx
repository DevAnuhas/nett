// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/lib/testing/deferred';
import { ConfirmSheet } from './confirm-sheet';
import type { ConfirmSheetProps } from './confirm-sheet';

/** matchMedia answering the 768 px query: true is the desktop dialog, false the phone sheet. */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

async function settled(): Promise<void> {
  // The action finishes at once.
}

type Overrides = Partial<Pick<ConfirmSheetProps, 'onConfirm' | 'onOpenChange' | 'typedPhrase' | 'tone'>>;

async function renderSheet(overrides: Overrides = {}): Promise<void> {
  await act(async () => {
    render(
      <ConfirmSheet
        open
        onOpenChange={overrides.onOpenChange ?? vi.fn<(open: boolean) => void>()}
        title="Revoke Synthetic Phone?"
        consequence="Its Shortcut stops sending texts to nett at once."
        confirmLabel="Revoke Synthetic Phone"
        tone={overrides.tone ?? 'destructive'}
        typedPhrase={overrides.typedPhrase}
        onConfirm={overrides.onConfirm ?? vi.fn<() => Promise<void>>(settled)}
      />,
    );
  });
}

describe('<ConfirmSheet>', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('is an [alertdialog] named by the question, described by the consequence, focused on Cancel', async () => {
    viewport(true);
    await renderSheet();
    const dialog = screen.getByRole('alertdialog', { name: 'Revoke Synthetic Phone?' });
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
    expect(dialog.textContent).toContain('stops sending texts');
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    });
  });

  it('runs the action once, stays busy and undismissable until it settles, then closes', async () => {
    viewport(true);
    const action = deferred<null>();
    const onConfirm = vi.fn<() => Promise<void>>(async () => {
      await action.promise;
    });
    const onOpenChange = vi.fn<(open: boolean) => void>();
    await renderSheet({ onConfirm, onOpenChange });
    const confirm = screen.getByRole('button', { name: 'Revoke Synthetic Phone' });
    await act(async () => {
      fireEvent.click(confirm);
    });
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    });
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => {
      action.resolve(null);
      await action.promise;
    });
    expect(onConfirm.mock.calls).toStrictEqual([[]]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on Cancel without running anything', async () => {
    viewport(true);
    const onConfirm = vi.fn<() => Promise<void>>(settled);
    const onOpenChange = vi.fn<(open: boolean) => void>();
    await renderSheet({ onConfirm, onOpenChange });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('closes on Escape like Cancel while nothing runs', async () => {
    viewport(true);
    const onOpenChange = vi.fn<(open: boolean) => void>();
    await renderSheet({ onOpenChange });
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('with a typed phrase: focuses the field, and the action works only once the phrase matches', async () => {
    viewport(true);
    const onConfirm = vi.fn<() => Promise<void>>(settled);
    await renderSheet({ onConfirm, typedPhrase: 'start over' });
    const field = screen.getByRole('textbox', { name: 'Type start over to confirm' });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(field);
    });
    const confirm = screen.getByRole('button', { name: 'Revoke Synthetic Phone' });
    fireEvent.change(field, { target: { value: 'start' } });
    expect(confirm).toHaveProperty('disabled', true);
    fireEvent.change(field, { target: { value: 'Start over ' } });
    await act(async () => {
      fireEvent.submit(field);
    });
    expect(onConfirm.mock.calls).toStrictEqual([[]]);
  });

  it('on a phone, is a bottom sheet with the same [alertdialog] role, with focus inside', async () => {
    viewport(false);
    await renderSheet();
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Synthetic Phone?' });
    await vi.waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  });
});

/** A row control that opens the sheet from state, as Settings' Revoke does. */
function Opener() {
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);

  return (
    <>
      <button type="button" onClick={handleOpen}>
        Revoke
      </button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title="Revoke it?"
        consequence="It stops at once."
        confirmLabel="Revoke it"
        onConfirm={settled}
      />
    </>
  );
}

describe('<ConfirmSheet> opened from state', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('returns focus to the control that opened it when cancelled', async () => {
    viewport(true);
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Revoke' });
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });
});
