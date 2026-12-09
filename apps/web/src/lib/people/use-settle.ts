'use client';
import { useCallback, useTransition } from 'react';
import type { SettlePersonInput } from '@nett/server/contracts.ts';
import { settlePersonAction } from '@/lib/actions/people';
import { useUndoEntry } from '@/lib/entries/use-undo-entry';
import { afterEntryWrite } from '@/lib/entries/refusals';
import { overrideToast, problemToast } from '@/lib/feedback/toasts';
import { useHydrated } from '@/lib/use-hydrated';
import { settledMessage } from './settle-form';

/**
 * Records a settlement, says plainly what was recorded, and offers Undo (D-070). A settle-up the
 * bank feed may already have is refused with the server's words and Settle anyway, which sends it
 * again only once the person chose it (D-134), as Add anyway does.
 */
export function useSettle(onDone: () => void) {
  const [pending, startTransition] = useTransition();
  const offerUndo = useUndoEntry();
  const settle = useCallback(
    function record(input: SettlePersonInput, name: string) {
      startTransition(async () => {
        const next = afterEntryWrite(await settlePersonAction(input), input);
        if (next.kind === 'anyway') {
          overrideToast(next.error, 'Settle anyway', () => {
            record(next.resend, name);
          });
          return;
        }
        if (next.kind === 'problem') {
          problemToast(next.error);
          return;
        }
        offerUndo(settledMessage(input.direction, input.amount, name), next.data.undo);
        onDone();
      });
    },
    [offerUndo, onDone],
  );
  // ready: false until hydrated, so the Settle up trigger is disabled while a tap would be lost.
  return { settle, pending, ready: useHydrated() };
}
