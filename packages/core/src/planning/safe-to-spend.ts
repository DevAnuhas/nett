/**
 * Safe to spend today (ARCHITECTURE.md §5.8). Integer minor units throughout; every division
 * truncates toward zero.
 *
 *   pool        = cycle.income − savings(confirmed or proposed) − plan.reserved
 *   spent       = personal spending with purchase date in [cycle.starts_on, yesterday]
 *   daysLeft    = cycle.ends_on − today + 1   (≥ 1)
 *   dailyBudget = trunc((pool − spent) / daysLeft)
 *   today       = max(0, min(dailyBudget − spentToday, spendableBalance))
 *   overBy      = dailyBudget − spentToday < 0 ? its absolute value : null
 *
 * No cycle yet → provisional: max(0, trunc(spendableBalance / 30)).
 */
import { formatMoney } from '../money.ts';
import type { AccountKind, Currency, Minor } from '../types.ts';
import { daysBetween, PlanningError } from './dates.ts';
import { formatDayMonth } from './format.ts';

export const PROVISIONAL_DAYS = 30;

/** Integer division rounding toward zero. */
export function truncDiv(numerator: Minor, denominator: number): Minor {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw new PlanningError(`bad division: ${numerator} / ${denominator}`);
  }
  const q = Number(BigInt(numerator) / BigInt(denominator));
  return q === 0 ? 0 : q;
}

export interface SafeToSpendCycle {
  startsOn: string;
  endsOn: string;
  incomeMinor: Minor;
  /** Confirmed or proposed savings for the cycle (0 when skipped or none). */
  savingsMinor: Minor;
  reservedMinor: Minor;
}

export interface SafeToSpendInput {
  today: string;
  cycle: SafeToSpendCycle | null;
  /** Personal spending with purchase date in [cycle.starts_on, yesterday]. */
  spentBeforeTodayMinor: Minor;
  spentTodayMinor: Minor;
  spendableBalanceMinor: Minor;
}

export interface SafeToSpendResult {
  provisional: boolean;
  todayMinor: Minor;
  overByMinor: Minor | null;
  dailyBudgetMinor: Minor;
  /** Cycle-only figures (null when provisional). */
  poolMinor: Minor | null;
  /** Spent this cycle including today. */
  spentMinor: Minor | null;
  /** pool − spent (including today). */
  remainingMinor: Minor | null;
  daysLeft: number | null;
  /** The budget allowed more today than the spendable accounts hold. */
  limitedByBalance: boolean;
}

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendResult {
  const { cycle } = input;
  if (cycle === null) {
    const daily = truncDiv(input.spendableBalanceMinor, PROVISIONAL_DAYS);
    return {
      provisional: true,
      poolMinor: null,
      spentMinor: null,
      remainingMinor: null,
      daysLeft: null,
      dailyBudgetMinor: daily,
      todayMinor: Math.max(0, daily),
      overByMinor: null,
      limitedByBalance: false,
    };
  }
  const poolMinor = cycle.incomeMinor - cycle.savingsMinor - cycle.reservedMinor;
  const daysLeft = Math.max(1, daysBetween(input.today, cycle.endsOn) + 1);
  const dailyBudgetMinor = truncDiv(poolMinor - input.spentBeforeTodayMinor, daysLeft);
  const leftToday = dailyBudgetMinor - input.spentTodayMinor;
  const spentMinor = input.spentBeforeTodayMinor + input.spentTodayMinor;
  return {
    provisional: false,
    poolMinor,
    spentMinor,
    remainingMinor: poolMinor - spentMinor,
    daysLeft,
    dailyBudgetMinor,
    todayMinor: Math.max(0, Math.min(leftToday, input.spendableBalanceMinor)),
    overByMinor: leftToday < 0 ? -leftToday : null,
    limitedByBalance: leftToday > 0 && leftToday > input.spendableBalanceMinor,
  };
}

export interface SpendablePlace {
  kind: AccountKind;
  isSpendable: boolean;
  /** False for a place known only from SMS: its balance is movement from zero, not money held. */
  balanceKnown: boolean;
  balanceMinor: Minor;
}

/**
 * Σ balances of spendable bank/cash/wallet places minus what is owed on credit cards (a card in
 * credit adds nothing: it is not cash you can move). A place whose balance is not known adds
 * nothing either: its SMS movement says nothing about what it holds. A card's SMS purchases are
 * debt even before its first statement, so they are still subtracted (that can only lower the
 * number, never inflate it).
 */
export function spendableBalance(places: readonly SpendablePlace[]): Minor {
  let total = 0;
  for (const p of places) {
    if (p.kind === 'credit_card') {
      total -= Math.max(0, -p.balanceMinor);
    } else if (
      p.balanceKnown &&
      p.isSpendable &&
      (p.kind === 'bank' || p.kind === 'cash' || p.kind === 'wallet')
    ) {
      total += p.balanceMinor;
    }
  }
  return total;
}

export interface ExplainContext {
  currency: Currency;
  endsOn: string | null;
  /** The cycle's end has passed and no new income has opened the next one. */
  overdue: boolean;
  spendableMinor: Minor;
}

/** One plain sentence for the Safe to spend card. */
export function explainSafeToSpend(r: SafeToSpendResult, ctx: ExplainContext): string {
  const fmt = (minor: Minor) => formatMoney({ minor, currency: ctx.currency });
  if (r.provisional || r.remainingMinor === null || r.daysLeft === null || ctx.endsOn === null) {
    return `No recent payday seen, so this is your spendable ${fmt(Math.max(0, ctx.spendableMinor))} spread over ${PROVISIONAL_DAYS} days.`;
  }
  if (r.remainingMinor < 0 && r.dailyBudgetMinor <= 0) {
    return `This cycle’s money is used up: you are ${fmt(-r.remainingMinor)} past it until the next payday.`;
  }
  if (r.overByMinor !== null) {
    return `You are ${fmt(r.overByMinor)} over today’s ${fmt(r.dailyBudgetMinor)}; the rest of the cycle shrinks to cover it.`;
  }
  if (r.limitedByBalance) {
    return `Your budget allows more today, but your spendable accounts hold only ${fmt(Math.max(0, ctx.spendableMinor))}.`;
  }
  if (ctx.overdue) {
    return `Payday is late: ${fmt(r.remainingMinor)} is left of the last cycle, so that is today’s limit until money comes in.`;
  }
  const days = r.daysLeft === 1 ? '1 day' : `${r.daysLeft} days`;
  return `${fmt(r.dailyBudgetMinor)} a day until ${formatDayMonth(ctx.endsOn)}: ${fmt(r.remainingMinor)} left of this cycle after savings and set-asides, over ${days}.`;
}
