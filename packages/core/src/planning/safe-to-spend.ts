/**
 * Safe to spend today (ARCHITECTURE.md §5.8, D-129). The owner's rule: last payday's income, less
 * the upcoming bills and the savings target, spread over the days to the next payday; nothing
 * until a payday is seen; only money in accounts marked as spending money counts. Integer minor
 * units throughout; every division truncates toward zero.
 *
 *   incomeLeft  = income − savings − reserved − upcomingBills − spent before today
 *   balanceLeft = spending money at the start of today − upcomingBills
 *   available   = min(incomeLeft, balanceLeft)   (incomeLeft alone while no spending account's
 *                 balance is known: unknown is not zero)
 *   daysLeft    = nextPayday − today            (≥ 1; 1 once payday is late)
 *   dailyBudget = whole(available / daysLeft)
 *   today       = max(0, whole(dailyBudget − spentToday))
 *   overBy      = spentToday − dailyBudget when that is positive (and something was available)
 *
 * whole() cuts down toward zero to whole currency units (truncateToWholeMajor): the figure is a
 * share of an estimate, so cents would be false precision, and every client gets the same number.
 *
 * Bills already paid are in "spent", never in upcomingBills (bills.ts), so nothing counts twice.
 * Both sides are taken at the start of today, so today's spending comes off today's share once.
 * No payday seen → no number at all (state 'no_payday').
 */
import { add, allocate, exponent, formatMoney, formatMoneyWhole, truncateToWholeMajor } from '../money.ts';
import type { AccountKind, Currency, Minor } from '../types.ts';
import { addDays, daysBetween, PlanningError } from './dates.ts';
import { formatDayMonth } from './format.ts';

/** Integer division rounding toward zero. */
export function truncDiv(numerator: Minor, denominator: number): Minor {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator === 0) {
    throw new PlanningError(`bad division: ${numerator} / ${denominator}`);
  }
  const q = Number(BigInt(numerator) / BigInt(denominator));
  return q === 0 ? 0 : q;
}

export const SAFE_TO_SPEND_STATES = [
  'no_payday',
  'normal',
  'limited_by_balance',
  'over_today',
  'used_up',
  'payday_late',
] as const;
export type SafeToSpendState = (typeof SAFE_TO_SPEND_STATES)[number];

export interface SafeToSpendCycle {
  startsOn: string;
  endsOn: string;
  incomeMinor: Minor;
  /** Confirmed or proposed savings for the cycle (0 when skipped or none). */
  savingsMinor: Minor;
  /** The plan's set-asides ("Reserved each cycle"). */
  reservedMinor: Minor;
}

export interface SafeToSpendInput {
  today: string;
  cycle: SafeToSpendCycle | null;
  /** Personal spending with purchase date in [cycle.starts_on, yesterday]. */
  spentBeforeTodayMinor: Minor;
  spentTodayMinor: Minor;
  /** Spending money at the start of today (spendingMoneyAtStartOfDay); null while unknown. */
  spendingMoneyMinor: Minor | null;
  /** Confirmed recurring charges still to pay before the next payday (billsTotal). */
  upcomingBillsMinor: Minor;
  /** The cycle's currency: its exponent sets what a whole unit is. */
  currency: Currency;
  /** The person has added a bank account, card or wallet (every workspace starts with only cash). */
  hasAccounts: boolean;
  /** No cycle because the last payday Nett saw is too old to run on, not because there was none. */
  stalePayday: boolean;
}

export interface NoPayday {
  state: 'no_payday';
  /** Whether to ask for an account: never ask someone who has one (D-129). */
  hasAccounts: boolean;
  /** A payday was seen, but its cycle ended more than a cycle ago: never say "no payday seen". */
  stale: boolean;
}

export interface CycleSafeToSpend {
  state: Exclude<SafeToSpendState, 'no_payday'>;
  endsOn: string;
  /** Today up to the next payday; 1 once payday is late. */
  daysLeft: number;
  /** income − savings − reserved − upcoming bills − spent before today. */
  incomeLeftMinor: Minor;
  /** Spending money at the start of today − upcoming bills; null while no spending balance is known. */
  balanceLeftMinor: Minor | null;
  /** min(incomeLeft, balanceLeft): what the days to payday share. */
  availableMinor: Minor;
  /** available / daysLeft, cut down to whole units: today's share before today's spending. */
  dailyBudgetMinor: Minor;
  /** The hero number: never negative, in whole units. */
  todayMinor: Minor;
  overByMinor: Minor | null;
  /** available − spent today: what is left of this cycle now. */
  remainingMinor: Minor;
  upcomingBillsMinor: Minor;
  /** The spending accounts, not the pay, set the number. */
  limitedByBalance: boolean;
}

