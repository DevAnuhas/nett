'use client';
import type { ReactNode } from 'react';
import { ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

/** One segment of a <Segmented> control. */
export function SegmentedItem({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: ReactNode;
}) {
  // Off segments are muted so the chosen one stands out by more than its fill. In dark the card
  // is darker than the sunken track, so the chosen segment is lifted to the strong line colour.
  // A label longer than the control wraps inside its segment (44 px stays the least height), and a
  // single word longer than the control breaks anywhere rather than run out of it at 320 px.
  return (
    <ToggleGroupItem
      value={value}
      className={cn(
        'h-auto min-h-11 min-w-fit flex-1 rounded-md px-3 py-1.5 text-center [overflow-wrap:anywhere] whitespace-normal text-muted-foreground data-[state=on]:text-foreground dark:data-[state=on]:bg-border-strong',
        className,
      )}
    >
      {children}
    </ToggleGroupItem>
  );
}
