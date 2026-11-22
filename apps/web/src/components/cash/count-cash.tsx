'use client';
import { Wallet } from 'lucide-react';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { CashCountResult } from '@nett/server/contracts.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Button } from '@/components/ui/button';
import { recordCashCountAction } from '@/lib/actions/entries';
import { CashCountForm } from './cash-count-form';
import { CashCountOutcome } from './cash-count-outcome';
import { useHydrated } from '@/lib/use-hydrated';

/** "Count cash" on the Cash account: count the wallet, see expected vs counted vs gap. */
export function CountCash({ accountId }: { accountId: string }) {
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<CashCountResult | null>(null);
  const [pending, startTransition] = useTransition();
  const handleOpen = useCallback(() => {
    setResult(null);
    setOpen(true);
  }, []);
  const handleDone = useCallback(() => {
    setOpen(false);
  }, []);
  const handleCount = useCallback(
    (countedMinor: number) => {
      startTransition(async () => {
        const saved = await recordCashCountAction({ countedMinor, accountId });
        if (saved.ok) setResult(saved.data);
        else toast(saved.error.title, { description: saved.error.message });
      });
    },
    [accountId],
  );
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
        onOpenChange={setOpen}
        title="Count cash"
        description="Count the notes and coins you have. nett compares them with what it expects."
      >
        {result === null ? (
          <CashCountForm disabled={pending} onCount={handleCount} />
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
