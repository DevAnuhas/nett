'use client';
import { useCallback } from 'react';
import type { MouseEvent } from 'react';
import type { QuestionCard as QuestionCardData } from '@nett/server/contracts.ts';
import { Button } from '@/components/ui/button';
import { OptionButton } from '@/components/nett/option-button';
import { MAX_NUMBERED_OPTIONS } from '@/lib/questions/keys';
import { aiHint, questionFlag } from '@/lib/questions/card';
import { isCashCount, splitOptions } from '@/lib/questions/options';
import { cn } from '@/lib/utils';
import { QuestionCashCount } from './question-cash-count';
import { QuestionPrompt } from './question-prompt';

interface QuestionCardProps {
  question: QuestionCardData;
  /** Keyboard selection; choices.length means "Something else". */
  selectedIndex: number;
  showShortcuts: boolean;
  disabled: boolean;
  onChoose: (optionId: string) => void;
  onSomethingElse: () => void;
  onCashCount: (optionId: string, countedMinor: number) => void;
  className?: string;
}

/** One question: a plain-words prompt and 2-4 one-tap answers, best guess first and selected. */
export function QuestionCard({
  question,
  selectedIndex,
  showShortcuts,
  disabled,
  onChoose,
  onSomethingElse,
  onCashCount,
  className,
}: QuestionCardProps) {
  const { choices, other } = splitOptions(question.options);
  const flag = questionFlag(question);
  const cashOption = choices.find((c) => isCashCount(c.action));
  const headingId = `question-${question.id}`;

  const handleChoose = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const id = event.currentTarget.dataset.optionId;
      if (id !== undefined) onChoose(id);
    },
    [onChoose],
  );

  return (
    <article
      aria-labelledby={headingId}
      className={cn(
        'flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-sm md:p-5 pointer-fine:gap-3 pointer-fine:md:p-4',
        className,
      )}
    >
      <QuestionPrompt headingId={headingId} prompt={question.prompt} detail={question.detail} flag={flag} />
      {question.proposal === null ? null : (
        <Button type="button" variant="secondary" disabled={disabled} onClick={onSomethingElse}>
          Review remembered split
        </Button>
      )}
      {cashOption === undefined ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">Answers</legend>
          {choices.map((option, index) => (
            <OptionButton
              key={option.id}
              optionId={option.id}
              label={option.label}
              hint={option.id === question.preselectedOptionId ? aiHint[question.provenance] : option.hint}
              bestGuess={option.id === question.bestOptionId}
              selected={index === selectedIndex}
              shortcut={showShortcuts && index < MAX_NUMBERED_OPTIONS ? index + 1 : undefined}
              disabled={disabled}
              onClick={handleChoose}
            />
          ))}
          {other === null ? null : (
            <OptionButton
              label={other.label}
              variant="other"
              selected={selectedIndex === choices.length}
              disabled={disabled}
              onClick={onSomethingElse}
            />
          )}
        </fieldset>
      ) : (
        <QuestionCashCount optionId={cashOption.id} disabled={disabled} onCashCount={onCashCount} />
      )}
    </article>
  );
}
