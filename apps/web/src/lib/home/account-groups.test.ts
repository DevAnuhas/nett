import { describe, expect, it } from 'vitest';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { groupAccounts, notCountedText } from './account-groups';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function place(
  name: string,
  kind: AccountSummary['kind'],
  balances: AccountSummary['balances'],
  known = true,
): AccountSummary {
  return {
    id: `id-${name}`,
    kind,
    name,
    currency: balances[0]?.currency ?? 'LKR',
    bankCode: null,
    numberMasked: null,
    systemRole: null,
    isSpendable: true,
    icon: null,
    archived: false,
    balances,
    verification:
      kind === 'bank' || kind === 'credit_card'
        ? {
            verifiedAsOf: null,
            verifiedBalance: null,
            pendingCount: 0,
            estimatedSince: null,
            balanceKnown: known,
          }
        : null,
    lastCountedOn: null,
    valueAsOf: null,
  };
}

const BANK = place('ComBank savings', 'bank', [LKR(110_632_327)]);
const CARD = place('Sample card', 'credit_card', [LKR(-1_240_000)]);
const CASH = place('Cash', 'cash', [LKR(2_635_000)]);
const MMF = place('Sample Capital MMF', 'investment', [LKR(15_000_000)]);
const FD = place('ComBank fixed deposit', 'investment', [LKR(100_000_000)]);

describe('groupAccounts', () => {
  it('puts bank accounts, cards, cash and wallets under Everyday, investments under Savings & investments', () => {
    const groups = groupAccounts([MMF, BANK, FD, CASH, CARD]);
    expect(groups.map((g) => [g.title, g.accounts.map((a) => a.name)])).toStrictEqual([
      ['Everyday', ['ComBank savings', 'Cash', 'Sample card']],
      ['Savings & investments', ['Sample Capital MMF', 'ComBank fixed deposit']],
    ]);
  });

  it('totals each group per currency, cards counting as what they owe', () => {
    const [everyday, savings] = groupAccounts([BANK, CARD, CASH, MMF, FD]);
    expect(everyday?.totals).toStrictEqual([LKR(110_632_327 - 1_240_000 + 2_635_000)]);
    expect(savings?.totals).toStrictEqual([LKR(115_000_000)]);
  });

  it('leaves places with an unknown balance out of the total, and says how many', () => {
    const unknown = place('Sampath current', 'bank', [LKR(-520_000)], false);
    const [everyday] = groupAccounts([BANK, unknown]);
    expect(everyday?.totals).toStrictEqual([LKR(110_632_327)]);
    expect(everyday?.leftOut).toBe(1);
    expect(everyday?.accounts).toHaveLength(2);
  });

  it('keeps currencies apart', () => {
    const usd = place('USD account', 'bank', [{ minor: 125_000, currency: 'USD' }]);
    expect(groupAccounts([BANK, usd])[0]?.totals).toStrictEqual([
      LKR(110_632_327),
      { minor: 125_000, currency: 'USD' },
    ]);
  });

  it('hides a group with no places', () => {
    expect(groupAccounts([BANK, CASH]).map((g) => g.key)).toStrictEqual(['everyday']);
    expect(groupAccounts([MMF]).map((g) => g.key)).toStrictEqual(['savings']);
    expect(groupAccounts([])).toStrictEqual([]);
  });

  it('totals what each row shows, when a row shows something other than its ledger balance', () => {
    const valued = groupAccounts([MMF], () => [LKR(15_420_000)]);
    expect(valued[0]?.totals).toStrictEqual([LKR(15_420_000)]);
  });
});

describe('notCountedText', () => {
  it('says how many places the total leaves out, under the total (N6: no footnote)', () => {
    expect(notCountedText(1)).toBe('1 account not counted');
    expect(notCountedText(2)).toBe('2 accounts not counted');
    expect(notCountedText(12)).toBe('12 accounts not counted');
  });

  it('says nothing when every place is counted', () => {
    expect(notCountedText(0)).toBeNull();
  });
});
