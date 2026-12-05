import type { Metadata } from 'next';
import Link from 'next/link';
import { Wordmark } from '@/components/nett/wordmark';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Not found' };

/** Any URL Nett does not have: the same calm frame as /offline, never Next's black default. */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-12">
      <Wordmark />
      <div className="flex flex-col gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Nothing here</h1>
        <p className="text-muted-foreground">
          This page does not exist, or the link is out of date. Your ledger is untouched.
        </p>
      </div>
      <Button asChild className="self-start">
        <Link href="/">Back to Home</Link>
      </Button>
    </main>
  );
}
