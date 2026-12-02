/** Plain-language labels for places. */
import type { AccountKind } from '@nett/core/types.ts';
import type { AccountSummary } from '@nett/server/contracts.ts';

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
