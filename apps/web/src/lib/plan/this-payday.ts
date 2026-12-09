/**
 * Plan's "This payday" (the iPhone app's, parity rule 4 Dec): when the current pay cycle proposes a
 * savings transfer, Plan offers to move it or skip this payday, each confirmed, through
 * planning.setPlan's savings_decision (which also closes the payday question). Words are the app's
 * (`PlanWording.SavingsProposal`). Pure.
 */
import { formatMoney } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';
import type { PlanView, SafeToSpend, SetPlanInput } from '@nett/server/contracts.ts';

export interface SavingsProposal {
  cycleId: string;
  amount: Money;
  fromName: string | null;
  toName: string | null;
}

/** The proposal to decide: the current cycle's, while it is proposed and more than nothing. */
export function savingsProposal(
  safe: SafeToSpend,
  plan: PlanView,
  names: ReadonlyMap<string, string>,
): SavingsProposal | null {
  const { cycle } = safe;
  const savings = cycle?.savings ?? null;
  if (cycle === null || cycle.id === null || savings === null) return null;
  if (savings.status !== 'proposed' || savings.proposed.minor <= 0) return null;
  const name = (id: string | null) => (id === null ? null : (names.get(id) ?? null));
  return {
    cycleId: cycle.id,
    amount: savings.proposed,
    fromName: name(plan.savings.fromAccountId),
    toName: name(plan.savings.toAccountId),
  };
}

/** 'Payday savings: move Rs 50,000.00 from ComBank debit to Sampath savings.' */
export function proposalSentence(p: SavingsProposal): string {
  const money = formatMoney(p.amount);
  if (p.fromName === null || p.toName === null) return `Payday savings: move ${money} to savings.`;
  return `Payday savings: move ${money} from ${p.fromName} to ${p.toName}.`;
}

/** 'Move Rs 50,000.00 to Sampath savings'. */
export function moveLabel(p: SavingsProposal): string {
  return `Move ${formatMoney(p.amount)} to ${p.toName ?? 'savings'}`;
}

/** What confirming does, said before it is done. */
export function moveConsequence(p: SavingsProposal): string {
  const from = p.fromName === null ? '' : ` from ${p.fromName}`;
  const to = p.toName === null ? '' : ` to ${p.toName}`;
  return `Nett records an estimated transfer of ${formatMoney(p.amount)}${from}${to}. Your statements confirm it later. If it doesn't happen, void it from its transaction in Timeline.`;
}

export const SKIP_LABEL = 'Skip this payday';
export const SKIP_TITLE = 'Skip savings this payday?';
export const SKIP_CONSEQUENCE =
  "Nothing moves to savings this cycle, and Nett won't ask again until the next payday.";

/** After it is done (the app's VoiceOver announcements). */
export const MOVED_MESSAGE = 'Savings transfer recorded';
export const SKIPPED_MESSAGE = 'Skipped this payday';

/** `confirmNotDuplicate` only after the person saw a bank_feed_duplicate refusal and chose Move anyway. */
export function decisionInput(
  p: SavingsProposal,
  decision: 'confirm' | 'skip',
  opts: { confirmNotDuplicate?: boolean } = {},
): SetPlanInput {
  return opts.confirmNotDuplicate === true
    ? { section: 'savings_decision', cycleId: p.cycleId, decision, confirmNotDuplicate: true }
    : { section: 'savings_decision', cycleId: p.cycleId, decision };
}
