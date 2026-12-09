/**
 * Which way a statement's balances point is code's decision, never the model's (D-131): flipping
 * every amount and every balance together still chains, opens and closes to the cent, so arithmetic
 * cannot tell the orientation. The account the person chose anchors it:
 *
 * - a bank account prints what it holds: a balance is never "what is owed";
 * - a card prints what is owed as a positive balance, or prints signed balances; its own unmarked
 *   balances say which (all positive: owed; all negative: signed). Mixed, or none to go by, and
 *   nothing is imported;
 * - a DR or CR printed on a balance decides that balance whatever the template says.
 *
 * With the orientation fixed, a model that swaps money in and money out fails the running balance.
 * Pure.
 */
import type { Minor } from '../types.ts';

export type StatementAccountKind = 'bank' | 'credit_card';

export interface PrintedBalance {
  /** As printed, sign included. */
  value: Minor;
  /** A DR or CR was printed with it. */
  marked: boolean;
}

/** True: unmarked balances are what is owed. Null: the file cannot say. */
export function decideBalanceIsOwed(
  kind: StatementAccountKind,
  balances: readonly PrintedBalance[],
): boolean | null {
  if (kind === 'bank') return false;
  const unmarked = balances.filter((b) => !b.marked && b.value !== 0);
  if (unmarked.length === 0) return balances.some((b) => b.marked) ? false : null;
  if (unmarked.every((b) => b.value > 0)) return true;
  if (unmarked.every((b) => b.value < 0)) return false;
  return null;
}
