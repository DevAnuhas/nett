/** Owner: planning builder. Goals and holdings read models (writes go through planning.setPlan). */
import {
  averageSavingRate,
  explainGoal,
  goalOnTrack,
  goalProgressBps,
  goalTarget,
  projectedDate,
  proposeSavings,
  SAVING_RATE_CYCLES,
} from '@nett/core/planning/index.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import type { Ctx } from './db.ts';
import type { GoalView, HoldingView } from './contracts.ts';
import { completeCycles } from './planning/cycles.ts';
import type { Cycle } from './planning/cycles.ts';
import { loadOwner, loadPlaces, loadPlanSettings, toMinor, toMinorOrNull } from './planning/rows.ts';
import type { PlanSettings } from './planning/rows.ts';
import { holdingViews } from './planning/valuation.ts';

export async function getHoldings(ctx: Ctx): Promise<HoldingView[]> {
  const { today } = await loadOwner(ctx);
  return holdingViews(ctx, today);
}

interface GoalRow {
  id: string;
  name: string;
  currency: string;
  target_mode: 'fixed' | 'per_unit';
  target_minor: bigint | null;
  unit_label: string | null;
  unit_price_minor: bigint | null;
  quantity_milli: bigint | null;
  deposit_bps: number | null;
  funding_account_ids: string[];
  funding_holding_ids: string[];
  target_date: string | null;
}

async function balancesOf(ctx: Ctx, ids: readonly string[], currency: Currency): Promise<Minor> {
  if (ids.length === 0) return 0;
  const row = await ctx.tx<{ total: string }[]>`
    select coalesce(sum(balance_minor), 0)::text as total from nett.account_balances
    where account_id = any(${[...ids]}::uuid[]) and currency = ${currency}`;
  return toMinor(row[0]?.total ?? 0);
}

/** Net inflow to the places in each cycle (opening balances are not saving). */
async function inflowsPerCycle(
  ctx: Ctx,
  placeIds: readonly string[],
  currency: Currency,
  cycles: readonly Cycle[],
): Promise<Minor[]> {
  if (cycles.length === 0) return [];
  if (placeIds.length === 0) return cycles.map(() => 0);
  const rows = await ctx.tx<{ idx: number; total: string }[]>`
    select c.idx::int as idx, coalesce(sum(l.amount_minor), 0)::text as total
    from unnest(${cycles.map((c) => c.startsOn)}::date[], ${cycles.map((c) => c.endsOn)}::date[])
           with ordinality as c(starts_on, ends_on, idx)
    left join nett.transactions t
      on t.purchase_date between c.starts_on and c.ends_on and t.state <> 'void' and t.kind <> 'opening_balance'
    left join nett.ledger_lines l
      on l.transaction_id = t.id and l.account_id = any(${[...placeIds]}::uuid[]) and l.currency = ${currency}
    group by c.idx order by c.idx`;
  return rows.map((r) => toMinor(r.total));
}

/** Income the percentage plan applies to: the latest payday, else the largest expected salary. */
async function planIncome(ctx: Ctx, currency: Currency): Promise<Minor> {
  const latest = await ctx.tx<{ income: string }[]>`
    select income_minor::text as income from nett.pay_cycles where currency = ${currency}
    order by starts_on desc, created_at desc limit 1`;
  if (latest[0]) return toMinor(latest[0].income);
  const expected = await ctx.tx<{ expected: string | null }[]>`
    select max(expected_minor)::text as expected from nett.income_profiles where is_salary`;
  return toMinorOrNull(expected[0]?.expected) ?? 0;
}

/** The plan's savings per cycle in this currency (used until there is history). */
async function planRate(ctx: Ctx, plan: PlanSettings, currency: Currency): Promise<Minor> {
  if (plan.savingsMode === 'none' || plan.savingsToAccountId === null) return 0;
  const places = await loadPlaces(ctx, [plan.savingsToAccountId]);
  if (places.get(plan.savingsToAccountId)?.currency !== currency) return 0;
  if (plan.savingsMode === 'fixed') return plan.savingsValue;
  const income = await planIncome(ctx, currency);
  return proposeSavings({ mode: 'percent', value: plan.savingsValue, income: { minor: income, currency } });
}

