// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { HeldBankMessage } from '@nett/server/contracts.ts';
import { HeldMessageList } from './held-message-list';

const TODAY = '2026-12-04';

const HELD: readonly HeldBankMessage[] = [
  {
    originalId: '0b3f1c2e-0021-4000-8000-000000000001',
    accountId: null,
    receivedAt: '2026-12-03T09:12:00+05:30',
    amount: { minor: -1_234_567_890, currency: 'LKR' },
    date: '2026-12-03',
    reason: 'bank_feed_overlap',
    message:
      'The bank feed may already have Rs 12,345,678.90 at SAMPLEWHOLESALESUPPLIERSCOLOMBOLIMITED. Answer the bank feed’s question.',
  },
];

/** The first held message's words (its paragraph). */
function messageOf(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>('li p');
  if (found === null) throw new Error('no message');
  return found;
}

function wholeRuns(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
}

describe('<HeldMessageList>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps the amount whole in each heading, and the heading’s words exactly the summary', () => {
    render(<HeldMessageList held={HELD} today={TODAY} />);
    const heading = screen.getByRole('heading', { name: 'Rs 12,345,678.90 out on 3 Dec' });
    expect(wholeRuns(heading)).toStrictEqual(['Rs 12,345,678.90']);
  });

  it('keeps the message’s amounts whole and lets a long merchant break inside the card', () => {
    const { container } = render(<HeldMessageList held={HELD} today={TODAY} />);
    const message = messageOf(container);
    expect(wholeRuns(message)).toStrictEqual(['Rs 12,345,678.90']);
    expect(message.className.split(' ')).toContain('break-words');
  });
});
