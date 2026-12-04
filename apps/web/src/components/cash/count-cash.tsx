'use client';
import { Wallet } from 'lucide-react';
import { useCallback, useState } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { useCashCount } from '@/lib/cash/use-cash-count';
import { CashCountForm } from './cash-count-form';
import { CashCountOutcome } from './cash-count-outcome';
import { useHydrated } from '@/lib/use-hydrated';

/**
 * "Count cash" on the Cash account: count the wallet, see expected vs counted vs gap. When the
 * count posted a gap, closing the result offers Undo (D-070), which voids the gap and keeps the count.
 */
export function CountCash({ accountId }: { accountId: string }) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const { result, pending, count, restart, closed } = useCashCount(accountId);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (!next) closed();
    },
    [closed],
  );
  const handleOpen = useCallback(() => {
    restart();
    setOpen(true);
  }, [restart]);
  const handleDone = useCallback(() => {
    handleOpenChange(false);
  }, [handleOpenChange]);
  return (
    <>
      <Button
        variant="outline"
        onClick={handleOpen}
        disabled={!hydrated}
        aria-busy={!hydrated}
        className="self-start"
      >
        <Wallet aria-hidden="true" />
        Count cash
      </Button>
      <ResponsiveSheet
        open={open}
        onOpenChange={handleOpenChange}
        title="Count cash"
        description="Count the notes and coins you have. nett compares them with what it expects."
      >
        {result === null ? (
          <CashCountForm disabled={pending} onCount={count} />
        ) : (
          <div className="flex flex-col gap-4">
            <CashCountOutcome result={result} />
            <Button onClick={handleDone}>Done</Button>
          </div>
        )}
      </ResponsiveSheet>
    </>
  );
}
