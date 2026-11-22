import Link from 'next/link';
import { cn } from '@/lib/utils';

/** The quiet way to a real balance for a place known only from SMS. */
export function ImportForBalance({ className }: { className?: string }) {
  return (
    <Link
      href="/import"
      className={cn(
        'inline-flex min-h-11 items-center self-start text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline',
        className,
      )}
    >
      Import a statement to see the balance
    </Link>
  );
}
