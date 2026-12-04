/**
 * Settle up, as the iPhone app has it (parity, D-073): the places in the settled currency only, the
 * button that names the outcome, and the input with its day and note. Pure; never floats.
 */
import { formatMoney } from '@nett/core/money.ts';
import type { AccountKind, Money } from '@nett/core/types.ts';
import type { SettlePersonInput } from '@nett/server/contracts.ts';
import type { MoneyPlaceOption } from '@/lib/data/types';

export type SettleDirection = SettlePersonInput['direction'];

/** Places money moves through to or from a person: never an investment, which the server refuses. */
const SETTLE_KINDS: ReadonlySet<AccountKind> = new Set(['cash', 'bank', 'credit_card', 'wallet']);

/**
 * The places a settlement in `currency` can go through: only that currency (a line on a money place
 * is in its currency, so the server refuses any other), the cash wallet first, then by name.
 */
export function settlePlaces(accounts: readonly MoneyPlaceOption[], currency: string): MoneyPlaceOption[] {
  const usable = accounts.filter((a) => SETTLE_KINDS.has(a.kind) && a.currency === currency);
  const wallet = usable.filter((a) => a.systemRole === 'cash_wallet');
  return [...wallet, ...usable.filter((a) => a.systemRole !== 'cash_wallet')];
}

/** "Record Rs 2,000.00 from Ama" / "… to Ama"; "Record settlement" until an amount is typed. */
export function recordLabel(direction: SettleDirection, amount: Money | null, name: string): string {
  if (amount === null) return 'Record settlement';
  return `Record ${formatMoney(amount)} ${direction === 'they_paid_me' ? 'from' : 'to'} ${name}`;
}

/** The toast after recording: "Ama paid you Rs 2,000.00" / "You paid Ama Rs 2,000.00". */
export function settledMessage(direction: SettleDirection, amount: Money, name: string): string {
  return direction === 'they_paid_me'
    ? `${name} paid you ${formatMoney(amount)}`
    : `You paid ${name} ${formatMoney(amount)}`;
}

export interface SettleChoices {
  personId: string;
  direction: SettleDirection;
  minor: number | null;
  currency: string;
  accountId: string | null;
  /**
   * The day picked (YYYY-MM-DD, owner's zone), or null for today: then no date is sent and the
   * server's today decides, so a page loaded before midnight never records yesterday.
   */
  date: string | null;
  note: string;
}

/** What is sent; null until there is an amount and a place, and while the day is after `today`. */
export function settleInput(choices: SettleChoices, today: string): SettlePersonInput | null {
  const { minor, accountId } = choices;
  if (minor === null || minor <= 0 || accountId === null) return null;
  if (choices.date !== null && choices.date > today) return null;
  const note = choices.note.trim();
  return {
    personId: choices.personId,
    direction: choices.direction,
    amount: { minor, currency: choices.currency },
    accountId,
    ...(choices.date === null ? {} : { date: choices.date }),
    ...(note === '' ? {} : { note }),
  };
}
