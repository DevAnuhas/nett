'use client';
import { useRouter } from 'next/navigation';
import { startTransition, useCallback } from 'react';
import type { UndoEntryResult, UndoTicket } from '@nett/server/contracts.ts';
import { undoEntryAction } from '@/lib/actions/entries';
import type { ActionResult } from '@/lib/data/result';
import { showToast, undoToast } from '@/lib/feedback/toasts';
import type { ToastAction } from '@/lib/feedback/toasts';
import { uiError } from '@/lib/ui-error';
import { undoFeedback } from './undo';
import type { UndoFeedback } from './undo';

/** Offers Undo on an entry just made: `offer('Added Rs 850.00, lunch', ticket)`. */
export type OfferUndo = (message: string, ticket: UndoTicket, description?: string) => void;

async function undoOnce(ticket: UndoTicket): Promise<ActionResult<UndoEntryResult>> {
  try {
    return await undoEntryAction(ticket);
  } catch {
    // The request never came back (offline, a dropped connection): say so and offer it again.
    return { ok: false, error: uiError('unexpected') };
  }
}

/**
 * Undo for Add, Count cash and Settle up (D-070). Each write gets its own toast, so several stack
 * (three show at once). Pressing Undo voids the entry; a refusal says why and opens the entry, a
 * passing failure offers Try again.
 */
export function useUndoEntry(): OfferUndo {
  const router = useRouter();
  return useCallback(
    (message: string, ticket: UndoTicket, description?: string) => {
      function followUp(feedback: UndoFeedback): ToastAction | undefined {
        if (feedback.next === 'retry') return { label: 'Try again', onClick: run };
        if (feedback.next === 'view') {
          return {
            label: 'View',
            onClick: () => {
              router.push(`/timeline?t=${ticket.transactionId}`);
            },
          };
        }
        return undefined;
      }
      function run(): void {
        startTransition(async () => {
          const feedback = undoFeedback(await undoOnce(ticket));
          showToast(feedback.title, feedback.description, followUp(feedback));
        });
      }
      undoToast(message, run, description);
    },
    [router],
  );
}
