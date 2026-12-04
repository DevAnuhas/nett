'use client';
import { useCallback, useTransition } from 'react';
import type { SettlePersonInput } from '@nett/server/contracts.ts';
import { settlePersonAction } from '@/lib/actions/people';
import { useUndoEntry } from '@/lib/entries/use-undo-entry';
import { problemToast } from '@/lib/feedback/toasts';
import { useHydrated } from '@/lib/use-hydrated';
import { settledMessage } from './settle-form';

/** Records a settlement, says plainly what was recorded, and offers Undo (D-070). */
export function useSettle(onDone: () => void) {
  const [pending, startTransition] = useTransition();
  const offerUndo = useUndoEntry();
  const settle = useCallback(
    (input: SettlePersonInput, name: string) => {
      startTransition(async () => {
        const result = await settlePersonAction(input);
        if (!result.ok) {
          problemToast(result.error);
          return;
        }
        offerUndo(settledMessage(input.direction, input.amount, name), result.data.undo);
        onDone();
      });
    },
    [offerUndo, onDone],
  );
  // ready: false until hydrated, so the Settle up trigger is disabled while a tap would be lost.
  return { settle, pending, ready: useHydrated() };
}
