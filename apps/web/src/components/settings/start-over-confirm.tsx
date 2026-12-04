'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { Button } from '@/components/ui/button';
import { START_OVER_PHRASE } from '@nett/core/typed-phrase.ts';
import { useHydrated } from '@/lib/use-hydrated';

interface StartOverConfirmProps {
  /** The demo cannot start over. */
  disabled: boolean;
  /** Starts over, once "start over" was typed. The sheet stays busy until it settles. */
  onStartOver: () => Promise<void>;
}

/**
 * Start over's button and its ConfirmSheet: destructive, and the button inside works only once
 * "start over" (the owner's words) is typed. Other copy proposed: owner to confirm.
 */
export function StartOverConfirm({ disabled, onStartOver }: StartOverConfirmProps) {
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
        Start over
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title="Start over?"
        consequence="Everything listed under Deletes goes, for good. Then you set nett up again."
        confirmLabel="Delete everything and start over"
        tone="destructive"
        typedPhrase={START_OVER_PHRASE}
        onConfirm={onStartOver}
      />
    </>
  );
}
