import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Wordmark } from '@/components/nett/wordmark';
import { ComponentSections } from '@/dev/design/component-sections';
import { FoundationSections } from '@/dev/design/foundation-sections';
import { isProduction } from '@/env';

export const metadata: Metadata = { title: 'Design system', robots: { index: false } };

/** Every nett component in every state, on synthetic data. Development only: 404 in production. */
export default function DesignPage({ searchParams }: PageProps<'/dev/design'>) {
  if (isProduction()) notFound();
  return (
    <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-10 px-[var(--nett-gutter)] py-10">
      <header className="flex flex-col gap-3">
        <Wordmark size="lg" />
        <h1 className="text-3xl font-semibold tracking-tight">Design system</h1>
        <p className="max-w-prose text-muted-foreground">
          Calm, exact, quiet. Ink is final and pencil is provisional; colour only where it means something.
          Switch the appearance under Inputs to check both themes.
        </p>
      </header>
      <FoundationSections />
      <Suspense fallback={null}>
        <ComponentSections searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