export type SafeToSpendResult = NoPayday | CycleSafeToSpend;

/** The day the next cycle is expected to start: the day after this one ends, or tomorrow once that has passed. */
export function nextPaydayFor(cycle: { endsOn: string }, today: string): string {
  const expected = addDays(cycle.endsOn, 1);
  return expected > today ? expected : addDays(today, 1);
}

function stateOf(
  r: Pick<CycleSafeToSpend, 'availableMinor' | 'limitedByBalance'>,
  leftToday: Minor,
  late: boolean,
): CycleSafeToSpend['state'] {
  if (r.availableMinor <= 0) return 'used_up';
  if (leftToday < 0) return 'over_today';
  if (late) return 'payday_late';
  return r.limitedByBalance ? 'limited_by_balance' : 'normal';
}

export function computeSafeToSpend(input: SafeToSpendInput): SafeToSpendResult {
  const { cycle } = input;
  if (cycle === null) return { state: 'no_payday', hasAccounts: input.hasAccounts, stale: input.stalePayday };
  const bills = input.upcomingBillsMinor;
  const incomeLeftMinor =
    cycle.incomeMinor - cycle.savingsMinor - cycle.reservedMinor - bills - input.spentBeforeTodayMinor;
  const balanceLeftMinor = input.spendingMoneyMinor === null ? null : input.spendingMoneyMinor - bills;
  const limitedByBalance = balanceLeftMinor !== null && balanceLeftMinor < incomeLeftMinor;
  const availableMinor = balanceLeftMinor !== null && limitedByBalance ? balanceLeftMinor : incomeLeftMinor;
  const daysLeft = daysBetween(input.today, nextPaydayFor(cycle, input.today));
  const whole = (minor: Minor) => truncateToWholeMajor({ minor, currency: input.currency }).minor;
  const dailyBudgetMinor = whole(truncDiv(availableMinor, daysLeft));
  const leftToday = dailyBudgetMinor - input.spentTodayMinor;
  const state = stateOf({ availableMinor, limitedByBalance }, leftToday, input.today > cycle.endsOn);
  return {
    state,
    endsOn: cycle.endsOn,
    daysLeft,
    incomeLeftMinor,
    balanceLeftMinor,
    availableMinor,
    dailyBudgetMinor,
    todayMinor: state === 'used_up' ? 0 : Math.max(0, whole(leftToday)),
    overByMinor: state === 'over_today' ? -leftToday : null,
    remainingMinor: availableMinor - input.spentTodayMinor,
    upcomingBillsMinor: bills,
    limitedByBalance,
  };
}

export interface SpendablePlace {
  id: string;
  kind: AccountKind;
  /** Marked as spending money (the account's "Counts toward Safe to spend" switch). */
  isSpendable: boolean;
  /** False for a place known only from SMS: its balance is movement from zero, not money held. */
  balanceKnown: boolean;
  balanceMinor: Minor;
}

/** One line of today's transaction on a money place. */
export interface TodaysLine {
  placeId: string;
  amountMinor: Minor;
}

/** One of today's spending transactions, as it moved the places that make up spending money. */
export interface TodaysTransaction {
  /** Σ its expense lines: what the person spent in it (negative for a refund). */
  spentMinor: Minor;
  /** A bill paid today: its whole outflow goes back, as the bill counts it whole (D-129). */
  wholeOutflow: boolean;
  /** Its lines on money places, by place id. */
  lines: TodaysLine[];
}

function counts(p: SpendablePlace): boolean {
  return p.balanceKnown && p.isSpendable && (p.kind === 'bank' || p.kind === 'cash' || p.kind === 'wallet');
}

function spendingMoney(places: readonly SpendablePlace[], balance: (p: SpendablePlace) => Minor): Minor {
  let total = 0;
  for (const p of places) {
    if (p.kind === 'credit_card') total -= Math.max(0, -balance(p));
    else if (counts(p)) total += balance(p);
  }
  return total;
}

