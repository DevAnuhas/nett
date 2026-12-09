'use client';
import { useCallback, useTransition } from 'react';
import type { AddTransactionInput } from '@nett/server/contracts.ts';
import { addTransactionAction, attachReceiptAction } from '@/lib/actions/entries';
import { overrideToast, problemToast } from '@/lib/feedback/toasts';
import { addedMessage } from './entry-form';
import { anywayInput } from './refusals';
import { useUndoEntry } from './use-undo-entry';

export interface FastAddEntry {
  input: AddTransactionInput;
  /** What the person typed after the amount: the toast names it, or leaves it out. */
  typed: string;
  photo: File | null;
}

/**
 * Adds the spend or money in, then the receipt photo if there is one; tells the person what
 * happened and offers Undo (D-070), which voids the entry, photo and all.
 */
export function useFastAddSubmit(onDone: () => void) {
  const [pending, startTransition] = useTransition();
  const offerUndo = useUndoEntry();
  const submit = useCallback(
    function add(entry: FastAddEntry) {
      startTransition(async () => {
        const added = await addTransactionAction(entry.input);
        const anyway = added.ok ? null : anywayInput(added.error, entry.input);
        if (!added.ok && anyway !== null) {
          // The bank feed may already have it: the person decides, and only then is it sent again.
          overrideToast(added.error, 'Add anyway', () => {
            add({ ...entry, input: anyway });
          });
          return;
        }
        if (!added.ok) {
          problemToast(added.error);
          return;
        }
        let { undo } = added.data;
        if (entry.photo !== null) {
          const data = new FormData();
          data.set('photo', entry.photo);
          data.set('transactionId', added.data.detail.id);
          const attached = await attachReceiptAction(data);
          if (attached.ok) undo = { ...undo, version: attached.data.version };
          else problemToast(attached.error);
        }
        offerUndo(addedMessage(entry.input.amount, entry.typed), undo);
        onDone();
      });
    },
    [offerUndo, onDone],
  );
  return { submit, pending };
}
