import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { ImportUpload } from '@/components/import/import-upload';
import { RecentImports } from '@/components/import/recent-imports';

export const metadata: Metadata = { title: 'Import' };

const RECENT_FALLBACK = <SectionSkeleton label="Loading recent imports" rows={3} />;
const UPLOAD_FALLBACK = (
  <div className="h-56 rounded-xl border-2 border-dashed border-border-strong bg-card" />
);

export default function ImportPage({ searchParams }: PageProps<'/import'>) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-[var(--nett-section-gap)]">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Import a statement</h1>
        <p className="max-w-prose text-muted-foreground">
          Download the statement from your bank’s internet banking and{' '}
          {/* Phones cannot drag files in (P1). */}
          <span className="pointer-coarse:hidden">drop it here</span>
          <span className="hidden pointer-coarse:inline">pick it here</span>. Nett checks that every row adds
          up, confirms your SMS estimates, and verifies the balance to the cent. If anything is off, nothing
          changes and you see exactly why.
        </p>
      </header>
      <Suspense fallback={UPLOAD_FALLBACK}>
        <ImportUpload searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={RECENT_FALLBACK}>
        <RecentImports />
      </Suspense>
    </div>
  );
}
