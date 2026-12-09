/**
 * Which way a statement's balances point is code's decision or the person's, never the model's
 * (D-131): flipping every amount and every balance together still chains, opens and closes to the
 * cent, so arithmetic cannot tell the orientation.
 *
 * - A bank account prints what it holds: a balance is never "what is owed".
 * - A DR or CR printed on a balance decides that balance. When every balance carries one, how an
 *   unmarked balance points is moot.
 * - A card's unmarked balances prove nothing alone: a card that prints what is owed shows it
 *   positive, one exported with signed balances shows money in the person's favour positive, and
 *   either can be all positive, all negative or both in a month. So the person is asked once per
 *   layout whether the latest unmarked balance is what they owe, and the answer decides.
 *
 * With the orientation fixed, a model that swaps money in and money out fails the running balance.
 * Pure.
 */
import { formatMoney } from '../money.ts';
import type { Currency, Minor } from '../types.ts';

export type StatementAccountKind = 'bank' | 'credit_card';

export interface PrintedBalance {
  /** As printed, sign included. */
  value: Minor;
  /** A DR or CR was printed with it. */
  marked: boolean;
}

/** The balances a file prints, and the one to ask about: the closing, else the latest by date. */
export interface PrintedBalances {
  all: readonly PrintedBalance[];
  latest: PrintedBalance | null;
}

export type Orientation =
  /**
   * Unmarked balances are what is owed (true), or held (false): proven by code, or answered by the
   * person. A model guess that disagrees with code is refused; the person's answer is simply used,
   * and the running balance then judges the columns.
   */
  | { kind: 'decided'; owed: boolean; by: 'code' | 'person' }
  /** Every balance is marked, or none is printed: nothing unmarked to point either way. */
  | { kind: 'moot' }
  /** A card's unmarked balances cannot say: ask whether this one (as printed) is what is owed. */
  | { kind: 'ask'; asked: Minor };

/** `cardOwed`: the person's answer to the question `ask` puts, when they gave one. */
export function decideOrientation(
  kind: StatementAccountKind,
  balances: PrintedBalances,
  cardOwed?: boolean,
): Orientation {
  if (kind === 'bank') return { kind: 'decided', owed: false, by: 'code' };
  const unmarked = balances.all.filter((b) => !b.marked && b.value !== 0);
  if (unmarked.length === 0) return { kind: 'moot' };
  const { latest } = balances;
  const asked = latest !== null && !latest.marked && latest.value !== 0 ? latest : unmarked.at(-1);
  if (asked === undefined) return { kind: 'moot' };
  if (cardOwed === undefined) return { kind: 'ask', asked: asked.value };
  // "Yes, it is what I owe": a positive printed balance means positive is owed; a negative one
  // means the file is signed as held. "No" is the reverse.
  return { kind: 'decided', owed: asked.value > 0 === cardOwed, by: 'person' };
}

/** The question for `ask`, about the balance as the file printed it, without its sign. */
export function cardDirectionQuestion(asked: Minor, currency: Currency): string {
  const amount = formatMoney({ minor: Math.abs(asked), currency }, { sign: 'never' });
  return `Is ${amount} what you owe on this card?`;
}
