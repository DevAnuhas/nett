'use client';
import { useCallback } from 'react';
import { CashCountForm } from '@/components/cash/cash-count-form';

interface QuestionCashCountProps {
  optionId: string;
  disabled: boolean;
  onCashCount: (optionId: string, countedMinor: number) => void;
}

/** The cash_count question's answer: the shared count form, bound to the question's option. */
export function QuestionCashCount({ optionId, disabled, onCashCount }: QuestionCashCountProps) {
  const handleCount = useCallback(
    (countedMinor: number) => {
      onCashCount(optionId, countedMinor);
    },
    [optionId, onCashCount],
  );
  return <CashCountForm disabled={disabled} onCount={handleCount} />;
}
