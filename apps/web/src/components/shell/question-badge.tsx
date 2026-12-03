import { loadGroupedQueue } from '@/lib/data/questions';
import { queueIds } from '@/lib/questions/groups';
import { OpenQuestionCount } from './open-question-count';

/**
 * Things to answer, for the nav: one per merchant group (its representative question) and one per
 * other question. Silent when there is nothing to ask or the queue is unavailable.
 */
export async function QuestionBadge({ variant }: { variant: 'tab' | 'side' }) {
  const queue = await loadGroupedQueue();
  if (!queue.ok) return null;
  if (queue.data.groups.length + queue.data.singles.length === 0) return null;
  return <OpenQuestionCount ids={queueIds(queue.data)} variant={variant} />;
}
