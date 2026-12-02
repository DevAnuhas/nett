'use client';
import { Ellipsis } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { isActivePath, isMoreActive, MORE_ITEMS } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { NavIcon } from './nav-icon';

/** The More tab and its sheet. `pathname` is null while the URL is not known (prerendered shell). */
export function MoreSheet({ pathname }: { pathname: string | null }) {
  const [open, setOpen] = useState(false);
  const active = pathname !== null && isMoreActive(pathname);
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);
  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        aria-haspopup="dialog"
        className={cn(
          'relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-md text-xs transition-colors duration-[var(--nett-dur-fast)]',
          active ? 'font-semibold text-foreground' : 'font-medium text-subtle hover:text-foreground',
        )}
      >
        <Ellipsis aria-hidden="true" size={22} strokeWidth={1.75} />
        More
      </button>
      <ResponsiveSheet open={open} onOpenChange={setOpen} title="More">
        <nav aria-label="More">
          <ul className="flex flex-col">
            {MORE_ITEMS.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={handleClose}
                  aria-current={pathname !== null && isActivePath(pathname, item.href) ? 'page' : undefined}
                  className="flex min-h-13 items-center gap-4 rounded-md px-2 text-lg hover:bg-muted aria-[current=page]:font-semibold"
                >
                  <NavIcon name={item.icon} className="size-5 text-muted-foreground" />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </ResponsiveSheet>
    </>
  );
}
