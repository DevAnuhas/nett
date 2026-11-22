import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { TimelineContent } from '@/components/timeline/timeline-content';

export const metadata: Metadata = { title: 'Timeline' };

const FALLBACK = <SectionSkeleton label="Loading transactions" rows={6} />;

/** Every movement, newest first: search, filter, and open any one to see its proof. */
export default function TimelinePage({ searchParams }: PageProps<'/timeline'>) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <h1 className="text-3xl font-semibold tracking-tight">Timeline</h1>
      <Suspense fallback={FALLBACK}>
        <TimelineContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
