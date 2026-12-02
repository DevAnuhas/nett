import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { ImportResultView } from '@/components/import/import-result-view';

export const metadata: Metadata = { title: 'Import result' };

const FALLBACK = <SectionSkeleton label="Loading the import" rows={3} />;

export default function ImportResultPage({ params, searchParams }: PageProps<'/import/[id]'>) {
  return (
    <div className="mx-auto w-full max-w-2xl">
      <Suspense fallback={FALLBACK}>
        <ImportResultView params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
