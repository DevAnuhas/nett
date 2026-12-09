/**
 * The one SQL definition of "spending" (§5.7, §5.8): expense-place lines of non-void
 * transactions, by purchase date, in one currency. The personal view also drops project-tagged
 * transactions. Transfers and asset moves never put lines on expense places, except bank fees
 * folded into them, which are real spending and stay in; asset sales, investments and opening
 * balances are excluded by kind as a guard.
 */
import type { TodaysTransaction } from '@nett/core/planning/index.ts';
import type { Currency, Minor } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { toMinor } from './rows.ts';

export interface SpendingWindow {
  from: string;
  to: string;
  currency: Currency;
  includeProjects: boolean;
}

export interface SpendingRow {
  transactionId: string;
  categoryId: string;
  categoryName: string;
  amountMinor: Minor;
  date: string;
  merchant: string | null;
  description: string;
  projectId: string | null;
  projectName: string | null;
}

interface RawSpendingRow {
  transaction_id: string;
  category_id: string;
  category_name: string;
  amount: string;
  date: string;
  merchant: string | null;
  description: string;
  project_id: string | null;
  project_name: string | null;
}

export async function spendingRows(ctx: Ctx, w: SpendingWindow): Promise<SpendingRow[]> {
  const rows = await ctx.tx<RawSpendingRow[]>`
    select l.transaction_id, l.account_id as category_id, a.name as category_name,
           l.amount_minor::text as amount, t.purchase_date::text as date, t.merchant, t.description,
           t.project_id, p.name as project_name
    from nett.ledger_lines l
    join nett.accounts a on a.id = l.account_id and a.kind = 'expense'
    join nett.transactions t on t.id = l.transaction_id
    left join nett.projects p on p.id = t.project_id
    where t.state <> 'void'
      and t.kind not in ('asset_sale', 'investment', 'opening_balance')
      and l.currency = ${w.currency}
      and t.purchase_date between ${w.from} and ${w.to}
      and (${w.includeProjects} or t.project_id is null)
    order by t.purchase_date, l.transaction_id, l.position`;
  return rows.map((r) => ({
    transactionId: r.transaction_id,
    categoryId: r.category_id,
    categoryName: r.category_name,
    amountMinor: toMinor(r.amount),
    date: r.date,
    merchant: r.merchant,
    description: r.description,
    projectId: r.project_id,
    projectName: r.project_name,
  }));
}

/**
 * One day's personal spending transactions (the ones spendingRows counts with includeProjects
 * false: an expense line, not void, not an asset sale, investment or opening balance, no project),
 * plus the bills paid that day (`billIds`, project or not), each with what the person spent in it
 * and its lines on the given places. Core puts them back per transaction to see the spending money
 * at the start of the day (spendingMoneyAtStartOfDay, §5.8); a bill goes back whole.
 */
export async function todaysSpending(
  ctx: Ctx,
  w: { placeIds: readonly string[]; on: string; currency: Currency; billIds: readonly string[] },
): Promise<TodaysTransaction[]> {
  if (w.placeIds.length === 0) return [];
  const bills = [...w.billIds];
  const rows = await ctx.tx<
    { id: string; spent: string; whole: boolean; account_id: string; amount: string }[]
  >`
    with spending as (
      select t.id, sum(e.amount_minor)::bigint as spent, t.id = any(${bills}::uuid[]) as whole
      from nett.transactions t
      join nett.ledger_lines e on e.transaction_id = t.id and e.currency = ${w.currency}
      join nett.accounts ea on ea.id = e.account_id and ea.kind = 'expense'
      where t.purchase_date = ${w.on}
        and t.state <> 'void'
        and t.kind not in ('asset_sale', 'investment', 'opening_balance')
        and (t.project_id is null or t.id = any(${bills}::uuid[]))
      group by t.id
      having sum(e.amount_minor) <> 0 or t.id = any(${bills}::uuid[])
    )
    select s.id, s.spent::text as spent, s.whole, l.account_id, l.amount_minor::text as amount
    from spending s
    join nett.ledger_lines l on l.transaction_id = s.id
    where l.account_id = any(${[...w.placeIds]}::uuid[]) and l.currency = ${w.currency}
    order by s.id, l.position`;
  const byId = new Map<string, TodaysTransaction>();
  for (const r of rows) {
    const tx = byId.get(r.id) ?? { spentMinor: toMinor(r.spent), wholeOutflow: r.whole, lines: [] };
    tx.lines.push({ placeId: r.account_id, amountMinor: toMinor(r.amount) });
    byId.set(r.id, tx);
  }
  return [...byId.values()];
}

export function sumMinor(rows: readonly { amountMinor: Minor }[]): Minor {
  return rows.reduce((total, r) => total + r.amountMinor, 0);
}

/** Running total of each project: Σ expense lines of its tagged, non-void transactions (all time). */
export async function projectTotals(ctx: Ctx): Promise<Map<string, Minor>> {
  const rows = await ctx.tx<{ project_id: string; total: string }[]>`
    select t.project_id, sum(l.amount_minor)::text as total
    from nett.transactions t
    join nett.projects p on p.id = t.project_id
    join nett.ledger_lines l on l.transaction_id = t.id and l.currency = p.currency
    join nett.accounts a on a.id = l.account_id and a.kind = 'expense'
    where t.state <> 'void'
    group by t.project_id`;
  return new Map(rows.map((r) => [r.project_id, toMinor(r.total)]));
}
