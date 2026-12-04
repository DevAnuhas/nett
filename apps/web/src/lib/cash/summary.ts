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

/**
 * The Undo toast after a count that posted a gap (the iPhone app's words): what was counted, the
 * gap, and that Undo voids only the gap, keeping the count in history. Null when nothing was posted.
 */
export function cashCountUndoMessage(result: CashCountResult): string | null {
  const summary = cashCountSummary(result);
  if (summary.tone === 'match' || result.transactionId === null) return null;
  const gap = `${formatMoney(summary.gap)} ${summary.tone === 'short' ? 'untracked' : 'found'}`;
  return `Counted ${formatMoney(result.counted)} · ${gap} · Undo keeps the count in history`;
}

/** Cash counts are for the cash wallet (the engine's default place for them). */
export function isCashWallet(account: Pick<AccountSummary, 'kind' | 'systemRole'>): boolean {
  return account.kind === 'cash' && account.systemRole === 'cash_wallet';
}
