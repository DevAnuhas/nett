/**
 * Which places Settings shows the spending-money switch on (D-129): bank accounts, cash and wallets,
 * the kinds the server lets count toward Safe to spend, as the iPhone app's account form does. A
 * card never counts; what it owes always comes off.
 */
import type { AccountSummary } from '@nett/server/contracts.ts';

const SWITCHABLE: ReadonlySet<string> = new Set<AccountSummary['kind']>(['bank', 'cash', 'wallet']);

export function hasSpendingSwitch(kind: string): boolean {
  return SWITCHABLE.has(kind);
}