/**
 * Σ balances of spending-money bank/cash/wallet places minus what is owed on credit cards, now (a
 * card in credit adds nothing: it is not cash you can move). A place whose balance is not known
 * adds nothing either: its SMS movement says nothing about what it holds. A card's SMS purchases are
 * debt even before its first statement, so they are still subtracted (that can only lower the
 * number, never inflate it). Accounts not marked as spending money, savings among them, are out.
 */
export function spendableBalance(places: readonly SpendablePlace[]): Minor {
  return spendingMoney(places, (p) => p.balanceMinor);
}

/**
 * Lines of one sign on a card, which together give up `giveUp` of their size (what credit paid
 * for, or what went into credit): the rest is split over them in proportion to their size.
 */
function shareOut(lines: readonly TodaysLine[], giveUp: Minor, counted: Map<TodaysLine, Minor>): void {
  if (lines.length === 0) return;
  const sizes = lines.map((l) => Math.abs(l.amountMinor));
  const size = add(...sizes);
  const kept = size - Math.min(size, Math.max(0, giveUp));
  const sign = lines.some((l) => l.amountMinor < 0) ? -1 : 1;
  const parts = allocate(sign * kept, sizes);
  for (const [i, line] of lines.entries()) counted.set(line, parts[i] ?? 0);
}

/**
 * What each of a card's lines today did to the debt it carries; a card counts only for what it owes
 * (D-129). Its balance at the start of the day is its balance now less today's lines on it. Together
 * its purchases count for the debt they made: they give up what the credit it held at the start paid
 * for. Together its payments count for the debt they cleared: they give up what went into credit it
 * still holds. Each side is split over its lines in proportion, so the order they came in never
 * matters, and the two sides add up to the change in what the card owes.
 */
function countCard(
  card: SpendablePlace,
  lines: readonly TodaysLine[],
  counted: Map<TodaysLine, Minor>,
): void {
  const start = card.balanceMinor - add(...lines.map((l) => l.amountMinor));
  const creditAtStart = Math.max(0, start);
  const creditNow = Math.max(0, card.balanceMinor);
  shareOut(
    lines.filter((l) => l.amountMinor < 0),
    creditAtStart - creditNow,
    counted,
  );
  shareOut(
    lines.filter((l) => l.amountMinor > 0),
    creditNow - creditAtStart,
    counted,
  );
}

/**
 * How much each of today's lines moved spending money. A counted money place: all of it. A card:
 * what it did to the debt (countCard). Any other place: nothing.
 */
function countedLines(
  places: readonly SpendablePlace[],
  today: readonly TodaysTransaction[],
): Map<TodaysLine, Minor> {
  const byId = new Map(places.map((p) => [p.id, p]));
  const lines = today.flatMap((tx) => tx.lines);
  const counted = new Map<TodaysLine, Minor>();
  for (const line of lines) {
    const place = byId.get(line.placeId);
    if (place !== undefined && place.kind !== 'credit_card' && counts(place)) {
      counted.set(line, line.amountMinor);
    }
  }
  for (const card of places) {
    if (card.kind === 'credit_card') {
      countCard(
        card,
        lines.filter((l) => l.placeId === card.id),
        counted,
      );
    }
  }
  return counted;
}

/**
 * What one of today's transactions moved spending money by, as it is put back to see the start of
 * the day: never more than it spent, and never the other way. A purchase, or money moved between
 * counted places (an ATM withdrawal nets to its fee), goes back whole. A larger outflow is cut to
 * what it spent: a transfer to savings or into a card's credit puts back its fee, a payment split
 * with a friend the person's own share. Money that came in (from savings, or out of a card's
 * credit) puts nothing back: its fee was not paid from spending money, and today's spending
 * counts it once. A refund takes back what came in, up to the refund. A bill paid today goes back
 * whole.
 */
function putBack(tx: TodaysTransaction, counted: ReadonlyMap<TodaysLine, Minor>): Minor {
  const out = -add(...tx.lines.map((l) => counted.get(l) ?? 0));
  if (tx.wholeOutflow) return out;
  const low = Math.min(0, tx.spentMinor);
  const high = Math.max(0, tx.spentMinor);
  return Math.min(high, Math.max(low, out));
}

/**
 * Spending money as it stood at the start of today (today's spending put back, transaction by
 * transaction), or null while no spending-money bank account or wallet has a known balance: then
 * what the person holds is unknown, not zero (the cash wallet alone reads 0 until it is counted,
 * so it does not anchor it).
 */
