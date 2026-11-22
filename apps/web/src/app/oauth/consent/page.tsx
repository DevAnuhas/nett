import type { Metadata } from 'next';
import { Suspense } from 'react';
import { Wordmark } from '@/components/nett/wordmark';
import { ConsentContent } from '@/components/oauth/consent-content';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Connect an app' };

const FALLBACK = (
  <div aria-hidden="true" className="flex flex-col gap-4">
    <Skeleton className="h-9 w-3/4" />
    <Skeleton className="h-4 w-full" />
    <Skeleton className="h-28 w-full rounded-md" />
  </div>
);

/**
 * OAuth consent for MCP clients (Supabase Auth's OAuth server sends people here with
 * ?authorization_id=). Signed-out visitors go through sign-in and come back (proxy `next`).
 */
export default function ConsentPage({ searchParams }: PageProps<'/oauth/consent'>) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[480px] flex-col justify-center gap-10 px-[var(--nett-gutter)] py-12">
      <Wordmark size="md" />
      <Suspense fallback={FALLBACK}>
        <ConsentContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
