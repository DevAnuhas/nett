import { ErrorState } from '@/components/nett/error-state';
import { loadPickerData, loadReviewQueue, QUEUE_LIMIT, QUEUE_MAX } from '@/lib/data/questions';
import { focusParam, needsWiderQueue } from '@/lib/questions/focus';
import { QuestionStack } from './question-stack';

interface QuestionsPageContentProps {
  /** `?q=<questionId>` from a notification or an agent: that question comes to the front. */
  searchParams: Promise<{ q?: string | string[] }>;
}

export async function QuestionsPageContent({ searchParams }: QuestionsPageContentProps) {
  const [params, first, picker] = await Promise.all([searchParams, loadReviewQueue(), loadPickerData()]);
  const focusId = focusParam(params.q);
  const widen =
    first.ok &&
    needsWiderQueue(
      first.data.map((q) => q.id),
      focusId,
      QUEUE_LIMIT,
    );
  const queue = widen ? await loadReviewQueue(QUEUE_MAX) : first;
  if (!queue.ok) return <ErrorState error={queue.error} />;
  return (
    <QuestionStack
      key={focusId ?? 'queue'}
      questions={queue.data}
      picker={picker.ok ? picker.data : null}
      variant="page"
      focusId={focusId}
    />
  );
}
