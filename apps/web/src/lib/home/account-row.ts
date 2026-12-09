/**
 * What one of Home's account rows shows (the iPhone app's HomeAccounts.row, N6): the figure it
 * displays, whether that is a known balance (else "Balance unknown", a movement line and the row's
 * own "Import a statement"), what kind of place it is, and how fresh its figure is. Pure.
 */
import type { AccountSummary } from '@nett/server/contracts.ts';
import { accountDetail, balanceIsKnown } from '@/lib/format/account';
import { freshnessChips } from '@/lib/format/freshness';
import type { FreshnessChip } from '@/lib/format/freshness';
import { asShown } from './account-groups';
import type { InvestmentView } from './investments';

export interface AccountRowView {
  /** The account with the figure the row displays (an investment's value, D-038). */
  shown: AccountSummary;
  /** False: "Balance unknown" in the figure slot, the movement under the name, and the import action. */
  known: boolean;
  /** "Bank account ••0001", "Money market fund"; null when empty or it would repeat the name ("Cash"). */
  detail: string | null;
  chips: FreshnessChip[];
}

export function accountRowView(
  account: AccountSummary,
  investment: InvestmentView | undefined,
  today: string,
): AccountRowView {
  const detail = investment?.label ?? accountDetail(account);
  return {
    shown: asShown(account, investment?.value),
    known: balanceIsKnown(account),
    detail: detail === '' || detail === account.name ? null : detail,
    chips: freshnessChips(account, investment ?? null, today),
  };
}
