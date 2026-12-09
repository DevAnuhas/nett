import { describe, expect, it } from 'vitest';
import { spendableOnCreate } from '../../../src/accounts.ts';

describe('spendableOnCreate', () => {
  it('makes a new bank account, cash or wallet spending money by default, not as a choice', () => {
    for (const kind of ['bank', 'cash', 'wallet'] as const) {
      expect(spendableOnCreate(kind)).toStrictEqual({ isSpendable: true, chosen: false });
    }
  });

  it('leaves cards, investments and every other kind out', () => {
    for (const kind of ['credit_card', 'investment', 'person', 'income', 'expense'] as const) {
      expect(spendableOnCreate(kind)).toStrictEqual({ isSpendable: false, chosen: false });
    }
  });

  it('counts only a setting that differs from the default as the person’s choice', () => {
    expect(spendableOnCreate('bank', false)).toStrictEqual({ isSpendable: false, chosen: true });
    expect(spendableOnCreate('bank', true)).toStrictEqual({ isSpendable: true, chosen: false });
    expect(spendableOnCreate('person', false)).toStrictEqual({ isSpendable: false, chosen: false });
  });
});
