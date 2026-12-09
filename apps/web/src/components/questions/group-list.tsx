'use client';
import { useCallback, useMemo, useState } from 'react';
import type { QuestionGroup, ReviewProgress } from '@nett/server/contracts.ts';
import type { PickerData } from '@/lib/data/types';
import { groupAnswer, progressText } from '@/lib/questions/groups';
import { groupTarget } from '@/lib/questions/options';
import { useGroupAnswers } from '@/lib/questions/use-group-answers';
import type { GroupActions } from '@/lib/questions/use-group-answers';
import { SpendingBar } from '@/components/home/spending-bar';
import { GroupCard } from './group-card';
import { SomethingElseSheet } from './something-else-sheet';
import type { PickerAnswer } from './something-else-sheet';

/** The page's heading for the groups: progress through the backlog (contracts §C visible text). */
export const GROUPS_HEADING_ID = 'groups-title';

interface GroupListProps {
  groups: readonly QuestionGroup[];
  progress: ReviewProgress | null;
  picker: PickerData | null;
  canExplain?: boolean;
  today: string;
  /** 'home': the top group only. 'page': its own section, progress, then every group. */
  variant: 'home' | 'page';
  /** The server actions; only tests pass their own. */
  actions?: GroupActions;
}

/**
 * Merchants and payees to teach Nett, largest first: one answer files each (contracts §A, §C).
 * On the page it is always rendered, so it stays mounted through the refresh after the last group
 * and keeps "Teach Nett: N of N" (D-053). It shows nothing only when there are no groups, no
 * progress and nothing was answered in this visit.
 */
export function GroupList({
  groups,
  progress,
  picker,
  canExplain = false,
  today,
  variant,
  actions,
}: GroupListProps) {
  const state = useGroupAnswers(groups, progress, actions);
  const [pickerFor, setPickerFor] = useState<QuestionGroup | null>(null);
  const target = useMemo(() => (pickerFor === null ? null : groupTarget(pickerFor)), [pickerFor]);
  const shown = variant === 'home' ? state.groups.slice(0, 1) : state.groups;

  const handleChoose = useCallback(
    (group: QuestionGroup, optionId: string) => {
      // The action the card showed, not its option id (groupAnswer says why).
      const answer = groupAnswer(group.options, optionId);
      if (answer !== null) state.answer(group, answer);
    },
    [state],
  );
  const handleOpenChange = useCallback((open: boolean) => {
    if (!open) setPickerFor(null);
  }, []);
  const handleCustom = useCallback(
    (custom: PickerAnswer) => {
      if (pickerFor === null) return;
      setPickerFor(null);
      state.answer(pickerFor, { custom });
    },
    [pickerFor, state],
  );

  if (shown.length === 0 && (variant === 'home' || state.progress === null)) return null;
  const Wrapper = variant === 'page' ? 'section' : 'div';
  return (
    <Wrapper
      aria-labelledby={variant === 'page' ? GROUPS_HEADING_ID : undefined}
      className="flex flex-col gap-3"
    >
      {variant === 'page' ? (
        <div className="flex flex-col gap-2">
          <h2 id={GROUPS_HEADING_ID} className="nett-amount text-lg font-semibold">
            {state.progress === null ? 'Teach Nett' : progressText(state.progress)}
          </h2>
          {state.progress === null || state.progress.total === 0 ? null : (
            <SpendingBar
              fill={Math.round((100 * state.progress.taught) / state.progress.total)}
              over={false}
            />
          )}
        </div>
      ) : null}
      {shown.map((group) => (
        <GroupCard
          key={group.key}
          group={group}
          today={today}
          canExplain={canExplain}
          onChoose={handleChoose}
          onSomethingElse={setPickerFor}
        />
      ))}
      <SomethingElseSheet
        target={target}
        picker={picker}
        canExplain={canExplain}
        onOpenChange={handleOpenChange}
        onAnswer={handleCustom}
        today={today}
      />
    </Wrapper>
  );
}
