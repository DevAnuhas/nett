import { loadTimelineTitle } from '@/lib/data/timeline';
import type { RawParams } from '@/lib/timeline/query';

/** The page heading's id: a scoped timeline's account card is named by it. */
export const TIMELINE_TITLE_ID = 'timeline-title';

/**
 * "Timeline", or the account's name when the timeline is scoped to one (design review 2). On its own
 * line and free to wrap, so a long name is never cut short beside the balance.
 */
export async function TimelineTitle({ searchParams }: { searchParams: Promise<RawParams> }) {
  const title = await loadTimelineTitle(searchParams);
  return (
    <h1 id={TIMELINE_TITLE_ID} className="text-3xl font-semibold tracking-tight break-words">
      {title}
    </h1>
  );
}
