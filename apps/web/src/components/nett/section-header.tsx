import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface SectionHeaderProps {
  id: string;
  title: string;
  /** Trailing link or count. */
  children?: ReactNode;
  className?: string;
  /**
   * Focus can be sent here (tabIndex -1, never in the tab order): where it goes when an action
   * removes the section's last item (lib/focus-after-removal.ts).
   */
  focusable?: boolean;
}

/** Sentence-case section heading with an optional trailing action. */
export function SectionHeader({ id, title, children, className, focusable = false }: SectionHeaderProps) {
  return (
    <div className={cn('mb-3 flex items-baseline justify-between gap-3', className)}>
      <h2 id={id} tabIndex={focusable ? -1 : undefined} className="text-lg font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </div>
  );
}
