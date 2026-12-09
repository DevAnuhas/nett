// @vitest-environment happy-dom
/**
 * Each place's tile, as onboarding and Settings list them: its bank's logo or monogram; the cash
 * wallet's note; and a bank account or card with no bank chosen, the monogram of its own name (the
 * iPhone app's rule), never the cash note, which made it look like cash.
 */
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { PlacesList } from './places-list';

function place(
  partial: Partial<AccountSummary> & Pick<AccountSummary, 'id' | 'name' | 'kind'>,
): AccountSummary {
  return {
    currency: 'LKR',
    bankCode: null,
    numberMasked: null,
    systemRole: null,
    isSpendable: true,
    icon: null,
    archived: false,
    balances: [{ minor: 0, currency: 'LKR' }],
    verification: null,
    lastCountedOn: null,
    valueAsOf: null,
    ...partial,
  };
}

const PLACES: readonly AccountSummary[] = [
  place({ id: 'cash', name: 'Cash', kind: 'cash' }),
  place({ id: 'bank', name: 'Sample Everyday Savings', kind: 'bank', numberMasked: '••0001' }),
  place({ id: 'card', name: 'Sample Travel Card', kind: 'credit_card', numberMasked: '••4821' }),
];

/**
 * The tile beside the place named `name` (its name comes first; "Cash" is also its kind): the
 * element before the name's block, in the plain row and in the row with something under it alike.
 */
function tileOf(name: string): Element | null {
  const [named] = screen.getAllByText(name);
  return named?.parentElement?.previousElementSibling ?? null;
}

/**
 * What one tile shows: "no tile" when there is none, "note" for the cash wallet's note (an icon),
 * otherwise its text (a monogram). A missing tile never reads as the note.
 */
function tileShows(tile: Element | null): string {
  if (tile === null) return 'no tile';
  if (tile.querySelector('svg') !== null) return 'note';
  return tile.textContent ?? '';
}

/** What each place's tile shows, by the place's name. */
function tiles(): Record<string, string> {
  return Object.fromEntries(PLACES.map((p) => [p.name, tileShows(tileOf(p.name))]));
}

/**
 * Settings' layout: the spending-money switch under each place that has one, as real Settings gives
 * it (hasSpendingSwitch): bank accounts, cash and wallets, never a card.
 */
const BELOW: ReadonlyMap<string, ReactNode> = new Map([
  ['cash', <span key="cash">Counts toward Safe to spend</span>],
  ['bank', <span key="bank">Counts toward Safe to spend</span>],
]);

describe('<PlacesList> tiles', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the cash wallet’s note', () => {
    render(<PlacesList places={PLACES} withCash />);
    expect(tileShows(tileOf('Cash'))).toBe('note');
  });

  it('shows a bank account or card with no bank by the monogram of its name, never the cash note', () => {
    render(<PlacesList places={PLACES} withCash />);
    expect(tileShows(tileOf('Sample Everyday Savings'))).toBe('SES');
    expect(tileShows(tileOf('Sample Travel Card'))).toBe('STC');
  });

  it('shows the same tiles in Settings, where a switch sits under cash and the bank, not the card', () => {
    render(<PlacesList places={PLACES} withCash below={BELOW} />);
    expect(screen.getAllByText('Counts toward Safe to spend')).toHaveLength(2);
    expect(tiles()).toStrictEqual({
      Cash: 'note',
      'Sample Everyday Savings': 'SES',
      'Sample Travel Card': 'STC',
    });
  });
});
