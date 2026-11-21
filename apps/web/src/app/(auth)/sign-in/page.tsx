import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SignInContent } from '@/components/auth/sign-in-content';
import { StateGlyph } from '@/components/nett/state-glyph';
import { Wordmark } from '@/components/nett/wordmark';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Sign in' };

const FORM_FALLBACK = (
  <div aria-hidden="true" className="flex flex-col gap-4">
    <Skeleton className="h-4 w-12" />
    <Skeleton className="h-12 w-full rounded-md" />
    <Skeleton className="h-13 w-full rounded-md" />
  </div>
);

/** Sign in with an email link or a passkey, or look around the demo workspace. */
export default function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[420px] flex-col justify-center gap-10 px-[var(--nett-gutter)] py-12">
      <Wordmark size="md" />
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="flex items-start gap-2 text-muted-foreground">
          <StateGlyph kind="verified" size={18} className="mt-0.5" />
          Your bank SMS and statements, reconciled to the cent.
        </p>
      </header>
      <Suspense fallback={FORM_FALLBACK}>
        <SignInContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
