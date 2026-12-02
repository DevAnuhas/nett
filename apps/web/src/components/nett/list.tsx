import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ListProps {
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

/** Grouped list: one card, rows (shadcn Items) divided by inset hairlines. */
export function List({ children, className, 'aria-label': label, 'aria-labelledby': labelledBy }: ListProps) {
  return (
    <ul
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cn(
        'overflow-hidden rounded-lg border bg-card',
        '[&>li+li]:before:absolute [&>li+li]:before:top-0 [&>li+li]:before:right-0 [&>li+li]:before:left-4',
        '[&>li+li]:before:z-10 [&>li+li]:before:h-px [&>li+li]:before:bg-border [&>li+li]:before:content-[""]',
        className,
      )}
    >
      {children}
    </ul>
  );
}
