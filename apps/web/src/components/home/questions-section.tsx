import Link from 'next/link';
import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { SectionHeader } from '@/components/nett/section-header';
import { QuestionStack } from '@/components/questions/question-stack';
import { loadPickerData, loadReviewQueue } from '@/lib/data/questions';

function sectionTitle(count: number): string {
  if (count === 0) return 'Questions';
  return count === 1 ? '1 question' : `${count} questions`;
}

/** Open questions on Home: the front card is answerable in one tap without leaving the page. */
export async function QuestionsSection() {
  const [queue, picker] = await Promise.all([loadReviewQueue(), loadPickerData()]);
  const count = queue.ok ? queue.data.length : 0;
  return (
    <section aria-labelledby="home-questions">
      <SectionHeader id="home-questions" title={sectionTitle(count)}>
        {count > 1 ? (
          <Link
            href="/questions"
            className="-my-3 inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground"
          >
            See all
          </Link>
        ) : null}
      </SectionHeader>
      {!queue.ok && <ErrorState error={queue.error} compact />}
      {queue.ok && queue.data.length === 0 && (
        <EmptyState title="Nothing to ask" tone="done" compact>
          Every transaction is filed.
        </EmptyState>
      )}
      {queue.ok && queue.data.length > 0 && (
        <QuestionStack questions={queue.data} picker={picker.ok ? picker.data : null} variant="home" />
      )}
    </section>
  );
}
