'use client';
import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { ToggleGroup } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

export { SegmentedItem } from './segmented-item';

interface SegmentedProps {
  /** Names the group for screen readers ("Period", "Who paid"). */
  label: string;
  value: string;
  /** Called with the picked segment. Pressing the active one keeps it, so never with ''. */
  onValueChange: (value: string) => void;
  /** Full width by default; pass e.g. `sm:w-fit` to hug the labels on wider screens. */
  className?: string;
  children: ReactNode;
}

/**
 * Nett's one segmented control: a sunken track with the chosen segment raised as a card.
 * Segments share the width equally when the labels fit and never shrink below their label
 * (min-w-fit), so long labels cannot overflow into their neighbours. When they cannot all fit on
 * one row (a long name in "I paid <name>"), a segment moves to a second row and a label longer than
 * the control wraps, instead of the control running off the screen. At least 44 px tall.
 *
 * Not ToggleGroup's spacing={0} variant: that is an attached button group (square inner
 * corners, forced px-2), which drew the raised segment with square edges.
 */
export function Segmented({ label, value, onValueChange, className, children }: SegmentedProps) {
  const handleChange = useCallback(
    (next: string) => {
      if (next !== '') onValueChange(next);
    },
    [onValueChange],
  );
  return (
    <ToggleGroup
      type="single"
      value={value}
      onValueChange={handleChange}
      aria-label={label}
      size="lg"
      spacing={0.5}
      className={cn('flex w-full flex-wrap rounded-lg bg-muted p-0.5', className)}
    >
      {children}
    </ToggleGroup>
  );
}
