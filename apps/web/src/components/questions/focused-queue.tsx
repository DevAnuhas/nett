import { ErrorState } from '@/components/nett/error-state';
import { loadPickerData, loadReviewQueue, QUEUE_LIMIT, QUEUE_MAX } from '@/lib/data/questions';
import { needsWiderQueue } from '@/lib/questions/focus';
import { QuestionStack } from './question-stack';

/**
 * A link to one question opens the one-by-one queue with it in front: it may be a member of a
 * group, which the grouped view does not list on its own.
 */
export async function FocusedQueue({ focusId }: { focusId: string }) {
  const [first, picker] = await Promise.all([loadReviewQueue(), loadPickerData()]);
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
      key={focusId}
      questions={queue.data}
      picker={picker.ok ? picker.data : null}
      variant="page"
      focusId={focusId}
    />
  );
}
