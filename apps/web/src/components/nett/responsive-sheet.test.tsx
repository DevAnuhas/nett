// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusReturned } from '@/lib/testing/sheet';
import { byWholeText, wholeRuns } from '@/lib/testing/whole-runs';
import { ResponsiveSheet } from './responsive-sheet';

/** matchMedia answering the 768 px query: false is a phone (the vaul bottom sheet). */
function viewport(wide: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: wide,
    media: query,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  }));
}

function ignore(): void {
  // The sheet stays open for the test.
}

/** A page control that opens the sheet from state, as the question cards do (no Radix trigger). */
function Opener() {
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  return (
    <>
      <button type="button" onClick={handleOpen}>
        Something else
      </button>
      <ResponsiveSheet open={open} onOpenChange={setOpen} title="File it">
        <button type="button">Groceries</button>
      </ResponsiveSheet>
    </>
  );
}

describe('<ResponsiveSheet>', () => {
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('on a phone, moves focus into the sheet when it opens, so Tab and screen readers stay inside', async () => {
    viewport(false);
    await act(async () => {
      render(
        <ResponsiveSheet open onOpenChange={ignore} title="Something else">
          <button type="button">Groceries</button>
        </ResponsiveSheet>,
      );
    });
    const dialog = await screen.findByRole('dialog', { name: 'Something else' });
    await vi.waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  });

  // The phone sheet (vaul) unmounts only after its closing animation, which happy-dom never ends;
  // its return of focus is checked in a browser at 390 instead.
  it('on a desktop, Escape closes the sheet and returns focus to the control that opened it', async () => {
    viewport(true);
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Something else' });
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    const dialog = await screen.findByRole('dialog', { name: 'File it' });
    await act(async () => {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    });
    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'File it' })).toBeNull();
      expect(document.activeElement).toBe(opener);
    });
  });

  it('keeps an amount in its description on one line', async () => {
    viewport(true);
    await act(async () => {
      render(
        <ResponsiveSheet
          open
          onOpenChange={ignore}
          title="Settle up with Ama"
          description="Ama owes you Rs 12,345,678.90."
        >
          <button type="button">Record</button>
        </ResponsiveSheet>,
      );
    });
    const dialog = await screen.findByRole('dialog', { name: 'Settle up with Ama' });
    // The amount is the one run kept whole (the Close button's own nowrap is not a run), and the
    // description reads exactly as written.
    expect(wholeRuns(dialog)).toStrictEqual(['Rs 12,345,678.90']);
    expect(dialog.contains(byWholeText('P', 'Ama owes you Rs 12,345,678.90.'))).toBe(true);
  });
});
