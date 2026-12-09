/**
 * Safe to spend's reads and its contract view (ARCHITECTURE.md §5.8, D-129). The maths is core's
 * (computeSafeToSpend, upcomingBills); this file gathers what it needs from the ledger: the
 * spending-money places as they stood at the start of today, the confirmed recurring charges still
 * to pay before the next payday, and this cycle's purchases that may be those bills paid already.
 */
import { billsTotal, explainSafeToSpend, nextPaydayFor, upcomingBills } from '@nett/core/planning/index.ts';
import type { CyclePurchase, CycleSafeToSpend, NoPayday, SpendablePlace } from '@nett/core/planning/index.ts';
import type { AccountKind, Currency, Minor } from '@nett/core/types.ts';
import type { SafeToSpend } from '../contracts.ts';
import type { Ctx } from '../db.ts';
import { confirmedRecurringCharges } from '../recurring.ts';
import type { Cycle } from './cycles.ts';
import { placeSummaries } from './places.ts';
import { toMinor } from './rows.ts';
import { personalSpendingMoves } from './spending-sql.ts';

const money = (minor: Minor, currency: Currency) => ({ minor, currency });

/** Places that can hold spending money, and cards, whose debt is subtracted. */
const SPENDING_KINDS: readonly AccountKind[] = ['bank', 'cash', 'wallet', 'credit_card'];

/** The kinds a person adds as accounts; every workspace starts with only the cash wallet. */
const ACCOUNT_KINDS: ReadonlySet<AccountKind> = new Set(['bank', 'credit_card', 'wallet']);

/**
 * The spending-money places in one currency, each with its balance now and what today's personal
 * spending moved on it, and whether the person has added any account at all (in any currency).
 * Reads the same place summaries the UI shows, so "balance known" means one thing everywhere.
 */
export async function spendingPlaces(
  ctx: Ctx,
  currency: Currency,
  today: string,
): Promise<{ places: SpendablePlace[]; hasAccounts: boolean }> {
  const all = await placeSummaries(ctx, { kinds: SPENDING_KINDS, includeArchived: false });
  const inCurrency = all.filter((p) => p.currency === currency);
  const moved = await personalSpendingMoves(ctx, {
    placeIds: inCurrency.map((p) => p.id),
    on: today,
    currency,
  });
  return {
    hasAccounts: all.some((p) => ACCOUNT_KINDS.has(p.kind)),
    places: inCurrency.map((p) => ({
      kind: p.kind,
      isSpendable: p.isSpendable,
      // Only bank accounts and cards carry verification; cash and wallets are what you count.
      balanceKnown: p.verification?.balanceKnown ?? true,
      balanceMinor: p.balances.find((b) => b.currency === currency)?.minor ?? 0,
      movedTodayMinor: moved.get(p.id) ?? 0,
    })),
  };
}

/**
 * Purchases in [from, to] with a merchant: what left the person's places for each, in one currency.
 * Any source counts (SMS, statement, by hand), so a bill paid before its statement arrives is seen.
 */
async function purchasesBetween(
  ctx: Ctx,
  w: { from: string; to: string; currency: Currency },
): Promise<CyclePurchase[]> {
  const rows = await ctx.tx<{ merchant: string; date: string; amount: string }[]>`
    select t.merchant, t.purchase_date::text as date, (-sum(l.amount_minor))::text as amount
    from nett.transactions t
    join nett.ledger_lines l on l.transaction_id = t.id and l.amount_minor < 0 and l.currency = ${w.currency}
    where t.kind = 'purchase' and t.state <> 'void' and t.merchant is not null
      and t.purchase_date between ${w.from} and ${w.to}
    group by t.id, t.merchant, t.purchase_date
    order by t.purchase_date, t.id`;
  return rows.map((r) => ({
    merchant: r.merchant,
    date: r.date,
    amount: money(toMinor(r.amount), w.currency),
  }));
}

/**
 * The confirmed recurring charges still to pay before the next payday (late ones included) and
 * today's purchases that paid one of them (core bills.ts): a bill paid today still counts as a bill
 * today, so Safe to spend takes that payment out of today's spending instead of counting it twice.
 */
export async function billsForToday(
  ctx: Ctx,
  w: { cycle: Pick<Cycle, 'startsOn' | 'endsOn'>; today: string; currency: Currency },
): Promise<{ billsMinor: Minor; paidTodayMinor: Minor }> {
  const charges = await confirmedRecurringCharges(ctx);
  if (charges.length === 0) return { billsMinor: 0, paidTodayMinor: 0 };
  const purchases = await purchasesBetween(ctx, {
    from: w.cycle.startsOn,
    to: w.today,
    currency: w.currency,
  });
  const bills = upcomingBills(charges, purchases, {
    today: w.today,
    nextPayday: nextPaydayFor(w.cycle, w.today),
    cycleStart: w.cycle.startsOn,
    currency: w.currency,
  });
  return { billsMinor: billsTotal(bills.due), paidTodayMinor: bills.paidTodayMinor };
}

/** What the contract needs besides the maths: the cycle row, the set-asides and what was spent. */
export interface CycleFacts {
  cycle: Cycle;
  reservedMinor: Minor;
  /** Personal spending this cycle, today included: what was actually spent. */
  spentMinor: Minor;
  /** Personal spending today, a bill paid today included. */
  spentTodayMinor: Minor;
}

/** Before the first payday (or once the last cycle is stale): no number, only the line (D-129). */
export function noPaydayView(r: NoPayday, facts: { currency: Currency; spendableMinor: Minor }): SafeToSpend {
  const { currency } = facts;
  return {
    today: money(0, currency),
    overBy: null,
    cycle: null,
    provisional: true,
    spendableBalance: money(facts.spendableMinor, currency),
    explanation: explainSafeToSpend(r, currency),
    state: 'no_payday',
    upcomingBills: money(0, currency),
  };
}

/** A payday cycle's figure, with the fields installed apps read kept as they were (D-129). */
export function cycleView(
  r: CycleSafeToSpend,
  facts: { currency: Currency; spendableMinor: Minor; cycle: CycleFacts },
): SafeToSpend {
  const { currency } = facts;
  const { cycle, reservedMinor, spentMinor, spentTodayMinor } = facts.cycle;
  return {
    today: money(r.todayMinor, currency),
    overBy: r.overByMinor === null ? null : money(r.overByMinor, currency),
    cycle: {
      id: cycle.id,
      startsOn: cycle.startsOn,
      endsOn: cycle.endsOn,
      daysLeft: r.daysLeft,
      income: cycle.income,
      savings: { proposed: money(cycle.savingsMinor, currency), status: cycle.savingsStatus },
      reserved: money(reservedMinor, currency),
      spentPersonal: money(spentMinor, currency),
      spentToday: money(spentTodayMinor, currency),
      remaining: money(r.remainingMinor, currency),
    },
    provisional: false,
    spendableBalance: money(facts.spendableMinor, currency),
    explanation: explainSafeToSpend(r, currency),
    state: r.state,
    upcomingBills: money(r.upcomingBillsMinor, currency),
  };
}
