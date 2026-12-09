import { ChevronLink } from '@/components/nett/chevron-link';
import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { SectionHeader } from '@/components/nett/section-header';
import { GroupList } from '@/components/questions/group-list';
import { QuestionStack } from '@/components/questions/question-stack';
import { hiddenByHomeNotice } from '@/lib/data/home';
import { loadCanExplain, loadGroupedQueue, loadPickerData } from '@/lib/data/questions';
import { getViewer } from '@/lib/data/viewer';

function sectionTitle(count: number): string {
  if (count === 0) return 'Questions';
  return count === 1 ? '1 question' : `${count} questions`;
}

/**
 * Open questions on Home: the front card is answerable in one tap without leaving the page. The
 * top merchant group comes first when there is one (one tap files all of it); then the singles.
 * A group counts as one question: it is one answer.
 */
export async function QuestionsSection() {
  const [queue, picker, viewer, canExplain] = await Promise.all([
    loadGroupedQueue(),
    loadPickerData(),
    getViewer(),
    loadCanExplain(),
  ]);
  if (await hiddenByHomeNotice(queue)) return null;
  const count = queue.ok ? queue.data.groups.length + queue.data.singles.length : 0;
  const pickerData = picker.ok ? picker.data : null;
  return (
    <section aria-labelledby="home-questions">
      <SectionHeader id="home-questions" title={sectionTitle(count)} focusable>
        {count > 1 ? (
          <ChevronLink href="/questions" className="-my-3">
            See all
          </ChevronLink>
        ) : null}
      </SectionHeader>
      {!queue.ok && <ErrorState error={queue.error} compact />}
      {queue.ok && count === 0 && (
        <EmptyState title="Nothing to ask" tone="done" compact>
          Questions appear here when an SMS or a statement needs you.
        </EmptyState>
      )}
      {queue.ok && queue.data.groups.length > 0 && (
        <GroupList
          groups={queue.data.groups}
          progress={queue.data.progress}
          picker={pickerData}
          canExplain={canExplain}
          today={viewer.today}
          variant="home"
        />
      )}
      {queue.ok && queue.data.groups.length === 0 && queue.data.singles.length > 0 && (
        <QuestionStack
          questions={queue.data.singles}
          picker={pickerData}
          canExplain={canExplain}
          variant="home"
          today={viewer.today}
        />
      )}
    </section>
  );
}
