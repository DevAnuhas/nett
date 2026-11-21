import type { PickerData } from '@/lib/data/types';
import type { TimelineQuery } from '@/lib/timeline/query';
import { TimelineFilters } from './timeline-filters';
import { TimelineSearch } from './timeline-search';

export function TimelineControls({ query, picker }: { query: TimelineQuery; picker: PickerData | null }) {
  return (
    <div className="flex flex-col gap-3">
      <TimelineSearch query={query} />
      <TimelineFilters query={query} picker={picker} />
    </div>
  );
}
