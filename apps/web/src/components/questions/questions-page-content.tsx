import { ErrorState } from '@/components/nett/error-state';
import { loadCanExplain, loadGroupedQueue, loadPickerData } from '@/lib/data/questions';
import { getViewer } from '@/lib/data/viewer';
import { focusParam } from '@/lib/questions/focus';
import { FocusedQueue } from './focused-queue';
import { GroupList } from './group-list';
import { QuestionStack } from './question-stack';

interface QuestionsPageContentProps {
  /** `?q=<questionId>` from a notification or an agent: that question comes to the front. */
  searchParams: Promise<{ q?: string | string[] }>;
}

/**
 * Merchants first, largest first, one answer each (contracts §A), with progress through the
 * backlog; then every other question one by one, unchanged, in the "One at a time" region.
 */
export async function QuestionsPageContent({ searchParams }: QuestionsPageContentProps) {
  const params = await searchParams;
  const focusId = focusParam(params.q);
  if (focusId !== null) return <FocusedQueue focusId={focusId} />;

  const [queue, picker, viewer, canExplain] = await Promise.all([
    loadGroupedQueue(),
    loadPickerData(),
    getViewer(),
    loadCanExplain(),
  ]);
  if (!queue.ok) return <ErrorState error={queue.error} />;
  const { groups, singles, progress } = queue.data;
  const pickerData = picker.ok ? picker.data : null;
  const grouped = groups.length > 0 || progress !== null;
  return (
    <div className="flex flex-col gap-(--nett-section-gap)">
      {/* Always rendered: it keeps "Teach Nett: N of N" through the refresh after the last group. */}
      <GroupList
        groups={groups}
        progress={progress}
        picker={pickerData}
        canExplain={canExplain}
        today={viewer.today}
        variant="page"
      />
      {grouped && singles.length === 0 ? null : (
        <section aria-labelledby="singles-title" className="flex flex-col gap-3">
          <h2 id="singles-title" tabIndex={-1} className={grouped ? 'text-lg font-semibold' : 'sr-only'}>
            One at a time
          </h2>
          <QuestionStack
            questions={singles}
            picker={pickerData}
            canExplain={canExplain}
            variant="page"
            today={viewer.today}
          />
        </section>
      )}
    </div>
  );
}
