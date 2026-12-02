'use client';
import { useCallback } from 'react';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

interface ScopeChoiceProps {
  value: 'read' | 'read_write';
  onChange: (value: 'read' | 'read_write') => void;
  idPrefix?: string;
}

/** Read only, or read and write. Read-only access runs in a read-only database transaction. */
export function ScopeChoice({ value, onChange, idPrefix = 'scope' }: ScopeChoiceProps) {
  const handleChange = useCallback(
    (next: string) => {
      if (next === 'read' || next === 'read_write') onChange(next);
    },
    [onChange],
  );
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">What it can do</legend>
      <RadioGroup value={value} onValueChange={handleChange} className="gap-1">
        <Label
          htmlFor={`${idPrefix}-read`}
          className="flex min-h-12 cursor-pointer items-start gap-3 rounded-md border p-3 has-[[data-state=checked]]:border-foreground"
        >
          <RadioGroupItem
            id={`${idPrefix}-read`}
            value="read"
            className="mt-0.5"
            aria-labelledby={`${idPrefix}-read-title`}
            aria-describedby={`${idPrefix}-read-desc`}
          />
          <span className="flex flex-col gap-0.5">
            <span id={`${idPrefix}-read-title`} className="font-medium">
              Read only
            </span>
            <span id={`${idPrefix}-read-desc`} className="text-sm font-normal text-subtle">
              See balances, transactions and questions. Change nothing.
            </span>
          </span>
        </Label>
        <Label
          htmlFor={`${idPrefix}-read-write`}
          className="flex min-h-12 cursor-pointer items-start gap-3 rounded-md border p-3 has-[[data-state=checked]]:border-foreground"
        >
          <RadioGroupItem
            id={`${idPrefix}-read-write`}
            value="read_write"
            className="mt-0.5"
            aria-labelledby={`${idPrefix}-read-write-title`}
            aria-describedby={`${idPrefix}-read-write-desc`}
          />
          <span className="flex flex-col gap-0.5">
            <span id={`${idPrefix}-read-write-title`} className="font-medium">
              Read and write
            </span>
            <span id={`${idPrefix}-read-write-desc`} className="text-sm font-normal text-subtle">
              Also answer questions, add rules and transactions, import statements.
            </span>
          </span>
        </Label>
      </RadioGroup>
    </fieldset>
  );
}
