import { describe, expect, it } from 'vitest';
import { accountDetail, balanceIsEstimated } from './account.ts';

describe('accountDetail', () => {
  it('combines kind and masked number', () => {
    expect(accountDetail({ kind: 'bank', numberMasked: '••0001' })).toBe('Bank account ••0001');
    expect(accountDetail({ kind: 'credit_card', numberMasked: '••4821' })).toBe('Card ••4821');
  });

  it('copes with no number', () => {
    expect(accountDetail({ kind: 'cash', numberMasked: null })).toBe('Cash');
    expect(accountDetail({ kind: 'wallet', numberMasked: '' })).toBe('Wallet');
  });
});

describe('balanceIsEstimated', () => {
  it('is false for places without statements', () => {
    expect(balanceIsEstimated({ verification: null })).toBe(false);
  });

  it('is false when fully verified', () => {
    expect(
      balanceIsEstimated({
        verification: {
          verifiedAsOf: '2026-11-30',
          verifiedBalance: null,
          pendingCount: 0,
          estimatedSince: null,
        },
      }),
    ).toBe(false);
  });

  it('is true with pending lines or no statement yet', () => {
    expect(
      balanceIsEstimated({
        verification: {
          verifiedAsOf: '2026-11-30',
          verifiedBalance: null,
          pendingCount: 1,
          estimatedSince: '2026-12-01',
        },
      }),
    ).toBe(true);
    expect(
      balanceIsEstimated({
        verification: { verifiedAsOf: null, verifiedBalance: null, pendingCount: 0, estimatedSince: null },
      }),
    ).toBe(true);
  });
});
