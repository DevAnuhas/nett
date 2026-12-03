/**
 * What Home shows for an investment place (D-038): its holdings' current value (MMF units ×
 * latest price, a deposit's accrued value, an asset's valuation), the same figure Plan shows, not
 * the ledger cost. Pure.
 */
import type { Money } from '@nett/core/types.ts';
import type { HoldingView } from '@nett/server/contracts.ts';

export interface InvestmentView {
  value: Money[];
  /** The kind that dates the value: an MMF's price if there is one, else an asset's valuation. */
  holdingKind: HoldingView['kind'];
  label: string;
  /** The earliest maturity among the place's fixed deposits (their freshness line); null when none. */
  maturesOn: string | null;
}

const LABEL: Record<HoldingView['kind'], string> = {
  mmf: 'Money market fund',
  fixed_deposit: 'Fixed deposit',
  manual_asset: 'Asset',
};

const DATING_ORDER: readonly HoldingView['kind'][] = ['mmf', 'manual_asset', 'fixed_deposit'];

function sum(values: readonly Money[]): Money[] {
  const totals = new Map<string, number>();
  for (const v of values) totals.set(v.currency, (totals.get(v.currency) ?? 0) + v.minor);
  return [...totals]
    .map(([currency, minor]) => ({ minor, currency }))
    .toSorted((a, b) => a.currency.localeCompare(b.currency));
}

function earliestMaturity(list: readonly HoldingView[]): string | null {
  const dates = list.flatMap((h) =>
    h.kind === 'fixed_deposit' && h.maturityDate !== null ? [h.maturityDate] : [],
  );
  return dates.toSorted()[0] ?? null;
}

export function investmentViews(holdings: readonly HoldingView[]): ReadonlyMap<string, InvestmentView> {
  const byPlace = new Map<string, HoldingView[]>();
  for (const h of holdings) byPlace.set(h.accountId, [...(byPlace.get(h.accountId) ?? []), h]);
  return new Map(
    [...byPlace].map(([accountId, list]) => {
      const kinds = new Set(list.map((h) => h.kind));
      const holdingKind = DATING_ORDER.find((k) => kinds.has(k)) ?? 'manual_asset';
      return [
        accountId,
        {
          value: sum(list.map((h) => h.value)),
          holdingKind,
          label: kinds.size > 1 ? 'Holdings' : LABEL[holdingKind],
          maturesOn: earliestMaturity(list),
        },
      ];
    }),
  );
}