export async function getGoals(ctx: Ctx): Promise<GoalView[]> {
  const owner = await loadOwner(ctx);
  const plan = await loadPlanSettings(ctx);
  const goals = await ctx.tx<GoalRow[]>`
    select id, name, currency, target_mode, target_minor, unit_label, unit_price_minor, quantity_milli, deposit_bps,
           funding_account_ids, funding_holding_ids, target_date::text
    from nett.goals where archived_at is null order by created_at, id`;
  if (goals.length === 0) return [];
  const holdingIds = [...new Set(goals.flatMap((g) => g.funding_holding_ids))];
  const fundingHoldings = await holdingViews(ctx, owner.today, holdingIds);
  const holdings = new Map(fundingHoldings.map((h) => [h.id, h]));
  const cycles = await completeCycles(ctx, owner.today, SAVING_RATE_CYCLES);
  const views: GoalView[] = [];
  for (const g of goals) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a handful of goals; each needs its own funding queries
    views.push(await goalView(ctx, { goal: g, holdings, cycles, plan, today: owner.today }));
  }
  return views;
}

interface GoalContext {
  goal: GoalRow;
  holdings: ReadonlyMap<string, HoldingView>;
  cycles: readonly Cycle[];
  plan: PlanSettings;
  today: string;
}

async function goalView(
  ctx: Ctx,
  { goal: g, holdings, cycles, plan, today }: GoalContext,
): Promise<GoalView> {
  const { currency } = g;
  const unitPriceMinor = toMinorOrNull(g.unit_price_minor);
  const quantityMilli = toMinorOrNull(g.quantity_milli);
  const { fullPriceMinor, targetMinor } = goalTarget({
    targetMode: g.target_mode,
    targetMinor: toMinorOrNull(g.target_minor),
    unitPriceMinor,
    quantityMilli,
    depositBps: g.deposit_bps,
  });
  const funding = g.funding_holding_ids.map((id) => holdings.get(id)).filter((h) => h !== undefined);
  const fromHoldings = funding
    .filter((h) => h.value.currency === currency)
    .reduce((s, h) => s + h.value.minor, 0);
  const savedMinor = (await balancesOf(ctx, g.funding_account_ids, currency)) + fromHoldings;
  const places = [...g.funding_account_ids, ...funding.map((h) => h.accountId)];
  const history = averageSavingRate(await inflowsPerCycle(ctx, places, currency, cycles));
  const rateMinor = history ?? (await planRate(ctx, plan, currency));
  const projected = projectedDate({ today, targetMinor, savedMinor, monthlyRateMinor: rateMinor });
  const reached = savedMinor >= targetMinor;
  return {
    id: g.id,
    name: g.name,
    target: { minor: targetMinor, currency },
    fullPrice: { minor: fullPriceMinor, currency },
    saved: { minor: savedMinor, currency },
    progressBps: goalProgressBps(savedMinor, targetMinor),
    monthlySavingRate: { minor: rateMinor, currency },
    projectedDate: projected,
    targetDate: g.target_date,
    onTrack: goalOnTrack({ projectedDate: projected, targetDate: g.target_date, reached }),
    explanation: explainGoal({
      currency,
      monthlyRateMinor: rateMinor,
      projectedDate: projected,
      reached,
      fromPlan: history === null,
    }),
    ...goalUnits(g, unitPriceMinor, quantityMilli),
    depositBps: g.deposit_bps,
  };
}

/**
 * A goal's units, only for a per-unit goal. GoalView has no mode, and readers (the web and the
 * iPhone app) take a goal with a unit price and a quantity for a per-unit one. A fixed goal stored
 * with units (switched from per-unit, or sent units by an agent, before mergeTarget dropped them)
 * would open as per-unit and an untouched Save would replace its target with units x price.
 */
function goalUnits(
  g: GoalRow,
  unitPriceMinor: number | null,
  quantityMilli: number | null,
): Pick<GoalView, 'unitLabel' | 'unitPrice' | 'quantityMilli'> {
  if (g.target_mode !== 'per_unit') return { unitLabel: null, unitPrice: null, quantityMilli: null };
  return {
    unitLabel: g.unit_label,
    unitPrice: unitPriceMinor === null ? null : { minor: unitPriceMinor, currency: g.currency },
    quantityMilli,
  };
}
