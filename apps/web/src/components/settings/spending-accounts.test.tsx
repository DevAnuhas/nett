// @vitest-environment happy-dom
/**
 * Settings → Accounts (D-129): every bank account, wallet and the cash wallet carries its
 * spending-money switch, cards none; the line above says only the switched-on ones count.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccountSummary } from '@nett/server/contracts.ts';
import type { ActionResult } from '@/lib/data/result';
import { SpendingAccounts } from './spending-accounts';

function place(id: string, kind: AccountSummary['kind'], name: string, isSpendable: boolean): AccountSummary {
  return {
    id,
    kind,
    name,
    currency: 'LKR',
    bankCode: null,
    numberMasked: null,
    systemRole: kind === 'cash' ? 'cash_wallet' : null,
    isSpendable,
    icon: null,
    archived: false,
    balances: [{ minor: 0, currency: 'LKR' }],
    verification: null,
    lastCountedOn: null,
    valueAsOf: null,
  };
}

const PLACES: AccountSummary[] = [
  place('0b3f1c2e-0040-4000-8000-0000000000c1', 'bank', 'Sample current', true),
  place('0b3f1c2e-0040-4000-8000-0000000000c2', 'bank', 'Sample savings', false),
  place('0b3f1c2e-0040-4000-8000-0000000000c3', 'cash', 'Cash', true),
  place('0b3f1c2e-0040-4000-8000-0000000000c4', 'credit_card', 'Sample card', false),
];

async function changed(): Promise<ActionResult<unknown>> {
  return { ok: true, data: null };
}

/** Whether the named account's switch is on ('true' / 'false'). */
function switchedOn(name: string): string | null {
  return screen
    .getByRole('switch', { name: `Counts toward Safe to spend for ${name}` })
    .getAttribute('aria-checked');
}

describe('<SpendingAccounts>', () => {
  afterEach(() => {
    cleanup();
  });

  it('lists the cash wallet with its switch, beside the bank accounts, and no switch on a card', () => {
    render(<SpendingAccounts places={PLACES} onSpendingChange={changed} />);
    expect(screen.getAllByRole('switch')).toHaveLength(3);
    expect([switchedOn('Sample current'), switchedOn('Sample savings'), switchedOn('Cash')]).toStrictEqual([
      'true',
      'false',
      'true',
    ]);
    expect(screen.queryByRole('switch', { name: /Sample card/u })).toBeNull();
    expect(screen.queryByText('Sample card')).not.toBeNull();
  });

  it('says only the switched-on accounts count', () => {
    render(<SpendingAccounts places={PLACES} onSpendingChange={changed} />);
    expect(
      screen.queryByText('Safe to spend counts only the accounts switched on here. Leave savings off.'),
    ).not.toBeNull();
  });
});
