'use client';
import { Wordmark } from '@/components/nett/wordmark';
import { RouteError } from '@/components/nett/route-error';

/** A page outside the app shell failed (sign-in, consent, offline): the same frame as the 404. */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-12">
      <Wordmark />
      <RouteError error={error} retry={retry} />
    </main>
  );
}
