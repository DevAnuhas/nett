'use client';
import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { useHydrated } from '@/lib/use-hydrated';
import { cn } from '@/lib/utils';
import { ChoicePopupTrigger } from './choice-popup-trigger';

interface ChoiceTriggerProps {
  /** The visible label's id: the combobox's accessible name. */
  labelId: string;
  open: boolean;
  describedBy?: string;
  disabled?: boolean;
  /** 'field': full width, tall. 'chip': a compact filter. */
  variant?: 'field' | 'chip';
  /** What is chosen (or the placeholder). */
  children: ReactNode;
}

/**
 * The button every Select, Combobox and picker opens with: a select-only combobox (ARIA 1.2) named
 * by its label, showing the choice, with a chevron. Disabled until hydrated, so a tap is never lost.
 */
export function ChoiceTrigger({
  labelId,
  open,
  describedBy,
  disabled = false,
  variant = 'field',
  children,
}: ChoiceTriggerProps) {
  const hydrated = useHydrated();
  return (
    <ChoicePopupTrigger>
      <button
        type="button"
        // aria-controls is set by the Radix trigger this renders into (popover or sheet).
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props -- see above
        role="combobox"
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        aria-expanded={open}
        disabled={disabled || !hydrated}
        aria-busy={!hydrated}
        className={cn(
          'flex items-center gap-2 rounded-md border border-input bg-card text-left text-base text-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none active:bg-muted disabled:bg-muted disabled:text-subtle pointer-coarse:text-field',
          variant === 'chip' ? 'h-11 px-3.5 text-sm' : 'min-h-12 w-full px-3.5 py-2',
        )}
      >
        {children}
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </ChoicePopupTrigger>
  );
}
