'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { Button } from '@/components/ui/button';
import type { ActionResult } from '@/lib/data/result';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import { useHydrated } from '@/lib/use-hydrated';

interface ConfirmButtonProps {
  /** The outcome, e.g. 'Revoke iPhone 15': the row button's accessible name and the confirm label. */
  label: string;
  /** The row button's short visible text ('Revoke'); its name is still the full label. */
  visibleLabel: string;
  title: string;
  description: string;
  done: string;
  onConfirm: () => Promise<ActionResult<unknown>>;
}

/**
 * A row action that cannot be undone (revoke, disconnect, remove): a destructive button that opens
 * the ConfirmSheet, whose confirm button says the outcome in full. Both carry the same accessible
 * name (the e2e `clickAndConfirm` contract).
 */
export function ConfirmButton({
  label,
  visibleLabel,
  title,
  description,
  done,
  onConfirm,
}: ConfirmButtonProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleConfirm = useCallback(async () => {
    const result = await onConfirm();
    if (result.ok) showToast(done);
    else problemToast(result.error);
  }, [done, onConfirm]);
  return (
    <>
      <Button
        variant="destructive"
        size="sm"
        aria-label={label}
        onClick={handleOpen}
        disabled={!hydrated}
        aria-busy={!hydrated}
      >
        {visibleLabel}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={title}
        consequence={description}
        confirmLabel={label}
        tone="destructive"
        onConfirm={handleConfirm}
      />
    </>
  );
}
