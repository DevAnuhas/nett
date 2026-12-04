// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/lib/testing/deferred';
import { sheetsClosed, stubViewport } from '@/lib/testing/sheet';
import { ConfirmSheet } from './confirm-sheet';
import type { ConfirmSheetProps } from './confirm-sheet';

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
        onConfirm={overrides.onConfirm ?? vi.fn<(typed: string) => Promise<void>>(settled)}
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
    stubViewport(true);
    await renderSheet();
    const dialog = screen.getByRole('alertdialog', { name: 'Revoke Synthetic Phone?' });
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
    expect(dialog.textContent).toContain('stops sending texts');
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
    });
  });

  it('runs the action once, stays busy and undismissable until it settles, then closes', async () => {
    stubViewport(true);
    const action = deferred<null>();
    const onConfirm = vi.fn<(typed: string) => Promise<void>>(async () => {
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
    // No phrase asked for, so nothing typed.
    expect(onConfirm.mock.calls).toStrictEqual([['']]);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on Cancel without running anything', async () => {
    stubViewport(true);
    const onConfirm = vi.fn<(typed: string) => Promise<void>>(settled);
    const onOpenChange = vi.fn<(open: boolean) => void>();
    await renderSheet({ onConfirm, onOpenChange });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('closes on Escape like Cancel while nothing runs', async () => {
    stubViewport(true);
    const onOpenChange = vi.fn<(open: boolean) => void>();
    await renderSheet({ onOpenChange });
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('with a typed phrase: focuses the field, and the action works only once the phrase matches', async () => {
    stubViewport(true);
    const onConfirm = vi.fn<(typed: string) => Promise<void>>(settled);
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
    // What the person typed, as typed: the server checks it again, by the same rule.
    expect(onConfirm.mock.calls).toStrictEqual([['Start over ']]);
  });

  it('on a phone, is a bottom sheet with the same [alertdialog] role, with focus inside', async () => {
    stubViewport(false);
    await renderSheet();
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Synthetic Phone?' });
    await vi.waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  });
});

/**
 * A list row whose Revoke opens the sheet from state, as Settings does, under a result line. The
 * action settles once `settles` does: 'result' names the line as where focus goes after the sheet
 * closes, 'opener' names nothing (as a failed action does). With `rowLeavesFirst`, the row and its
 * sheet leave the page as the action starts, as when the list's refresh lands before the action's
 * own answer.
 */
function RevokeList({
  settles = Promise.resolve('opener'),
  rowLeavesFirst = false,
}: {
  settles?: Promise<'result' | 'opener'>;
  rowLeavesFirst?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [rowShown, setRowShown] = useState(true);
  const result = useRef<HTMLParagraphElement>(null);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleConfirm = useCallback(async () => {
    if (rowLeavesFirst) setRowShown(false);
    const outcome = await settles;
    return outcome === 'result' ? result.current : null;
  }, [rowLeavesFirst, settles]);
  return (
    <>
      <p ref={result} tabIndex={-1}>
        Revoked
      </p>
      {rowShown ? (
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
            onConfirm={handleConfirm}
          />
        </>
      ) : null}
    </>
  );
}

describe('<ConfirmSheet> opened from state', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('returns focus to the control that opened it when cancelled', async () => {
    stubViewport(true);
    render(<RevokeList />);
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

/** Opens the sheet from the row's Revoke (focused first, as a click does) and confirms. */
async function openAndConfirm(): Promise<HTMLElement> {
  const opener = screen.getByRole('button', { name: 'Revoke' });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke it' }));
  });
  return opener;
}

describe('<ConfirmSheet> focus after the action', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // The Rules list's Undo (J23): the opener stays on the page until the list refresh lands, which
  // on a slow server is after the sheet has closed. Focus must still end where the action sent it.
  it.each([true, false])(
    'focuses the element the action names once the sheet closes, not the opener still on the page (desktop %s)',
    async (wide) => {
      stubViewport(wide);
      const action = deferred<'result' | 'opener'>();
      render(<RevokeList settles={action.promise} />);
      const opener = await openAndConfirm();
      await act(async () => {
        action.resolve('result');
        await action.promise;
      });
      await sheetsClosed();
      expect(document.activeElement).toBe(screen.getByText('Revoked'));
      expect(opener.isConnected).toBe(true);
    },
  );

  it('returns focus to the opener when the action names nothing, as when it failed', async () => {
    stubViewport(true);
    const action = deferred<'result' | 'opener'>();
    render(<RevokeList settles={action.promise} />);
    const opener = await openAndConfirm();
    await act(async () => {
      action.resolve('opener');
      await action.promise;
    });
    await sheetsClosed();
    expect(document.activeElement).toBe(opener);
  });

  it('focuses the element the action names when its row left the page before the action settled', async () => {
    stubViewport(true);
    const action = deferred<'result' | 'opener'>();
    render(<RevokeList settles={action.promise} rowLeavesFirst />);
    await openAndConfirm();
    await vi.waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    });
    await act(async () => {
      action.resolve('result');
      await action.promise;
    });
    await sheetsClosed();
    expect(document.activeElement).toBe(screen.getByText('Revoked'));
  });
});
