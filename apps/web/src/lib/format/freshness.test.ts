import { describe, expect, it } from 'vitest';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { freshnessChips } from './freshness';

const TODAY = '2026-12-02';

type Place = Pick<AccountSummary, 'kind' | 'verification' | 'lastCountedOn' | 'valueAsOf'>;

function cash(lastCountedOn: string | null): Place {
  return { kind: 'cash', verification: null, lastCountedOn, valueAsOf: null };
}

function investment(valueAsOf: string | null): Place {
  return { kind: 'investment', verification: null, lastCountedOn: null, valueAsOf };
}

describe('freshnessChips: cash', () => {
  it('says when the cash was last counted', () => {
    expect(freshnessChips(cash('2026-12-02'), null, TODAY)).toStrictEqual([
      { kind: 'verified', label: 'Counted today' },
    ]);
    expect(freshnessChips(cash('2026-12-01'), null, TODAY)).toStrictEqual([
      { kind: 'verified', label: 'Counted yesterday' },
    ]);
    expect(freshnessChips(cash('2026-11-25'), null, TODAY)).toStrictEqual([
      { kind: 'verified', label: 'Counted 7 days ago' },
    ]);
  });

  it('goes stale more than 7 days after the count', () => {
    expect(freshnessChips(cash('2026-11-24'), null, TODAY)).toStrictEqual([
      { kind: 'stale', label: 'Counted 8 days ago' },
    ]);
  });

  it('shows nothing for cash never counted', () => {
    expect(freshnessChips(cash(null), null, TODAY)).toStrictEqual([]);
  });
});

describe('freshnessChips: holdings', () => {
  it('dates an MMF by its price and a manual asset by its valuation', () => {
    expect(freshnessChips(investment('2026-11-28'), 'mmf', TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Price as of 28 Nov' },
    ]);
    expect(freshnessChips(investment('2026-11-28'), 'manual_asset', TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Value as of 28 Nov' },
    ]);
  });

  it('goes stale more than 7 days back', () => {
    expect(freshnessChips(investment('2026-11-20'), 'mmf', TODAY)).toStrictEqual([
      { kind: 'stale', label: 'Price as of 20 Nov' },
    ]);
  });

  it('shows nothing for a fixed deposit, whose value follows from its terms', () => {
    expect(freshnessChips(investment(null), 'fixed_deposit', TODAY)).toStrictEqual([]);
  });

  it('says Value when the holding kind is not known', () => {
    expect(freshnessChips(investment('2026-11-30'), null, TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Value as of 30 Nov' },
    ]);
  });
});

describe('freshnessChips: bank accounts', () => {
  it('keeps the statement chips, stale included', () => {
    const bank: Place = {
      kind: 'bank',
      verification: {
        verifiedAsOf: '2026-10-31',
        verifiedBalance: null,
        pendingCount: 0,
        estimatedSince: null,
        balanceKnown: true,
      },
      lastCountedOn: null,
      valueAsOf: null,
    };
    expect(freshnessChips(bank, null, TODAY)).toStrictEqual([{ kind: 'stale', label: 'Verified to 31 Oct' }]);
  });
});
