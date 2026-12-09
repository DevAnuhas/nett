// @vitest-environment happy-dom
/**
 * Each place's tile, as onboarding and Settings list them: its bank's logo or monogram; the cash
 * wallet's note; and a bank account or card with no bank chosen, the monogram of its own name (the
 * iPhone app's rule), never the cash note, which made it look like cash.
 */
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

/** The tile beside the place named `name` (its name comes first; "Cash" is also its kind). */
function tileOf(name: string): Element | null {
  const [named] = screen.getAllByText(name);
  return named?.closest('li')?.firstElementChild ?? null;
}

describe('<PlacesList> tiles', () => {
  afterEach(() => {
    cleanup();
  });

  it('shows the cash wallet’s note', () => {
    render(<PlacesList places={PLACES} withCash />);
    expect(tileOf('Cash')?.querySelector('svg')).not.toBeNull();
  });

  it('shows a bank account or card with no bank by the monogram of its name, never the cash note', () => {
    render(<PlacesList places={PLACES} withCash />);
    expect(tileOf('Sample Everyday Savings')?.querySelector('svg')).toBeNull();
    expect(tileOf('Sample Everyday Savings')?.textContent).toBe('SES');
    expect(tileOf('Sample Travel Card')?.querySelector('svg')).toBeNull();
    expect(tileOf('Sample Travel Card')?.textContent).toBe('STC');
  });
});
