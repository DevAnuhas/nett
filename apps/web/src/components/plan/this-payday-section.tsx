'use client';
import { useCallback } from 'react';
import { setPlanAction } from '@/lib/actions/plan';
import { decisionInput } from '@/lib/plan/this-payday';
import type { SavingsProposal } from '@/lib/plan/this-payday';
import { ThisPaydayChoice } from './this-payday-choice';
import type { PaydayDecision } from './this-payday-choice';

/** This payday wired to the server: the decision goes through set_plan (savings_decision). */
export function ThisPaydaySection({
  proposal,
  nextHeadingId,
}: {
  proposal: SavingsProposal;
  nextHeadingId: string;
}) {
  const decide = useCallback(
    async (decision: PaydayDecision, opts?: { confirmNotDuplicate?: boolean }) =>
      setPlanAction(decisionInput(proposal, decision, opts)),
    [proposal],
  );
  return <ThisPaydayChoice proposal={proposal} decide={decide} nextHeadingId={nextHeadingId} />;
}
