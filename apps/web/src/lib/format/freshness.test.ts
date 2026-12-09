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

type Holding = Parameters<typeof freshnessChips>[1];

function held(
  holdingKind: 'mmf' | 'manual_asset' | 'fixed_deposit',
  maturesOn: string | null = null,
): Holding {
  return { holdingKind, maturesOn };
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
    expect(freshnessChips(investment('2026-11-28'), held('mmf'), TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Price as of 28 Nov' },
    ]);
    expect(freshnessChips(investment('2026-11-28'), held('manual_asset'), TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Value as of 28 Nov' },
    ]);
  });

  it('goes stale more than 7 days back', () => {
    expect(freshnessChips(investment('2026-11-20'), held('mmf'), TODAY)).toStrictEqual([
      { kind: 'stale', label: 'Price as of 20 Nov' },
    ]);
  });

  it('dates a fixed deposit by its terms: accrued to today, and when it matures (never a price)', () => {
    expect(freshnessChips(investment(null), held('fixed_deposit', '2027-01-15'), TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Accrued to today' },
      { kind: 'neutral', label: 'Matures 15 Jan 2027' },
    ]);
    expect(freshnessChips(investment(null), held('fixed_deposit', '2026-12-20'), TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Accrued to today' },
      { kind: 'neutral', label: 'Matures 20 Dec' },
    ]);
  });

  it('says a fixed deposit has matured, and says so when its maturity date is not known', () => {
    expect(freshnessChips(investment(null), held('fixed_deposit', '2026-11-10'), TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Accrued to today' },
      { kind: 'neutral', label: 'Matured 10 Nov' },
    ]);
    expect(freshnessChips(investment(null), held('fixed_deposit'), TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Accrued to today' },
      { kind: 'neutral', label: 'Maturity date unavailable' },
    ]);
  });

  it('says Value when the holding kind is not known', () => {
    expect(freshnessChips(investment('2026-11-30'), null, TODAY)).toStrictEqual([
      { kind: 'neutral', label: 'Value as of 30 Nov' },
    ]);
  });
});

function noStatement(balanceKnown: boolean): Place {
  return {
    kind: 'bank',
    verification: {
      verifiedAsOf: null,
      verifiedBalance: null,
      pendingCount: 2,
      estimatedSince: '2026-11-13',
      balanceKnown,
    },
    lastCountedOn: null,
    valueAsOf: null,
  };
}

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

  it('says nothing about statements where the balance is unknown: the figure already says "Balance unknown" (N6)', () => {
    expect(freshnessChips(noStatement(false), null, TODAY)).toStrictEqual([]);
  });

  it('still says "No statement yet" for a balance a typed starting figure anchors', () => {
    expect(freshnessChips(noStatement(true), null, TODAY)).toStrictEqual([
      { kind: 'unverified', label: 'No statement yet' },
      { kind: 'estimated', label: 'Estimated since 13 Nov' },
    ]);
  });
});
