// @vitest-environment happy-dom
/**
 * A possible recurring charge, on the Questions page: its words are the iPhone app's (no raw ISO
 * dates or enum values), the pressed button shows it is working, and once decided the card leaves,
 * so focus goes to the next card, else the section's heading, else the page's heading (D-115),
 * whether the card leaves before or after the decision settles. A failed decision keeps the card.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecurringSuggestion } from '@nett/server/recurring.ts';
import { SectionHeader } from '@/components/nett/section-header';
import type { ActionResult } from '@/lib/data/result';
import { deferred } from '@/lib/testing/deferred';
import { RecurringCard } from './recurring-card';
import type { RecurringDecision } from './recurring-card';

const TODAY = '2026-12-02';
const OK: ActionResult<unknown> = { ok: true, data: null };
const FAILED: ActionResult<unknown> = {
  ok: false,
  error: { code: 'unexpected', title: 'Something went wrong', message: 'Try again.', retryable: true },
};

function suggestion(merchant: string, key: string): RecurringSuggestion {
  return {
    merchant,
    amount: { minor: 249_900, currency: 'LKR' },
    cadence: 'monthly',
    evidence: [
      { id: `${key}-1`, date: '2026-09-26' },
      { id: `${key}-2`, date: '2026-10-26' },
      { id: `${key}-3`, date: '2026-11-26' },
    ],
    nextExpected: '2026-12-26',
    seriesId: key.repeat(64).slice(0, 64),
    evidenceVersion: key.repeat(64).slice(0, 64),
  };
}

const STREAM = suggestion('SAMPLE STREAMING', 'a');
const GYM = suggestion('SAMPLE GYM', 'b');

/** When the decided card leaves: as the decision settles, or with the refresh after it. */
type Leaves = 'before' | 'after';

interface QuestionsProps {
  cards: readonly RecurringSuggestion[];
  result: ActionResult<unknown>;
  leaves: Leaves;
  /** Holds the decision open, to look at the card while it runs. */
  hold?: Promise<null>;
}

/** The Questions page as it draws the section: drawn only while it has cards. */
function Questions({ cards, result, leaves, hold }: QuestionsProps) {
  const [shown, setShown] = useState(cards);
  const [refreshed, setRefreshed] = useState<string | null>(null);
  const decide = useCallback(
    async (input: RecurringDecision) => {
      await hold;
      if (result.ok && leaves === 'before') {
        setShown((now) => now.filter((c) => c.seriesId !== input.seriesId));
      }
      if (result.ok && leaves === 'after') setRefreshed(input.seriesId);
      return result;
    },
    [hold, leaves, result],
  );
  const visible = refreshed === null ? shown : shown.filter((c) => c.seriesId !== refreshed);
  return (
    <>
      <h1 tabIndex={-1}>Questions</h1>
      {visible.length === 0 ? null : (
        <section aria-labelledby="recurring-suggestions">
          <SectionHeader id="recurring-suggestions" title="Possible recurring charges" focusable />
          <ul>
            {visible.map((card) => (
              <RecurringCard key={card.seriesId} suggestion={card} today={TODAY} decide={decide} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function cardFor(merchant: string): HTMLElement {
  const heading = screen.getByRole('heading', { name: merchant });
  const card = heading.closest('li');
  if (card === null) throw new Error(`no card for ${merchant}`);
  return card;
}

async function decideOn(merchant: string, button: 'Confirm recurring' | 'Dismiss'): Promise<void> {
  await act(async () => {
    fireEvent.click(within(cardFor(merchant)).getByRole('button', { name: button }));
  });
}

/**
 * What a browser does when the focused button is disabled: focus falls to the page. happy-dom keeps
 * it on a disabled button (and ignores blur() there), so move it through a throwaway element.
 */
function dropFocusToPage(): void {
  const stand = document.createElement('button');
  document.body.append(stand);
  stand.focus();
  stand.remove();
}

const BOTH = [STREAM, GYM];
const ONE = [STREAM];

describe('<RecurringCard>', () => {
  afterEach(() => {
    cleanup();
  });

  it('says the amount, how often and the evidence in words, never raw dates or values', () => {
    render(<Questions cards={ONE} result={OK} leaves="after" />);
    const card = cardFor('SAMPLE STREAMING');
    expect(card.textContent).toContain('Rs 2,499.00 · Monthly · 3 statement charges');
    expect(card.textContent).toContain('26 Sep · 26 Oct · 26 Nov');
    expect(card.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|monthly/u);
    expect(card.querySelector('.nett-amount')?.textContent).toBe('Rs 2,499.00');
  });

  it('shows the pressed button working, and takes no second press', async () => {
    const hold = deferred<null>();
    render(<Questions cards={ONE} result={OK} leaves="after" hold={hold.promise} />);
    await decideOn('SAMPLE STREAMING', 'Dismiss');
    const card = cardFor('SAMPLE STREAMING');
    expect(within(card).getByRole('button', { name: 'Dismiss' }).getAttribute('aria-busy')).toBe('true');
    expect(within(card).getByRole('button', { name: 'Confirm recurring' }).getAttribute('aria-busy')).toBe(
      'false',
    );
    expect(within(card).getByRole('button', { name: 'Confirm recurring' }).hasAttribute('disabled')).toBe(
      true,
    );
    await act(async () => {
      hold.resolve(null);
      await hold.promise;
    });
  });

  describe.each(['before', 'after'] as const)('when the card leaves %s the decision settles', (leaves) => {
    it('focuses the next card once one is decided', async () => {
      render(<Questions cards={BOTH} result={OK} leaves={leaves} />);
      await decideOn('SAMPLE STREAMING', 'Confirm recurring');
      expect(screen.queryByRole('heading', { name: 'SAMPLE STREAMING' })).toBeNull();
      expect(document.activeElement).toBe(
        within(cardFor('SAMPLE GYM')).getByRole('button', { name: 'Confirm recurring' }),
      );
    });

    it('focuses the section’s heading after the last of several cards', async () => {
      render(<Questions cards={BOTH} result={OK} leaves={leaves} />);
      await decideOn('SAMPLE GYM', 'Dismiss');
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: 'Possible recurring charges' }),
      );
    });

    it('focuses the page’s heading when the only card leaves with its section', async () => {
      render(<Questions cards={ONE} result={OK} leaves={leaves} />);
      await decideOn('SAMPLE STREAMING', 'Dismiss');
      expect(screen.queryByRole('heading', { name: 'Possible recurring charges' })).toBeNull();
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Questions' }));
    });
  });

  it('keeps the card, and gives focus back to the button that asked, when the decision fails', async () => {
    // A browser drops focus to the page when the focused button is disabled while the decision runs
    // (happy-dom does not, so the test does it by hand): it must come back once the failure lands.
    const hold = deferred<null>();
    render(<Questions cards={BOTH} result={FAILED} leaves="after" hold={hold.promise} />);
    const dismiss = within(cardFor('SAMPLE STREAMING')).getByRole('button', { name: 'Dismiss' });
    dismiss.focus();
    await decideOn('SAMPLE STREAMING', 'Dismiss');
    expect(dismiss.hasAttribute('disabled')).toBe(true);
    dropFocusToPage();
    expect(document.activeElement).toBe(document.body);
    await act(async () => {
      hold.resolve(null);
      await hold.promise;
    });
    expect(screen.queryByRole('heading', { name: 'SAMPLE STREAMING' })).not.toBeNull();
    expect(dismiss.hasAttribute('disabled')).toBe(false);
    expect(document.activeElement).toBe(dismiss);
  });
});
