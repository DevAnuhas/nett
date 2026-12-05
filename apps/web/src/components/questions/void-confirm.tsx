'use client';
import { useCallback } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import type { ReturnFocus } from '@/lib/use-sheet-focus';

interface VoidConfirmProps {
  /** Why it is being voided, as the option or reason says it ("It was cancelled"); null: closed. */
  reason: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  /** Voided, the question's card leaves: where focus goes then (the next card, else the heading). */
  returnFocus?: ReturnFocus;
}

/**
 * Voiding takes money out of every balance and Nett cannot undo it, so it is never one tap: the
 * ConfirmSheet says so and the button is destructive (UI run 6). Used by the question card's void
 * options and by "Something else" → Void.
 */
export function VoidConfirm({ reason, onConfirm, onCancel, returnFocus }: VoidConfirmProps) {
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) onCancel();
    },
    [onCancel],
  );
  const handleConfirm = useCallback(async () => {
    onConfirm();
    await Promise.resolve();
  }, [onConfirm]);
  return (
    <ConfirmSheet
      open={reason !== null}
      onOpenChange={handleOpenChange}
      title="Void this transaction?"
      consequence={`${reason ?? ''}. It stays in your history but stops counting in your balances and spending. Nett cannot undo this.`}
      confirmLabel="Void this transaction"
      cancelLabel="Keep it"
      tone="destructive"
      onConfirm={handleConfirm}
      returnFocus={returnFocus}
    />
  );
}
