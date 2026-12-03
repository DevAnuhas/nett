import type { ReactNode } from 'react';
import { ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { cn } from '@/lib/utils';

interface ListRowTextProps {
  title: string;
  /** Null or absent: no detail line at all, never an empty one. */
  detail?: string | null;
  /** Extra line under the title (chips, badges). */
  children?: ReactNode;
  className?: string;
}

/** The left, flexible part of a row: a title, a quiet detail and optional chips. */
export function ListRowText({ title, detail, children, className }: ListRowTextProps) {
  return (
    <ItemContent className={cn('min-w-0 gap-0.5', className)}>
      {/* block, not ItemTitle's flex: an ellipsis only renders on a block box (flex clips mid-letter). */}
      <ItemTitle className="block w-full truncate text-base font-medium">{title}</ItemTitle>
      {detail === undefined || detail === null ? null : (
        <ItemDescription className="line-clamp-1 text-sm text-subtle">{detail}</ItemDescription>
      )}
      {children === undefined ? null : <span className="mt-1 flex flex-wrap gap-1.5">{children}</span>}
    </ItemContent>
  );
}
