'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { Button } from '@/components/ui/button';
import { undoRuleAction } from '@/lib/actions/questions';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import { undoFeedback, undoRuleConsequence } from '@/lib/questions/answer-feedback';
import { useHydrated } from '@/lib/use-hydrated';

interface UndoRuleButtonProps {
  ruleId: string;
  summary: string;
  hitCount: number;
}

/** Undo needs the ConfirmSheet: every transaction the rule filed goes back to Questions. */
export function UndoRuleButton({ ruleId, summary, hitCount }: UndoRuleButtonProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleConfirm = useCallback(async () => {
    const result = await undoRuleAction(ruleId);
    if (result.ok) showToast(undoFeedback(result.data.revertedTransactionIds.length));
    else problemToast(result.error);
  }, [ruleId]);
  return (
    <>
      <Button variant="destructive" size="sm" onClick={handleOpen} disabled={!hydrated} aria-busy={!hydrated}>
        Undo rule
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title="Undo this rule?"
        consequence={undoRuleConsequence(summary, hitCount)}
        confirmLabel="Undo rule"
        cancelLabel="Keep it"
        tone="destructive"
        onConfirm={handleConfirm}
      />
    </>
  );
}
