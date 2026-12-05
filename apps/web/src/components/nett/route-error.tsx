'use client';
import { RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { StateGlyph } from './state-glyph';

interface RouteErrorProps {
  /** Whatever was thrown. Server errors arrive with a digest that matches the server logs. */
  error: unknown;
  retry: () => void;
}

function digestOf(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const digest: unknown = Reflect.get(error, 'digest');
  return typeof digest === 'string' && digest !== '' ? digest : null;
}

/**
 * A screen that failed to render: calm, says the ledger is untouched, offers Try again and Home.
 * Never shows the thrown message (production hides it anyway; it can carry internals).
 */
export function RouteError({ error, retry }: RouteErrorProps) {
  const digest = digestOf(error);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <StateGlyph kind="mismatch" size={28} />
        <h1 className="text-3xl font-semibold tracking-tight">This screen didn’t load</h1>
        <p className="max-w-prose text-muted-foreground">
          Something went wrong on Nett’s side. Your ledger is untouched: nothing was saved or changed.
        </p>
        {digest === null ? null : <p className="nett-amount text-sm text-subtle">Reference {digest}</p>}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button onClick={retry}>
          <RefreshCw aria-hidden="true" />
          Try again
        </Button>
        <Button asChild variant="outline">
          <Link href="/">Back to Home</Link>
        </Button>
      </div>
    </div>
  );
}