export function spendingMoneyAtStartOfDay(
  places: readonly SpendablePlace[],
  today: readonly TodaysTransaction[],
): Minor | null {
  if (!places.some((p) => counts(p) && p.kind !== 'cash')) return null;
  const counted = countedLines(places, today);
  return add(spendableBalance(places), ...today.map((tx) => putBack(tx, counted)));
}

const NO_PAYDAY_EXPLANATION =
  'No payday seen yet: once your pay lands, Nett shares it, less bills and savings, over the days to the next payday.';
const NO_ACCOUNTS_EXPLANATION =
  'Add the account your pay lands in: once Nett sees a payday, it shares that pay, less bills and savings, over the days to the next one.';
const STALE_PAYDAY_EXPLANATION =
  'No recent payday: once your next pay lands, Nett shares it, less bills and savings, over the days to the payday after.';

function explainNoPayday(r: NoPayday): string {
  if (r.stale) return STALE_PAYDAY_EXPLANATION;
  return r.hasAccounts ? NO_PAYDAY_EXPLANATION : NO_ACCOUNTS_EXPLANATION;
}

/** Exact amounts (what was spent, held or is due) and whole ones (the shares Safe to spend gives). */
interface Formats {
  exact: (minor: Minor) => string;
  whole: (minor: Minor) => string;
  /** One whole unit: 'Rs 1'. */
  unit: string;
}

function explainUsedUp(r: CycleSafeToSpend, fmt: Formats): string {
  const short = -r.availableMinor;
  if (r.limitedByBalance) {
    return short > 0
      ? `Your spending accounts are used up: ${fmt.exact(short)} short after bills and card debts until the next payday.`
      : 'Your spending accounts are used up until the next payday.';
  }
  return short > 0
    ? `This cycle’s money is used up: you are ${fmt.exact(short)} past it until the next payday.`
    : 'This cycle’s money is used up until the next payday.';
}

function explainShare(r: CycleSafeToSpend, fmt: Formats): string {
  const days = r.daysLeft === 1 ? '1 day' : `${r.daysLeft} days`;
  // Something is left, but less than one whole unit a day: never "Rs 0 a day".
  const share = r.dailyBudgetMinor === 0 ? `Less than ${fmt.unit}` : fmt.whole(r.dailyBudgetMinor);
  const head = `${share} a day until ${formatDayMonth(r.endsOn)}`;
  if (r.state === 'limited_by_balance') {
    return `${head}: your spending accounts hold ${fmt.exact(r.availableMinor)} after bills, less than this pay leaves, over ${days}.`;
  }
  const after =
    r.upcomingBillsMinor > 0
      ? `savings, set-asides and ${fmt.exact(r.upcomingBillsMinor)} of bills`
      : 'savings and set-asides';
  return `${head}: ${fmt.exact(r.availableMinor)} left after ${after}, over ${days}.`;
}

/** One plain sentence for the Safe to spend card, per state (draft words for the owner, D-129). */
export function explainSafeToSpend(r: SafeToSpendResult, currency: Currency): string {
  if (r.state === 'no_payday') return explainNoPayday(r);
  const fmt: Formats = {
    exact: (minor) => formatMoney({ minor, currency }),
    // The shares are whole already (truncateToWholeMajor), so this only drops the ".00".
    whole: (minor) => formatMoneyWhole({ minor, currency }),
    unit: formatMoneyWhole({ minor: 10 ** exponent(currency), currency }),
  };
  if (r.state === 'used_up') return explainUsedUp(r, fmt);
  if (r.state === 'over_today') {
    const by = fmt.exact(r.overByMinor ?? 0);
    const over =
      r.dailyBudgetMinor === 0
        ? `You are ${by} over today’s share, which was less than ${fmt.unit}`
        : `You are ${by} over today’s ${fmt.whole(r.dailyBudgetMinor)}`;
    // On the last day (or once payday is late) there is no rest of the cycle to shrink.
    return r.daysLeft === 1
      ? `${over}, and this cycle has no days left to make it up.`
      : `${over}; the rest of the cycle shrinks to cover it.`;
  }
  if (r.state === 'payday_late') {
    // Something is left (else it would be used up), but it may be less than one whole unit.
    const left = r.dailyBudgetMinor === 0 ? `less than ${fmt.unit}` : fmt.whole(r.dailyBudgetMinor);
    return `Payday is late: ${left} is left of the last cycle, so that is today’s limit until money comes in.`;
  }
  return explainShare(r, fmt);
}
