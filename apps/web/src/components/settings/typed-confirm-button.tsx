'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { Button } from '@/components/ui/button';
import { useHydrated } from '@/lib/use-hydrated';

interface TypedConfirmButtonProps {
  /** The button that opens the sheet, and the outcome it leads to: "Start over", "Delete account". */
  label: string;
  /** The sheet's question. */
  title: string;
  /** What happens, and that it cannot be undone. */
  consequence: string;
  /** The destructive button inside, named by its outcome. */
  confirmLabel: string;
  /** What the person types before the button inside works. */
  typedPhrase: string;
  /** The demo cannot do it. */
  disabled: boolean;
  /**
   * Runs once the phrase was typed and confirmed, with what was typed: send it on, so the server
   * checks it too. The sheet stays busy until it settles.
   */
  onConfirm: (typed: string) => Promise<void>;
}

/**
 * Settings' gravest actions (Start over, Delete account): a destructive button that opens the
 * shared ConfirmSheet, whose own button works only once the phrase is typed (D-055, D-057).
 */
export function TypedConfirmButton({
  label,
  title,
  consequence,
  confirmLabel,
  typedPhrase,
  disabled,
  onConfirm,
}: TypedConfirmButtonProps) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  return (
    <>
      <Button
        variant="destructive"
        className="self-start"
        onClick={handleOpen}
        disabled={disabled || !hydrated}
        aria-busy={!hydrated}
      >
        {label}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={title}
        consequence={consequence}
        confirmLabel={confirmLabel}
        tone="destructive"
        typedPhrase={typedPhrase}
        onConfirm={onConfirm}
      />
    </>
  );
}
