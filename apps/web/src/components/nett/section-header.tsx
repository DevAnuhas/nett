import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface SectionHeaderProps {
  id: string;
  title: string;
  /** Trailing link or count. */
  children?: ReactNode;
  className?: string;
}

/** Sentence-case section heading with an optional trailing action. */
export function SectionHeader({ id, title, children, className }: SectionHeaderProps) {
  return (
    <div className={cn('mb-3 flex min-h-8 items-end justify-between gap-3', className)}>
      <h2 id={id} className="text-lg font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </div>
  );
}
