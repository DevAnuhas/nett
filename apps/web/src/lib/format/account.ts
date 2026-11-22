/** Plain-language labels for places. */
import type { AccountKind } from '@nett/core/types.ts';
import type { AccountSummary, AccountVerification } from '@nett/server/contracts.ts';
import { formatShortDate } from './dates.ts';

const KIND_LABEL: Partial<Record<AccountKind, string>> = {
  bank: 'Bank account',
  credit_card: 'Card',
  cash: 'Cash',
  wallet: 'Wallet',
  investment: 'Investment',
};

/** 'Bank account ••0001', 'Card ••4821', 'Cash'. */
export function accountDetail(account: Pick<AccountSummary, 'kind' | 'numberMasked'>): string {
  const kind = KIND_LABEL[account.kind] ?? '';
  if (account.numberMasked === null || account.numberMasked === '') return kind;
  return `${kind} ${account.numberMasked}`.trim();
}

/** A balance still includes estimates when lines are pending, or when a statement place was never reconciled. */
export function balanceIsEstimated(account: Pick<AccountSummary, 'verification'>): boolean {
  const v = account.verification;
  return v !== null && (v.pendingCount > 0 || v.verifiedAsOf === null);
}

/**
 * Whether the figure on a place is a real balance. Statement places say so (the server's
 * balanceKnown: a statement, an opening line or a typed starting balance anchors them); cash and
 * wallets have no statements and are what you count.
 */
export function balanceIsKnown(account: Pick<AccountSummary, 'verification'>): boolean {
  return account.verification === null || account.verification.balanceKnown;
}

/**
 * For a place known only from SMS: 'since 3 Nov' beside the movement, or null when nothing has
 * moved yet. The figure is then movement from zero, never a balance.
 */
export function movementSince(v: AccountVerification, today: string): string | null {
  return v.estimatedSince === null ? null : `since ${formatShortDate(v.estimatedSince, today)}`;
}
