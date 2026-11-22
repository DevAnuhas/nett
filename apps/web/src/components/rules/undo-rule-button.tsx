'use client';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { undoRuleAction } from '@/lib/actions/questions';
import { undoFeedback } from '@/lib/questions/answer-feedback';
import { useHydrated } from '@/lib/use-hydrated';

interface UndoRuleButtonProps {
  ruleId: string;
  summary: string;
  hitCount: number;
}

/** Undo needs a confirmation: every transaction the rule filed goes back to Questions. */
export function UndoRuleButton({ ruleId, summary, hitCount }: UndoRuleButtonProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const handleConfirm = useCallback(() => {
    startTransition(async () => {
      const result = await undoRuleAction(ruleId);
      setOpen(false);
      if (result.ok) toast(undoFeedback(result.data.revertedTransactionIds.length));
      else toast(result.error.title, { description: result.error.message });
    });
  }, [ruleId]);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={!hydrated} aria-busy={!hydrated}>
          Undo rule
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Undo this rule?</AlertDialogTitle>
          <AlertDialogDescription>
            {summary}.{' '}
            {hitCount === 0
              ? 'It has not filed anything yet.'
              : `The ${hitCount === 1 ? 'transaction' : `${hitCount} transactions`} it filed go back to Questions.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={handleConfirm}
            disabled={pending}
            aria-busy={pending}
          >
            Undo rule
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
