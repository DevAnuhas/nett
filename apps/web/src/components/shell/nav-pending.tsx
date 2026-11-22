'use client';
import { useLinkStatus } from 'next/link';
import { cn } from '@/lib/utils';

/**
 * A quiet mint bar on the tapped tab while its page is on the way (P6), and while offline, until
 * the connection is back (P7). A tap always shows it registered. Decorative: aria-hidden.
 */
export function NavPending({ variant }: { variant: 'tab' | 'side' }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute rounded-full bg-primary transition-opacity duration-[var(--nett-dur-fast)]',
        variant === 'tab' ? 'inset-x-5 top-0 h-0.5' : 'inset-y-2.5 left-0 w-0.5',
        pending ? 'animate-pulse-soft opacity-100' : 'opacity-0',
      )}
    />
  );
}
