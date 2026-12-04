// @vitest-environment happy-dom
/**
 * Plan's This payday: once moved or skipped, the section leaves the page, so focus goes to the next
 * section's heading (Payday and savings), whether the section leaves before or after the sheet
 * closes, on desktop and on a phone. Cancel and a failed decision keep the button that asked.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SectionHeader } from '@/components/nett/section-header';
import type { ActionResult } from '@/lib/data/result';
import type { SavingsProposal } from '@/lib/plan/this-payday';
import { sheetsClosed, stubViewport } from '@/lib/testing/sheet';
import { ThisPaydayChoice } from './this-payday-choice';

const PROPOSAL: SavingsProposal = {
  cycleId: '0b3f1c2e-00aa-4000-8000-000000000001',
  amount: { minor: 5_000_000, currency: 'LKR' },
  fromName: 'Sample bank',
  toName: 'Sample savings',
};
const MOVE = 'Move Rs 50,000.00 to Sample savings';
const SKIP = 'Skip this payday';

const OK: ActionResult<unknown> = { ok: true, data: null };
const FAILED: ActionResult<unknown> = {
  ok: false,
  error: { code: 'unexpected', title: 'Something went wrong', message: 'Try again.', retryable: true },
};

type Leaves = 'before' | 'after';

/** Plan's two payday sections, as PaydaySections draws them; the refresh removes a decided proposal. */
function Plan({ result, leaves }: { result: ActionResult<unknown>; leaves: Leaves }) {
  const [shown, setShown] = useState(true);
  const [decided, setDecided] = useState(false);
  const decide = useCallback(async () => {
    if (result.ok && leaves === 'before') setShown(false);
    if (result.ok && leaves === 'after') setDecided(true);
    return result;
  }, [leaves, result]);
  const handleRefresh = useCallback(() => {
    if (decided) setShown(false);
  }, [decided]);
  return (
    <>
      {shown ? <ThisPaydayChoice proposal={PROPOSAL} decide={decide} nextHeadingId="payday-title" /> : null}
      <section aria-labelledby="payday-title">
        <SectionHeader id="payday-title" title="Payday and savings" focusable />
      </section>
      <button type="button" onClick={handleRefresh}>
        Refresh the plan
      </button>
    </>
  );
}

async function decideWith(label: string): Promise<HTMLElement> {
  const opener = screen.getByRole('button', { name: label });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
  });
  const dialog = await screen.findByRole('alertdialog');
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: label }));
  });
  return opener;
}

const CASES = [MOVE, SKIP].flatMap((label) =>
  [true, false].flatMap((wide) => (['before', 'after'] as const).map((leaves) => ({ label, wide, leaves }))),
);

describe('focus after This payday is decided', () => {
  afterEach(async () => {
    await sheetsClosed();
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(CASES)(
    '$label: goes to Payday and savings (desktop $wide, the section leaves $leaves the close)',
    async ({ label, wide, leaves }) => {
      stubViewport(wide);
      render(<Plan result={OK} leaves={leaves} />);
      await decideWith(label);
      await sheetsClosed();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Refresh the plan' }));
      });
      expect([
        document.activeElement?.textContent,
        screen.queryByRole('region', { name: 'This payday' }),
      ]).toStrictEqual(['Payday and savings', null]);
    },
  );

  it.each([MOVE, SKIP])('%s: keeps focus on the button when the decision fails', async (label) => {
    stubViewport(true);
    render(<Plan result={FAILED} leaves="before" />);
    const opener = await decideWith(label);
    await sheetsClosed();
    expect(document.activeElement).toBe(opener);
  });

  it('keeps focus on the button when not now', async () => {
    stubViewport(false);
    render(<Plan result={OK} leaves="before" />);
    const opener = screen.getByRole('button', { name: MOVE });
    opener.focus();
    await act(async () => {
      fireEvent.click(opener);
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    });
    await sheetsClosed();
    expect(document.activeElement).toBe(opener);
  });
});
