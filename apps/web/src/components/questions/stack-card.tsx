'use client';
import type { QuestionCard as QuestionCardData } from '@nett/server/contracts.ts';
import { useSwipe } from '@/lib/questions/use-swipe';
import type { ReturnFocus } from '@/lib/use-sheet-focus';
import { cn } from '@/lib/utils';
import { QuestionCard } from './question-card';
import { VoidConfirm } from './void-confirm';

interface StackCardProps {
  question: QuestionCardData;
  /** How many questions are left, including this one: draws the cards peeking behind. */
  depth: number;
  selectedIndex: number;
  /** The reason of a void option waiting for its ConfirmSheet, or null. */
  confirmingVoid: string | null;
  onConfirmVoid: () => void;
  onCancelVoid: () => void;
  /** Where focus goes once a void took this card away (the stack's next card, else its heading). */
  returnFocus: ReturnFocus;
  interactive: boolean;
  onGo: (direction: -1 | 1) => void;
  onChoose: (optionId: string) => void;
  onSomethingElse: () => void;
  onCashCount: (optionId: string, countedMinor: number) => void;
}

/** The front card with the next ones peeking out underneath; swipeable on the Questions page. */
export function StackCard({
  question,
  depth,
  selectedIndex,
  confirmingVoid,
  onConfirmVoid,
  onCancelVoid,
  returnFocus,
  interactive,
  onGo,
  onChoose,
  onSomethingElse,
  onCashCount,
}: StackCardProps) {
  const swipe = useSwipe(onGo);
  return (
    <div className={cn('relative', depth > 1 && 'pb-2', depth > 2 && 'pb-4')}>
      {depth > 2 ? (
        <div aria-hidden="true" className="absolute inset-x-6 bottom-0 h-12 rounded-xl border bg-card/50" />
      ) : null}
      {depth > 1 ? (
        <div aria-hidden="true" className="absolute inset-x-3 bottom-2 h-12 rounded-xl border bg-card/80" />
      ) : null}
      <div
        className="relative touch-pan-y transition-transform duration-[var(--nett-dur-fast)] data-[dragging=true]:transition-none"
        onPointerDown={interactive ? swipe.onPointerDown : undefined}
        onPointerMove={interactive ? swipe.onPointerMove : undefined}
        onPointerUp={interactive ? swipe.onPointerUp : undefined}
        onPointerCancel={interactive ? swipe.onPointerCancel : undefined}
      >
        <QuestionCard
          key={question.id}
          question={question}
          selectedIndex={selectedIndex}
          showShortcuts={interactive}
          disabled={false}
          onChoose={onChoose}
          onSomethingElse={onSomethingElse}
          onCashCount={onCashCount}
          className="animate-rise"
        />
      </div>
      <VoidConfirm
        reason={confirmingVoid}
        onConfirm={onConfirmVoid}
        onCancel={onCancelVoid}
        returnFocus={returnFocus}
      />
    </div>
  );
}
