import { Suspense } from 'react';
import { ErrorState } from '@/components/nett/error-state';
import { loadPickerData } from '@/lib/data/questions';
import { loadOwnPlaceNames, loadTransactions } from '@/lib/data/timeline';
import { getViewer } from '@/lib/data/viewer';
import { isFiltered, parseTimelineQuery, toFilter } from '@/lib/timeline/query';
import type { RawParams } from '@/lib/timeline/query';
import { AccountHeader } from './account-header';
import { TimelineControls } from './timeline-controls';
import { TimelineDetail } from './timeline-detail';
import { TimelineResults } from './timeline-results';

export async function TimelineContent({ searchParams }: { searchParams: Promise<RawParams> }) {
  const query = parseTimelineQuery(await searchParams);
  const [page, picker, viewer, ownPlaces] = await Promise.all([
    loadTransactions(toFilter(query)),
    loadPickerData(),
    getViewer(),
    loadOwnPlaceNames(),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {query.account === null ? null : (
        <Suspense fallback={null}>
          <AccountHeader accountId={query.account} today={viewer.today} />
        </Suspense>
      )}
      <TimelineControls query={query} picker={picker.ok ? picker.data : null} today={viewer.today} />
      {page.ok ? (
        <TimelineResults
          page={page.data}
          query={query}
          filtered={isFiltered(query)}
          today={viewer.today}
          ownPlaces={ownPlaces}
        />
      ) : (
        <ErrorState error={page.error} />
      )}
      {query.open === null ? null : (
        <Suspense fallback={null}>
          <TimelineDetail
            transactionId={query.open}
            query={query}
            today={viewer.today}
            timeZone={viewer.timeZone}
          />
        </Suspense>
      )}
    </div>
  );
}
