import { describe, expect, it } from 'vitest';
import { hasSpendingSwitch } from './spending-money';

describe('hasSpendingSwitch', () => {
  it('shows the switch on bank accounts, cash and wallets, as the iPhone app does', () => {
    expect(['bank', 'cash', 'wallet'].map((kind) => hasSpendingSwitch(kind))).toStrictEqual([
      true,
      true,
      true,
    ]);
  });

  it('never on a card (what it owes always comes off) or any other place', () => {
    expect(
      ['credit_card', 'investment', 'person', 'income', 'expense'].map((kind) => hasSpendingSwitch(kind)),
    ).toStrictEqual([false, false, false, false, false]);
  });
});
