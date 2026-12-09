'use client';
import Image from 'next/image';
import Link from 'next/link';
import { questionUrl } from '@nett/core/links.ts';
import { useCallback, useId } from 'react';
import type { MouseEvent } from 'react';
import type { QuestionGroup } from '@nett/server/contracts.ts';
import { MoneyProse } from '@/components/nett/money-prose';
import { OptionButton } from '@/components/nett/option-button';
import { aiHint } from '@/lib/questions/card';
import { groupChoices, groupFacts } from '@/lib/questions/groups';
import { cn } from '@/lib/utils';

interface GroupCardProps {
  group: QuestionGroup;
  today: string;
  canExplain?: boolean;
  onChoose: (group: QuestionGroup, optionId: string) => void;
  onSomethingElse: (group: QuestionGroup) => void;
  className?: string;
}

/**
 * One merchant or payee Nett has not learned (contracts §C): an [article] whose text holds the
 * label and "<n> times", and one-tap answers in the question-card style, best guess first. One tap
 * files every one of them and saves the rule.
 */
export function GroupCard({
  group,
  today,
  canExplain = false,
  onChoose,
  onSomethingElse,
  className,
}: GroupCardProps) {
  const headingId = useId();
  const { choices, other } = groupChoices(group.options, group.bestOptionId);
  const handleChoose = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const id = event.currentTarget.dataset.optionId;
      if (id !== undefined) onChoose(group, id);
    },
    [group, onChoose],
  );
  const handleOther = useCallback(() => {
    onSomethingElse(group);
  }, [group, onSomethingElse]);

  return (
    <article
      aria-labelledby={headingId}
      className={cn(
        'flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-sm md:p-5 pointer-fine:gap-3 pointer-fine:md:p-4',
        className,
      )}
    >
      <header className="flex items-center gap-3">
        {group.logoId === undefined ? null : (
          <Image
            src={`/api/merchant-logo/${group.logoId}`}
            alt=""
            width={34}
            height={34}
            unoptimized
            className="shrink-0 rounded-md object-contain"
          />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <h3 id={headingId} className="text-lg font-semibold tracking-tight break-words">
            {group.label}
          </h3>
          {/* Wraps between its facts, never inside the total ("41 times · Rs 18,450 · Aug–Nov"). */}
          <p className="text-sm text-muted-foreground tabular-nums">
            <MoneyProse text={groupFacts(group, today)} />
          </p>
        </div>
      </header>
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Answer for all {group.count}</legend>
        {choices.map((option) => (
          <OptionButton
            key={option.id}
            optionId={option.id}
            label={option.label}
            hint={group.ai?.preselectedOptionId === option.id ? aiHint[group.ai.provenance] : option.hint}
            bestGuess={option.id === group.bestOptionId}
            selected={false}
            onClick={handleChoose}
          />
        ))}
        {other === null ? null : (
          <OptionButton label={other.label} variant="other" selected={false} onClick={handleOther} />
        )}
      </fieldset>
      {group.ai?.proposal || canExplain ? (
        <Link
          href={questionUrl(group.representativeQuestionId)}
          className="self-start text-sm underline underline-offset-4"
        >
          {group.ai?.proposal ? 'Review remembered split' : 'Review one payment'}
        </Link>
      ) : null}
    </article>
  );
}
