import { describe, expect, it } from 'vitest';
import type { HoldingView } from '@nett/server/contracts.ts';
import { investmentViews } from './investments';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

function holding(accountId: string, kind: HoldingView['kind'], value: number): HoldingView {
  return {
    id: `h-${accountId}-${kind}-${value}`,
    accountId,
    kind,
    name: `${kind} holding`,
    value: LKR(value),
    costBasis: LKR(value),
    gain: LKR(0),
    priceAsOf: null,
    priceStale: false,
    maturityDate: null,
    daysToMaturity: null,
    detail: '',
  };
}

describe('investmentViews', () => {
  it('values each investment place at its holdings’ value, with a plain kind', () => {
    const views = investmentViews([
      holding('p-mmf', 'mmf', 31_284_017),
      holding('p-fd', 'fixed_deposit', 20_739_726),
    ]);
    expect(views.get('p-mmf')).toStrictEqual({
      value: [LKR(31_284_017)],
      holdingKind: 'mmf',
      label: 'Money market fund',
      maturesOn: null,
    });
    expect(views.get('p-fd')).toStrictEqual({
      value: [LKR(20_739_726)],
      holdingKind: 'fixed_deposit',
      label: 'Fixed deposit',
      maturesOn: null,
    });
  });

  it('adds up several holdings on one place, dated by its MMF when it has one', () => {
    const views = investmentViews([holding('p', 'manual_asset', 100_000), holding('p', 'mmf', 50_000)]);
    expect(views.get('p')).toStrictEqual({
      value: [LKR(150_000)],
      holdingKind: 'mmf',
      label: 'Holdings',
      maturesOn: null,
    });
  });

  it('calls a manual asset an asset, and knows nothing of places without holdings', () => {
    const views = investmentViews([holding('p-car', 'manual_asset', 420_000_000)]);
    expect(views.get('p-car')?.label).toBe('Asset');
    expect(views.get('elsewhere')).toBeUndefined();
  });

  it('carries the earliest maturity of a place’s fixed deposits, for its freshness line', () => {
    const later = { ...holding('p-fd', 'fixed_deposit', 100), id: 'fd-later', maturityDate: '2027-06-30' };
    const sooner = { ...holding('p-fd', 'fixed_deposit', 200), id: 'fd-sooner', maturityDate: '2027-01-15' };
    expect(investmentViews([later, sooner]).get('p-fd')?.maturesOn).toBe('2027-01-15');
  });
});
