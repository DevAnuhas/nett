import Link from 'next/link';
import { Button } from '@/components/ui/button';

/** An import id that does not exist (an old or mistyped link): say so, and the way back (P13). */
export function ImportNotFound() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-semibold tracking-tight">No import here</h1>
      <p className="max-w-prose text-muted-foreground">
        This import does not exist, or the link is out of date. Your ledger is untouched.
      </p>
      <Button asChild variant="outline" className="self-start">
        <Link href="/import">Back to Import</Link>
      </Button>
    </div>
  );
}
