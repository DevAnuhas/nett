'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import type { ActionResult } from '@/lib/data/result';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import {
  MOVED_MESSAGE,
  SKIPPED_MESSAGE,
  SKIP_CONSEQUENCE,
  SKIP_LABEL,
  SKIP_TITLE,
  moveConsequence,
  moveLabel,
  proposalSentence,
} from '@/lib/plan/this-payday';
import type { SavingsProposal } from '@/lib/plan/this-payday';
import { useHydrated } from '@/lib/use-hydrated';

export type PaydayDecision = 'confirm' | 'skip';

interface ThisPaydayChoiceProps {
  proposal: SavingsProposal;
  /** Records the decision (set_plan's savings_decision). */
  decide: (decision: PaydayDecision) => Promise<ActionResult<unknown>>;
  /**
   * The heading of the section after this one. Decided, this section leaves the page, so focus goes
   * there (the next item, D-115); cancelled or failed, it stays on the button that asked.
   */
  nextHeadingId: string;
}

/**
 * This payday's proposed savings, decided here as well as in Questions (the iPhone app's "This
 * payday"): move it, or skip this payday. Neither can be undone, so each is confirmed first.
 */
export function ThisPaydayChoice({ proposal, decide, nextHeadingId }: ThisPaydayChoiceProps) {
  const hydrated = useHydrated();
  const [asking, setAsking] = useState<PaydayDecision | null>(null);
  const label = moveLabel(proposal);
  const handleMove = useCallback(() => {
    setAsking('confirm');
  }, []);
  const handleSkip = useCallback(() => {
    setAsking('skip');
  }, []);
  const handleOpenChange = useCallback((open: boolean) => {
    if (!open) setAsking(null);
  }, []);
  const handleConfirm = useCallback(async () => {
    if (asking === null) return null;
    const result = await decide(asking);
    if (!result.ok) {
      problemToast(result.error);
      return null;
    }
    showToast(asking === 'confirm' ? MOVED_MESSAGE : SKIPPED_MESSAGE);
    return document.querySelector<HTMLElement>(`[id="${nextHeadingId}"]`);
  }, [asking, decide, nextHeadingId]);
  return (
    <section id="this-payday" aria-labelledby="this-payday-title" className="scroll-mt-6">
      <SectionHeader id="this-payday-title" title="This payday" />
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
        <p>{proposalSentence(proposal)}</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button onClick={handleMove} disabled={!hydrated} aria-busy={!hydrated}>
            {label}
          </Button>
          <Button variant="outline" onClick={handleSkip} disabled={!hydrated} aria-busy={!hydrated}>
            {SKIP_LABEL}
          </Button>
        </div>
      </div>
      <ConfirmSheet
        open={asking !== null}
        onOpenChange={handleOpenChange}
        title={asking === 'skip' ? SKIP_TITLE : `${label}?`}
        consequence={asking === 'skip' ? SKIP_CONSEQUENCE : moveConsequence(proposal)}
        confirmLabel={asking === 'skip' ? SKIP_LABEL : label}
        cancelLabel="Not now"
        tone="destructive"
        onConfirm={handleConfirm}
      />
    </section>
  );
}
