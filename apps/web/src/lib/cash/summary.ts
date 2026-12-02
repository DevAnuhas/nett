/** Words for a cash count result: expected vs counted, and what the gap means. Pure. */
import { formatMoney, negate } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { AccountSummary, CashCountResult } from '@nett/server/contracts.ts';

export interface CashCountSummary {
  tone: 'match' | 'short' | 'over';
  title: string;
  detail: string;
  /** The size of the gap, never negative: the title says which way it goes. */
  gap: Money;
}

export function cashCountSummary(result: CashCountResult): CashCountSummary {
  const { gap } = result;
  if (gap.minor === 0) {
    return { tone: 'match', title: 'Matches to the cent', detail: 'Your wallet and nett agree.', gap };
  }
  if (gap.minor > 0) {
    return {
      tone: 'short',
      title: `${formatMoney(gap)} went untracked`,
      detail: 'Filed as Cash, untracked, so the balance matches your wallet. Count again any time.',
      gap,
    };
  }
  const extra = negate(gap);
  return {
    tone: 'over',
    title: `${formatMoney(extra)} more than expected`,
    detail: 'Recorded so the balance matches your wallet. A payment into cash may be missing.',
    gap: extra,
  };
}

/** Cash counts are for the cash wallet (the engine's default place for them). */
export function isCashWallet(account: Pick<AccountSummary, 'kind' | 'systemRole'>): boolean {
  return account.kind === 'cash' && account.systemRole === 'cash_wallet';
}
