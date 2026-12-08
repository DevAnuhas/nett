'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { Button } from '@/components/ui/button';
import { undoRuleAction } from '@/lib/actions/questions';
import { problemToast } from '@/lib/feedback/toasts';
import { undoRuleConsequence } from '@/lib/questions/answer-feedback';
import { useHydrated } from '@/lib/use-hydrated';
import { useUndoReport } from './undo-result';

interface UndoRuleButtonProps {
  ruleId: string;
  summary: string;
  hitCount: number;
}

/**
 * Undo needs the ConfirmSheet: every transaction the rule filed goes back to Questions. What it did
 * shows in the list's result row (the server's count, and "Go to Questions").
 */
export function UndoRuleButton({ ruleId, summary, hitCount }: UndoRuleButtonProps) {
  const hydrated = useHydrated();
  const report = useUndoReport();
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleConfirm = useCallback(async () => {
    const result = await undoRuleAction(ruleId);
    if (!result.ok) {
      // The rule stays, so focus goes back to its button.
      problemToast(result.error);
      return null;
    }
    // This button leaves the list with the rule: the result row takes focus once the sheet closes.
    return report(result.data.revertedTransactionIds.length);
  }, [report, ruleId]);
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
