import { loadReviewQueue } from '@/lib/data/questions';
import { cn } from '@/lib/utils';

/** Open-question count for the nav. Silent when there is nothing to ask or the queue is unavailable. */
export async function QuestionBadge({ variant }: { variant: 'tab' | 'side' }) {
  const queue = await loadReviewQueue();
  if (!queue.ok || queue.data.length === 0) return null;
  const count = queue.data.length;
  const text = count > 99 ? '99+' : String(count);
  return (
    <span
      className={cn(
        'nett-amount inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-mint px-1.5 text-xs font-semibold text-mint-foreground',
        variant === 'tab' && 'absolute -top-1.5 left-3.5 ring-2 ring-background',
      )}
    >
      {text}
      <span className="sr-only"> open</span>
    </span>
  );
}
