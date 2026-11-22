import { loadReviewQueue } from '@/lib/data/questions';
import { questionIds } from '@/lib/questions/stack';
import { OpenQuestionCount } from './open-question-count';

/** Open-question count for the nav. Silent when there is nothing to ask or the queue is unavailable. */
export async function QuestionBadge({ variant }: { variant: 'tab' | 'side' }) {
  const queue = await loadReviewQueue();
  if (!queue.ok || queue.data.length === 0) return null;
  return <OpenQuestionCount ids={questionIds(queue.data)} variant={variant} />;
}
