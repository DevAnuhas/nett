'use client';
import { useCallback, useMemo, useRef, useState, useTransition } from 'react';
import type { QuestionGroup, ReviewProgress } from '@nett/server/contracts.ts';
import { answerGroupAction, undoRuleAction } from '@/lib/actions/questions';
import { showAnswerToast, showProblemToast, showRuleUndoneToast } from './answer-feedback';
import { useAnsweredQuestions } from './answered';
import type { CustomAnswer } from './answers';
import { groupFeedback, shownProgress } from './groups';

/** The server actions a group answer uses; tests pass their own (components cannot mock modules). */
export interface GroupActions {
  answer: typeof answerGroupAction;
  undo: typeof undoRuleAction;
}

const SERVER_ACTIONS: GroupActions = { answer: answerGroupAction, undo: undoRuleAction };

function noTransactionToView(): void {
  // A group answer always saves a rule, so its toast offers Undo, never View.
}

/** One answer for a whole group: an option of its card, or a place from "Something else". */
export type GroupChoice = { optionId: string } | { custom: CustomAnswer };

function without(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  return new Set([...set].filter((k) => k !== key));
}

/**
 * Answering groups (contracts §A): the group leaves the list at once, the action files every
 * member and saves the rule, and the toast says "Filed <n>" with Undo. A refusal (answered or
 * split elsewhere) brings the card back with a calm toast; the refreshed queue shows what is left.
 * Progress counts groups answered here until the server's count catches up (shownProgress).
 */
export function useGroupAnswers(
  groups: readonly QuestionGroup[],
  progress: ReviewProgress | null,
  actions: GroupActions = SERVER_ACTIONS,
) {
  const answered = useAnsweredQuestions();
  const [, startTransition] = useTransition();
  const [answeredHere, setAnsweredHere] = useState<ReadonlySet<string>>(() => new Set());
  const [lastTotal, setLastTotal] = useState<number | null>(progress?.total ?? null);
  if (progress !== null && progress.total !== lastTotal) setLastTotal(progress.total);
  /** The rule each answer saved, so Undo can bring its group back. */
  const ruleGroups = useRef(new Map<string, QuestionGroup>());

  const shown = useMemo(() => groups.filter((g) => !answeredHere.has(g.key)), [answeredHere, groups]);
  const shownProgressValue = useMemo(
    () =>
      shownProgress(
        progress,
        groups.map((g) => g.key),
        answeredHere,
        lastTotal,
      ),
    [answeredHere, groups, lastTotal, progress],
  );

  const reopen = useCallback(
    (group: QuestionGroup) => {
      setAnsweredHere((current) => without(current, group.key));
      answered.restore(group.representativeQuestionId);
    },
    [answered],
  );

  const undo = useCallback(
    (ruleId: string) => {
      startTransition(async () => {
        const result = await actions.undo(ruleId);
        if (!result.ok) {
          showProblemToast(result.error);
          return;
        }
        const group = ruleGroups.current.get(ruleId);
        if (group !== undefined) reopen(group);
        showRuleUndoneToast(result.data.revertedTransactionIds.length);
      });
    },
    [actions, reopen],
  );

  const answer = useCallback(
    (group: QuestionGroup, choice: GroupChoice) => {
      setAnsweredHere((current) => new Set([...current, group.key]));
      answered.hide([group.representativeQuestionId]);
      startTransition(async () => {
        const result = await actions.answer({ groupKey: group.key, ...choice });
        if (!result.ok) {
          reopen(group);
          showProblemToast(result.error);
          return;
        }
        answered.hide(result.data.resolvedQuestionIds);
        ruleGroups.current.set(result.data.rule.id, group);
        showAnswerToast(groupFeedback(result.data, group.count), undo, noTransactionToView);
      });
    },
    [actions, answered, reopen, undo],
  );

  return { groups: shown, progress: shownProgressValue, answer };
}
