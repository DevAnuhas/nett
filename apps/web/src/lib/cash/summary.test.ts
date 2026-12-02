import { describe, expect, it } from 'vitest';
import { formatMoney } from '@nett/core/money.ts';
import type { CashCountResult } from '@nett/server/contracts.ts';
import { cashCountSummary, isCashWallet } from './summary';

function result(expectedMinor: number, countedMinor: number, currency = 'LKR'): CashCountResult {
  return {
    countId: '0b3f1c2e-0012-4000-8000-000000000001',
    expected: { minor: expectedMinor, currency },
    counted: { minor: countedMinor, currency },
    gap: { minor: expectedMinor - countedMinor, currency },
    transactionId: expectedMinor === countedMinor ? null : '0b3f1c2e-0006-4000-8000-000000000099',
  };
}

describe('cashCountSummary', () => {
  it('says it matches to the cent when there is no gap', () => {
    expect(cashCountSummary(result(325_000, 325_000))).toStrictEqual({
      tone: 'match',
      title: 'Matches to the cent',
      detail: 'Your wallet and nett agree.',
      gap: { minor: 0, currency: 'LKR' },
    });
  });

  it('names untracked spending when there is less cash than expected', () => {
    const summary = cashCountSummary(result(325_000, 300_000));
    expect(summary.tone).toBe('short');
    expect(summary.title).toBe(`${formatMoney({ minor: 25_000, currency: 'LKR' })} went untracked`);
  });

  it('says how much more there is when the wallet holds extra, as a positive amount', () => {
    const summary = cashCountSummary(result(325_000, 340_000));
    expect(summary.tone).toBe('over');
    expect(summary.title).toBe(`${formatMoney({ minor: 15_000, currency: 'LKR' })} more than expected`);
    expect(summary.gap).toStrictEqual({ minor: 15_000, currency: 'LKR' });
  });

  it('keeps the wallet currency', () => {
    expect(cashCountSummary(result(10_000, 9000, 'USD')).title).toBe(
      `${formatMoney({ minor: 1000, currency: 'USD' })} went untracked`,
    );
  });
});

describe('isCashWallet', () => {
  it('is true only for the cash wallet', () => {
    expect(isCashWallet({ kind: 'cash', systemRole: 'cash_wallet' })).toBe(true);
    expect(isCashWallet({ kind: 'bank', systemRole: null })).toBe(false);
    expect(isCashWallet({ kind: 'cash', systemRole: null })).toBe(false);
  });
});
