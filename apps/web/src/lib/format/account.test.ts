import { describe, expect, it } from 'vitest';
import { accountDetail, balanceIsEstimated, balanceIsKnown, movementSince } from './account.ts';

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
          balanceKnown: true,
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
          balanceKnown: true,
        },
      }),
    ).toBe(true);
    expect(
      balanceIsEstimated({
        verification: {
          verifiedAsOf: null,
          verifiedBalance: null,
          pendingCount: 0,
          estimatedSince: null,
          balanceKnown: true,
        },
      }),
    ).toBe(true);
  });
});

const UNANCHORED = {
  verifiedAsOf: null,
  verifiedBalance: null,
  pendingCount: 6,
  estimatedSince: '2026-11-03',
  balanceKnown: false,
} as const;

describe('balanceIsKnown', () => {
  it('is true for places without statements (cash and wallets are what you count)', () => {
    expect(balanceIsKnown({ verification: null })).toBe(true);
  });

  it('follows the server for statement places', () => {
    expect(balanceIsKnown({ verification: UNANCHORED })).toBe(false);
    expect(balanceIsKnown({ verification: { ...UNANCHORED, balanceKnown: true } })).toBe(true);
  });
});

describe('movementSince', () => {
  it('says since when tracking began', () => {
    expect(movementSince(UNANCHORED, '2026-12-02')).toBe('since 3 Nov');
    expect(movementSince({ ...UNANCHORED, estimatedSince: '2025-12-30' }, '2026-12-02')).toBe(
      'since 30 Dec 2025',
    );
  });

  it('says nothing is tracked when nothing moved yet', () => {
    expect(movementSince({ ...UNANCHORED, pendingCount: 0, estimatedSince: null }, '2026-12-02')).toBeNull();
  });
});
