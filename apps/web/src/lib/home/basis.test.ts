import { describe, expect, it } from 'vitest';
import { hasSafeToSpendBasis } from './basis';

const KNOWN = {
  verification: {
    verifiedAsOf: null,
    verifiedBalance: null,
    pendingCount: 0,
    estimatedSince: null,
    balanceKnown: true,
  },
};
const UNKNOWN = { verification: { ...KNOWN.verification, balanceKnown: false } };
const CASH = { verification: null };

describe('hasSafeToSpendBasis', () => {
  it('needs a payday cycle or at least one account with a known balance', () => {
    expect(hasSafeToSpendBasis({ hasCycle: true }, [])).toBe(true);
    expect(hasSafeToSpendBasis({ hasCycle: false }, [UNKNOWN, KNOWN])).toBe(true);
  });

  it('has none for a new owner: no cycle, no accounts, or only SMS-only accounts and a zero cash wallet', () => {
    expect(hasSafeToSpendBasis({ hasCycle: false }, [])).toBe(false);
    expect(hasSafeToSpendBasis({ hasCycle: false }, [UNKNOWN, CASH])).toBe(false);
  });
});
