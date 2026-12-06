import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SectionSkeleton } from '@/components/home/section-skeleton';
import { TimelineContent } from '@/components/timeline/timeline-content';
import { TimelineTitle } from '@/components/timeline/timeline-title';
import { loadTimelineTitle } from '@/lib/data/timeline';

/** The tab names the account too, so a scoped timeline is not one more "Timeline" tab. */
export async function generateMetadata({ searchParams }: PageProps<'/timeline'>): Promise<Metadata> {
  return { title: await loadTimelineTitle(searchParams) };
}

/** Holds the heading's one line while it loads, so the page does not jump when it lands. */
const TITLE_FALLBACK = <div aria-hidden="true" className="h-9" />;
const FALLBACK = <SectionSkeleton label="Loading transactions" rows={6} />;

/** Every movement, newest first: search, filter, and open any one to see its proof. */
export default function TimelinePage({ searchParams }: PageProps<'/timeline'>) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <Suspense fallback={TITLE_FALLBACK}>
        <TimelineTitle searchParams={searchParams} />
      </Suspense>
      <Suspense fallback={FALLBACK}>
        <TimelineContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
