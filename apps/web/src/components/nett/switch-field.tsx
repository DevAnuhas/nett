'use client';
import { useId } from 'react';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { describedBy } from '@/lib/aria';
import { cn } from '@/lib/utils';

interface SwitchFieldProps {
  /** What turning it on does ("Remember for KEELLS"): the switch's accessible name. */
  label: string;
  /** The consequence, read with the switch (aria-describedby). */
  hint?: string;
  /** A problem, announced as it appears. */
  error?: string | null;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * An on/off setting (UI run 6: no native checkbox): the label and its consequence on the left, a
 * phone-sized switch (50 × 30) on the right. Tapping the label toggles it too; Space toggles it
 * from the keyboard.
 */
export function SwitchField({
  label,
  hint,
  error = null,
  checked,
  onCheckedChange,
  disabled = false,
  className,
}: SwitchFieldProps) {
  const id = useId();
  const hintId = useId();
  const errorId = useId();
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={id} className="cursor-pointer text-base font-medium">
          {label}
        </Label>
        {hint === undefined ? null : (
          <p id={hintId} className="text-sm text-muted-foreground">
            {hint}
          </p>
        )}
        {error === null ? null : (
          <p id={errorId} role="alert" className="text-sm font-medium text-attention">
            {error}
          </p>
        )}
      </div>
      <Switch
        id={id}
        size="lg"
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-describedby={describedBy(hint !== undefined && hintId, error !== null && errorId)}
        className="mt-0.5"
      />
    </div>
  );
}
