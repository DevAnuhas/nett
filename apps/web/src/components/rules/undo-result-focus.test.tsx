// @vitest-environment happy-dom
/**
 * Undo rule's focus (J23): once the ConfirmSheet has closed, focus is on the result row, whatever
 * the order in which the undo's answer, the sheet's close and the list refresh land. The rule's own
 * button leaves the list with the refresh, which on a slow server lands after the sheet has closed.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { deferred } from '@/lib/testing/deferred';
import { sheetsClosed, stubViewport } from '@/lib/testing/sheet';
import { UndoResultArea, useUndoReport } from './undo-result';

/**
 * A rule's Undo rule, wired as UndoRuleButton is: the ConfirmSheet, then the server's count reported
 * to the list. `answer` stands in for the server action; the sheet closes once `closes` settles too.
 * The rule never leaves the list here: its refresh has not landed yet (a slow server).
 */
function UndoableRule({ answer, closes }: { answer: Promise<number>; closes: Promise<null> }) {
  const report = useUndoReport();
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleConfirm = useCallback(async () => {
    const row = report(await answer);
    await closes;
    return row;
  }, [answer, closes, report]);
  return (
    <>
      <button type="button" onClick={handleOpen}>
        Undo rule
      </button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title="Undo this rule?"
        consequence="Its payments go back to Questions."
        confirmLabel="Undo rule"
        cancelLabel="Keep it"
        tone="destructive"
        onConfirm={handleConfirm}
      />
    </>
  );
}

async function confirmUndo(): Promise<HTMLElement> {
  const opener = screen.getByRole('button', { name: 'Undo rule' });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
  });
  const dialog = await screen.findByRole('alertdialog', { name: 'Undo this rule?' });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Undo rule' }));
  });
  return opener;
}

describe('the undo result row after Undo rule is confirmed', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // J23 on a slow machine: the sheet closed while the rule's button was still on the page, its close
  // returned focus to that button, and the list refresh then took the button away: focus on <body>.
  it.each([true, false])(
    'has focus once the sheet closes, though the rule’s button is still on the page (desktop %s)',
    async (wide) => {
      stubViewport(wide);
      const answer = deferred<number>();
      const closes = deferred<null>();
      closes.resolve(null);
      render(
        <UndoResultArea>
          <UndoableRule answer={answer.promise} closes={closes.promise} />
        </UndoResultArea>,
      );
      const opener = await confirmUndo();
      await act(async () => {
        answer.resolve(1);
        await answer.promise;
      });
      const row = screen.getByRole('status');
      await sheetsClosed();
      expect(document.activeElement).toBe(row);
      expect(row.textContent).toContain('Rule removed. 1 transaction is back in Questions.');
      expect(opener.isConnected).toBe(true);
    },
  );

  // The row shows while the sheet is still open. Focus stays in the sheet until it closes (in a
  // browser, the open sheet's focus trap takes back any focus moved outside it), then goes to the row.
  it('has focus once the sheet closes when the result showed while it was still open', async () => {
    stubViewport(true);
    const answer = deferred<number>();
    const closes = deferred<null>();
    render(
      <UndoResultArea>
        <UndoableRule answer={answer.promise} closes={closes.promise} />
      </UndoResultArea>,
    );
    await confirmUndo();
    await act(async () => {
      answer.resolve(3);
      await answer.promise;
    });
    const row = screen.getByRole('status');
    expect(row.textContent).toContain('Rule removed. 3 transactions are back in Questions.');
    expect(screen.getByRole('alertdialog').contains(document.activeElement)).toBe(true);
    await act(async () => {
      closes.resolve(null);
      await closes.promise;
    });
    await sheetsClosed();
    expect(document.activeElement).toBe(row);
  });

  it('returns focus to the rule’s button when kept', async () => {
    stubViewport(true);
    const answer = deferred<number>();
    const closes = deferred<null>();
    render(
      <UndoResultArea>
        <UndoableRule answer={answer.promise} closes={closes.promise} />
      </UndoResultArea>,
    );
    const opener = screen.getByRole('button', { name: 'Undo rule' });
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Keep it' }));
    });
    await sheetsClosed();
    expect(document.activeElement).toBe(opener);
    expect(screen.getByRole('status').textContent).toBe('');
  });
});
