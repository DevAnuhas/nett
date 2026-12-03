'use client';
import { openCount, useAnsweredQuestions } from '@/lib/questions/answered';
import { cn } from '@/lib/utils';

interface OpenQuestionCountProps {
  /** Open question ids from the server. */
  ids: readonly string[];
  variant: 'tab' | 'side';
}

/** The nav badge: open questions, dropping at once as they are answered. Silent at zero. */
export function OpenQuestionCount({ ids, variant }: OpenQuestionCountProps) {
  const { hidden } = useAnsweredQuestions();
  const count = openCount(ids, hidden);
  if (count === 0) return null;
  return (
    <span
      className={cn(
        'nett-amount inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-mint px-1.5 text-xs font-semibold text-mint-foreground',
        variant === 'tab' && 'absolute -top-1.5 left-3.5 ring-2 ring-background',
      )}
    >
      <span aria-hidden="true">{count > 99 ? '99+' : String(count)}</span>
      {/* Spaces on both sides: the link's name reads "(7 open) Questions" or "Questions (7 open)". */}
      <span className="sr-only">{` (${count} open) `}</span>
    </span>
  );
}
