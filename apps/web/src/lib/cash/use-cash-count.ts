'use client';
import { useCallback, useRef, useState, useTransition } from 'react';
import type { CashCountResult } from '@nett/server/contracts.ts';
import { recordCashCountAction } from '@/lib/actions/entries';
import type { CountedCash } from '@/lib/actions/entries';
import { useUndoEntry } from '@/lib/entries/use-undo-entry';
import { problemToast } from '@/lib/feedback/toasts';
import { cashCountUndoMessage } from './summary';

/**
 * Records a cash count for the sheet, and offers its Undo (D-070) once the sheet closes, so the
 * toast gets its full time: Undo voids the gap the count posted and keeps the count itself.
 */
export function useCashCount(accountId: string) {
  const [result, setResult] = useState<CashCountResult | null>(null);
  const [pending, startTransition] = useTransition();
  const offerUndo = useUndoEntry();
  // The count whose Undo is still to be offered; null once offered or when there is nothing to undo.
  const toOffer = useRef<CountedCash | null>(null);

  const count = useCallback(
    (countedMinor: number) => {
      startTransition(async () => {
        const saved = await recordCashCountAction({ countedMinor, accountId });
        if (!saved.ok) {
          problemToast(saved.error);
          return;
        }
        toOffer.current = saved.data;
        setResult(saved.data.result);
      });
    },
    [accountId],
  );

  /** A new count starts from the form. */
  const restart = useCallback(() => {
    setResult(null);
  }, []);

  /** The sheet closed: offer Undo for the count it showed, if that count posted a gap. */
  const closed = useCallback(() => {
    const counted = toOffer.current;
    toOffer.current = null;
    if (counted === null || counted.undo === null) return;
    const message = cashCountUndoMessage(counted.result);
    if (message !== null) offerUndo(message, counted.undo);
  }, [offerUndo]);

  return { result, pending, count, restart, closed };
}
