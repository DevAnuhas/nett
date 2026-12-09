/**
 * Safe to spend (ARCHITECTURE.md §5.8, D-129). Split out of contracts.ts only to keep that file
 * under the line limit; contracts.ts exports every name.
 */
import type { SafeToSpendState } from '@nett/core/planning/index.ts';
import type { Money } from '@nett/core/types.ts';

export interface SafeToSpend {
  /** The hero number. Never negative; see overBy. Zero, and not to be shown, when state is 'no_payday'. */
  today: Money;
  overBy: Money | null;
  cycle: {
    id: string | null;
    startsOn: string;
    endsOn: string;
    daysLeft: number; // including today
    income: Money | null;
    savings: { proposed: Money; status: 'none' | 'proposed' | 'confirmed' | 'skipped' } | null;
    reserved: Money;
    spentPersonal: Money; // excludes project-tagged spending, transfers, asset moves
    spentToday: Money;
    /** What is left of this cycle now: min(pay left, spending money left) − spent today. */
    remaining: Money;
  } | null;
  /** True when no payday has been seen (state 'no_payday'). Kept for installed apps: read `state`. */
  provisional: boolean;
  /** Spending-money accounts (bank, cash, wallet; known balances only) minus what is owed on cards, now. */
  spendableBalance: Money;
  explanation: string; // one plain sentence
  /**
   * Which case it is in (D-129, core's SafeToSpendState; additive). 'no_payday': no payday seen yet,
   * so there is no number: show `explanation` only, never `today`.
   */
  state: SafeToSpendState;
  /** Confirmed recurring charges still to pay before the next payday; zero without a payday. */
  upcomingBills: Money;
}
