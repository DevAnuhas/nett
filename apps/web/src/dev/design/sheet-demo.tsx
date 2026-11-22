'use client';
import { useCallback, useState } from 'react';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';

const AMOUNT = { minor: -678_025, currency: 'LKR' };

export function SheetDemo({ initiallyOpen }: { initiallyOpen: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  return (
    <>
      <Button variant="outline" onClick={handleOpen}>
        Open sheet
      </Button>
      <ResponsiveSheet
        open={open}
        onOpenChange={setOpen}
        title="SAMPLE SUPERMARKET"
        description="Groceries, 30 Nov"
      >
        <div className="flex flex-col gap-4">
          <Amount size="3xl" value={AMOUNT} />
          <div className="flex gap-2">
            <Chip kind="verified">Verified by the November statement</Chip>
          </div>
          <p className="text-muted-foreground">
            A sheet holds detail without leaving the list behind it. Drag down or press Esc to close.
          </p>
        </div>
      </ResponsiveSheet>
    </>
  );
}
