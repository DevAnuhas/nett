import type { PickerData } from '@/lib/data/types';
import type { TimelineQuery } from '@/lib/timeline/query';
import { TimelineFilters } from './timeline-filters';
import { TimelineSearch } from './timeline-search';

interface TimelineControlsProps {
  query: TimelineQuery;
  picker: PickerData | null;
  today: string;
}

export function TimelineControls({ query, picker, today }: TimelineControlsProps) {
  return (
    <div className="flex flex-col gap-3">
      <TimelineSearch query={query} />
      <TimelineFilters query={query} picker={picker} today={today} />
    </div>
  );
}
