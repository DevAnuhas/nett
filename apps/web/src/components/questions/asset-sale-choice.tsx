'use client';
import { useCallback, useId } from 'react';
import { Button } from '@/components/ui/button';
import { ASSET_SALE } from '@/lib/questions/answers';
import type { PickerAnswer } from '@/lib/questions/answers';

const LABEL = 'Sold something';

interface AssetSaleChoiceProps {
  onPick: (custom: PickerAnswer, saveAsRule: boolean, label: string) => void;
}

/** Money in that is not income: a one-off sale. Never a rule (the next credit is not a sale too). */
export function AssetSaleChoice({ onPick }: AssetSaleChoiceProps) {
  const hintId = useId();
  const handleClick = useCallback(() => {
    onPick(ASSET_SALE, false, LABEL);
  }, [onPick]);
  return (
    <Button
      variant="outline"
      onClick={handleClick}
      aria-label={LABEL}
      aria-describedby={hintId}
      className="h-auto min-h-12 justify-start px-4 py-2.5 text-left whitespace-normal"
    >
      <span className="flex flex-col">
        <span className="font-medium">{LABEL}</span>
        <span id={hintId} className="text-sm font-normal text-subtle">
          Not income: a phone, a car, shares. Never counts toward salary or savings.
        </span>
      </span>
    </Button>
  );
}
