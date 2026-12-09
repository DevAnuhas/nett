import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface ChevronLinkProps {
  href: string;
  children: ReactNode;
  className?: string;
  /** What else names it, when several such links share their words ("Import a statement"). */
  'aria-describedby'?: string;
}

/**
 * A text link that goes somewhere (UI run 6: navigation never looks like plain muted text): the
 * accent colour, a chevron, a 44 px target, underline on hover and a pressed dim. For "See all",
 * "Edit in Plan", "Connect your iPhone" and the like.
 */
export function ChevronLink({
  href,
  children,
  className,
  'aria-describedby': describedBy,
}: ChevronLinkProps) {
  return (
    <Link
      href={href}
      aria-describedby={describedBy}
      className={cn(
        'inline-flex min-h-11 items-center gap-0.5 rounded-md text-sm font-medium text-positive underline-offset-4 transition-opacity duration-[var(--nett-dur-fast)] hover:underline active:opacity-70',
        className,
      )}
    >
      {children}
      <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
    </Link>
  );
}
