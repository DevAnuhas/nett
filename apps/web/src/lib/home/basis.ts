/**
 * Whether Safe to spend has anything to stand on. Without a payday cycle and without one account
 * whose balance is known, the number would be "Rs 0.00 safe to spend" for someone who has not
 * set anything up: the biggest number on screen saying "you can spend nothing". The hero shows a
 * calm explanation instead.
 */
import type { AccountSummary } from '@nett/server/contracts.ts';

export function hasSafeToSpendBasis(
  safe: { hasCycle: boolean },
  accounts: readonly Pick<AccountSummary, 'verification'>[],
): boolean {
  return safe.hasCycle || accounts.some((a) => a.verification?.balanceKnown === true);
}
