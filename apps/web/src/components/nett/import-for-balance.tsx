import { cn } from '@/lib/utils';
import { ChevronLink } from './chevron-link';

/** The way to a real balance for a place known only from SMS. */
export function ImportForBalance({ className }: { className?: string }) {
  return (
    <ChevronLink href="/import" className={cn('self-start', className)}>
      Import a statement to see the balance
    </ChevronLink>
  );
}
