'use client';
import { useCallback, useState } from 'react';
import type { MouseEvent } from 'react';
import { Button } from '@/components/ui/button';
import type { ReturnFocus } from '@/lib/use-sheet-focus';
import { cn } from '@/lib/utils';
import { VoidConfirm } from './void-confirm';

const REASONS = [
  { reason: 'duplicate', label: 'It is a duplicate', hint: 'The same money is already in Nett' },
  { reason: 'never_happened', label: 'It never happened', hint: 'A cancelled or test charge' },
] as const;

/**
 * Void needs a reason, then the ConfirmSheet: it takes the money out of your balances and Nett
 * cannot undo it.
 */
export function VoidPicker({
  onVoid,
  returnFocus,
}: {
  onVoid: (reason: string, label: string) => void;
  /** Voided, the question's card leaves with this sheet: where focus goes then. */
  returnFocus?: ReturnFocus;
}) {
  const [picked, setPicked] = useState<(typeof REASONS)[number] | null>(null);
  const handlePick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const { reason } = event.currentTarget.dataset;
    setPicked(REASONS.find((r) => r.reason === reason) ?? null);
  }, []);
  const [confirming, setConfirming] = useState(false);
  const handleAsk = useCallback(() => {
    setConfirming(true);
  }, []);
  const handleCancel = useCallback(() => {
    setConfirming(false);
  }, []);
  const handleConfirm = useCallback(() => {
    setConfirming(false);
    if (picked !== null) onVoid(picked.reason, picked.label);
  }, [onVoid, picked]);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        Voided transactions stay in your history but no longer count. Statement rows cannot be voided.
      </p>
      <div className="flex flex-col gap-2">
        {REASONS.map((r) => (
          <Button
            key={r.reason}
            variant="outline"
            data-reason={r.reason}
            aria-pressed={picked?.reason === r.reason}
            onClick={handlePick}
            className={cn(
              'h-auto min-h-12 justify-start px-4 py-2.5 text-left whitespace-normal',
              picked?.reason === r.reason && 'border-foreground',
            )}
          >
            <span className="flex flex-col">
              <span className="font-medium">{r.label}</span>
              <span className="text-sm font-normal text-subtle">{r.hint}</span>
            </span>
          </Button>
        ))}
      </div>
      <Button variant="destructive" disabled={picked === null} onClick={handleAsk}>
        Void it
      </Button>
      <VoidConfirm
        reason={confirming && picked !== null ? picked.label : null}
        onConfirm={handleConfirm}
        onCancel={handleCancel}
        returnFocus={returnFocus}
      />
    </div>
  );
}
