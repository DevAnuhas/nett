import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface NameAmountRowProps {
  /**
   * Exactly two: the name side (a name, or a heading with its subtitle), then the figure side (an
   * Amount, or a column of lines: a figure per currency, then any short fact under it).
   */
  children: ReactNode;
  className?: string;
}

/**
 * A name beside an amount (the iPhone app's NameAmountRow; owner, 9 Dec 2026: amounts never wrap).
 * The figure stays whole on one line. The name keeps at least two fifths of the row and wraps under
 * itself; when the figure would leave it less, the figure moves under the name instead of squeezing
 * it or running out of the row. A name with no spaces breaks inside the word rather than push the
 * figure out. The sides are styled by position, so a heading can be the name.
 */
export function NameAmountRow({ children, className }: NameAmountRowProps) {
  return (
    <div
      data-slot="name-amount-row"
      className={cn(
        'flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5',
        // The name side. The iPhone measures the figure and moves it under the name when the name
        // would get less than 40% of the row; CSS cannot measure, so the name's flex basis is two
        // fifths: when the figure does not fit beside that, the row wraps and the figure goes under.
        '*:first:min-w-0 *:first:grow *:first:basis-2/5 *:first:break-words',
        // The figure side: never squeezed.
        '*:last:shrink-0',
        className,
      )}
    >
      {children}
    </div>
  );
}
