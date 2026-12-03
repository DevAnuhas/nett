import { describe, expect, it } from 'vitest';
import { verificationChips } from './verification.ts';

const TODAY = '2026-12-02';

describe('verificationChips', () => {
  it('has nothing to say about places without statements', () => {
    expect(verificationChips(null, TODAY)).toStrictEqual([]);
  });

  it('shows only the verified chip when nothing is pending', () => {
    expect(
      verificationChips(
        {
          verifiedAsOf: '2026-11-30',
          verifiedBalance: null,
          pendingCount: 0,
          estimatedSince: null,
          balanceKnown: true,
        },
        TODAY,
      ),
    ).toStrictEqual([{ kind: 'verified', label: 'Verified to 30 Nov' }]);
  });

  it('adds the estimated chip when lines are pending', () => {
    expect(
      verificationChips(
        {
          verifiedAsOf: '2026-11-30',
          verifiedBalance: null,
          pendingCount: 4,
          estimatedSince: '2026-12-01',
          balanceKnown: true,
        },
        TODAY,
      ),
    ).toStrictEqual([
      { kind: 'verified', label: 'Verified to 30 Nov' },
      { kind: 'estimated', label: 'Estimated since 1 Dec' },
    ]);
  });

  it('says so when a statement place was never reconciled', () => {
    expect(
      verificationChips(
        {
          verifiedAsOf: null,
          verifiedBalance: null,
          pendingCount: 2,
          estimatedSince: '2026-11-20',
          balanceKnown: true,
        },
        TODAY,
      ),
    ).toStrictEqual([
      { kind: 'unverified', label: 'No statement yet' },
      { kind: 'estimated', label: 'Estimated since 20 Nov' },
    ]);
  });

  it('falls back to a count when the pending start date is missing', () => {
    expect(
      verificationChips(
        {
          verifiedAsOf: '2026-11-30',
          verifiedBalance: null,
          pendingCount: 1,
          estimatedSince: null,
          balanceKnown: true,
        },
        TODAY,
      ),
    ).toStrictEqual([
      { kind: 'verified', label: 'Verified to 30 Nov' },
      { kind: 'estimated', label: '1 estimate' },
    ]);
  });

  it('includes the year for old checkpoints', () => {
    expect(
      verificationChips(
        {
          verifiedAsOf: '2025-12-31',
          verifiedBalance: null,
          pendingCount: 0,
          estimatedSince: null,
          balanceKnown: true,
        },
        TODAY,
      )[0]?.label,
    ).toBe('Verified to 31 Dec 2025');
  });
});

describe('verificationChips for an account known only from SMS', () => {
  it('says only "No statement yet": the movement line already carries the date', () => {
    expect(
      verificationChips(
        {
          verifiedAsOf: null,
          verifiedBalance: null,
          pendingCount: 6,
          estimatedSince: '2026-11-03',
          balanceKnown: false,
        },
        TODAY,
      ),
    ).toStrictEqual([{ kind: 'unverified', label: 'No statement yet' }]);
  });
});

describe('verificationChips when the statement is old (design review 2)', () => {
  const v = {
    verifiedAsOf: '2026-11-24',
    verifiedBalance: null,
    pendingCount: 0,
    estimatedSince: null,
    balanceKnown: true,
  };

  it('stays verified up to 7 days back', () => {
    expect(verificationChips(v, '2026-12-01')).toStrictEqual([
      { kind: 'verified', label: 'Verified to 24 Nov' },
    ]);
  });

  it('goes stale (amber) more than 7 days back', () => {
    expect(verificationChips(v, '2026-12-02')).toStrictEqual([
      { kind: 'stale', label: 'Verified to 24 Nov' },
    ]);
  });
});
