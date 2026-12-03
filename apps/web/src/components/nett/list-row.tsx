import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Item } from '@/components/ui/item';
import { cn } from '@/lib/utils';

interface ListRowProps {
  children: ReactNode;
  /** Makes the whole row a link. */
  href?: string;
  prefetch?: boolean;
  /** false keeps the scroll position (opening a sheet over the list). */
  scroll?: boolean;
  /** 'compact' for dense lists like the timeline. */
  density?: 'regular' | 'compact';
  className?: string;
  'aria-current'?: 'page' | 'true';
}

/**
 * A row in a List: the shadcn Item, rendered as a link when it navigates. A link row shows a
 * trailing chevron and a pressed fill, so it reads as tappable (UI run 6).
 */
export function ListRow({
  children,
  href,
  prefetch,
  scroll,
  density = 'regular',
  className,
  'aria-current': ariaCurrent,
}: ListRowProps) {
  const classes = cn(
    'flex-nowrap gap-3 rounded-none border-0 px-4 text-base',
    density === 'compact' ? 'min-h-14 py-2.5' : 'min-h-16 py-3',
    href !== undefined &&
      'hover:bg-muted active:bg-muted focus-visible:ring-inset focus-visible:ring-offset-0',
    className,
  );
  return (
    <li className="relative">
      {href === undefined ? (
        <Item className={classes}>{children}</Item>
      ) : (
        <Item asChild className={classes}>
          <Link href={href} prefetch={prefetch} scroll={scroll} aria-current={ariaCurrent}>
            {children}
            <ChevronRight aria-hidden="true" className="-mr-1 size-4 shrink-0 text-subtle" />
          </Link>
        </Item>
      )}
    </li>
  );
}
