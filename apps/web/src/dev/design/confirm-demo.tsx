'use client';
import { useCallback, useState } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { Button } from '@/components/ui/button';

interface ConfirmDemoProps {
  /** What the trigger says and the sheet confirms. */
  label: string;
  title: string;
  consequence: string;
  tone: 'default' | 'destructive';
  typedPhrase?: string;
}

async function nothing(): Promise<void> {
  // A specimen: confirming changes nothing.
}

/** One ConfirmSheet specimen with its trigger, for the design page and its screenshots. */
export function ConfirmDemo({ label, title, consequence, tone, typedPhrase }: ConfirmDemoProps) {
  const [open, setOpen] = useState(false);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  return (
    <>
      <Button variant={tone === 'destructive' ? 'destructive' : 'outline'} onClick={handleOpen}>
        {label}
      </Button>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={title}
        consequence={consequence}
        confirmLabel={label}
        tone={tone}
        typedPhrase={typedPhrase}
        onConfirm={nothing}
      />
    </>
  );
}
