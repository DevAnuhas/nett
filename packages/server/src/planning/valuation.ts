/** Holding valuation rows and views (§5.9). */
import {
  daysToMaturity,
  fdValueMinor,
  formatBps,
  formatDayMonth,
  formatDayMonthYear,
  formatMicro,
  formatPriceMicro,
  isPriceStale,
  mmfValueMinor,
} from '@nett/core/planning/index.ts';
import { formatMoney } from '@nett/core/money.ts';
import type { Minor } from '@nett/core/types.ts';
import type { HoldingView } from '../contracts.ts';
import type { Ctx } from '../db.ts';
import { toMinor, toMinorOrNull } from './rows.ts';

interface HoldingRow {
  id: string;
  account_id: string;
  kind: HoldingView['kind'];
  name: string;
  currency: string;
  units_micro: bigint | null;
  principal_minor: bigint | null;
  rate_bps: number | null;
  start_date: string | null;
  maturity_date: string | null;
  manual_value_minor: bigint | null;
  valued_on: string | null;
  price_micro: bigint | null;
  price_as_of: string | null;
  cost_basis: string;
}

/** Open holdings (all, or only the given ids) with their latest price and cost basis. Closed ones are gone. */
async function holdingRows(ctx: Ctx, ids: readonly string[] | null): Promise<HoldingRow[]> {
  const only = ids === null ? null : [...ids];
  return ctx.tx<HoldingRow[]>`
    select h.id, h.account_id, h.kind, h.name, h.currency, h.units_micro, h.principal_minor, h.rate_bps,
           h.start_date::text, h.maturity_date::text, h.manual_value_minor, h.valued_on::text,
           p.price_micro, p.as_of::text as price_as_of,
           coalesce((select sum(l.amount_minor) from nett.ledger_lines l
                       join nett.transactions t on t.id = l.transaction_id
                      where l.account_id = h.account_id and l.currency = h.currency and t.state <> 'void'), 0)::text
             as cost_basis
    from nett.holdings h
    left join lateral (
      select price_micro, as_of from nett.holding_prices where holding_id = h.id order by as_of desc limit 1
    ) p on true
    where h.closed_at is null and (${only}::uuid[] is null or h.id = any(${only}::uuid[]))
    order by h.created_at, h.id`;
}

interface Valued {
  valueMinor: Minor;
  priceAsOf: string | null;
  priceStale: boolean;
  maturityDate: string | null;
  daysToMaturity: number | null;
  detail: string;
}

function valueMmf(r: HoldingRow, today: string, costBasis: Minor): Valued {
  const units = toMinor(r.units_micro ?? 0);
  const price = toMinorOrNull(r.price_micro);
  if (price === null || r.price_as_of === null) {
    // No price yet: show what went in, flagged stale, rather than a made-up market value.
    return {
      valueMinor: costBasis,
      priceAsOf: null,
      priceStale: true,
      maturityDate: null,
      daysToMaturity: null,
      detail: `${formatMicro(units)} units, no price yet`,
    };
  }
  return {
    valueMinor: mmfValueMinor(units, price, r.currency),
    priceAsOf: r.price_as_of,
    priceStale: isPriceStale(r.price_as_of, today),
    maturityDate: null,
    daysToMaturity: null,
    detail: `${formatMicro(units)} units x ${formatPriceMicro(price, r.currency)} (${formatDayMonth(r.price_as_of)})`,
  };
}

function valueDeposit(r: HoldingRow, today: string): Valued {
  const principal = toMinor(r.principal_minor ?? 0);
  const rateBps = r.rate_bps ?? 0;
  const start = r.start_date ?? today;
  const maturity = r.maturity_date ?? today;
  return {
    valueMinor: fdValueMinor({
      principalMinor: principal,
      rateBps,
      startDate: start,
      maturityDate: maturity,
      onDate: today,
    }),
    priceAsOf: null,
    priceStale: false,
    maturityDate: maturity,
    daysToMaturity: daysToMaturity(maturity, today),
    detail: `${formatMoney({ minor: principal, currency: r.currency })} at ${formatBps(rateBps)} from ${formatDayMonthYear(start)}, matures ${formatDayMonthYear(maturity)}`,
  };
}

function valueManual(r: HoldingRow): Valued {
  const value = toMinor(r.manual_value_minor ?? 0);
  const amount = formatMoney({ minor: value, currency: r.currency });
  return {
    valueMinor: value,
    priceAsOf: r.valued_on,
    priceStale: false,
    maturityDate: null,
    daysToMaturity: null,
    detail:
      r.valued_on === null
        ? `Valued at ${amount}`
        : `Valued at ${amount} on ${formatDayMonthYear(r.valued_on)}`,
  };
}

function toView(r: HoldingRow, today: string): HoldingView {
  const costBasis = toMinor(r.cost_basis);
  let valued: Valued = valueManual(r);
  if (r.kind === 'mmf') valued = valueMmf(r, today, costBasis);
  else if (r.kind === 'fixed_deposit') valued = valueDeposit(r, today);
  return {
    id: r.id,
    accountId: r.account_id,
    kind: r.kind,
    name: r.name,
    value: { minor: valued.valueMinor, currency: r.currency },
    costBasis: { minor: costBasis, currency: r.currency },
    gain: { minor: valued.valueMinor - costBasis, currency: r.currency },
    priceAsOf: valued.priceAsOf,
    priceStale: valued.priceStale,
    maturityDate: valued.maturityDate,
    daysToMaturity: valued.daysToMaturity,
    detail: valued.detail,
  };
}

export async function holdingViews(
  ctx: Ctx,
  today: string,
  ids: readonly string[] | null = null,
): Promise<HoldingView[]> {
  const rows = await holdingRows(ctx, ids);
  return rows.map((r) => toView(r, today));
}
