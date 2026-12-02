'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { QuestionCard } from '@nett/server/contracts.ts';
import { answerQuestionAction, undoRuleAction } from '@/lib/actions/questions';
import { answerFeedback, cashCountLabel, undoFeedback } from './answer-feedback';
import type { AnswerFeedback } from './answer-feedback';
import type { AnswerPayload } from './answers';
import type { QuestionKeyCommand } from './keys';
import { isCashCount, isDestructive, splitOptions, tappableChoices } from './options';
import { currentId, linkMissed, openedStack, stackReducer, visibleIds } from './stack';
import type { StackAction } from './stack';

const ARM_TIMEOUT_MS = 5000;

function toastAction(
  feedback: AnswerFeedback,
  onUndo: (ruleId: string) => void,
  onView: (transactionId: string) => void,
): { label: string; onClick: () => void } | undefined {
  const { undoRuleId, viewTransactionId } = feedback;
  if (undoRuleId !== undefined) {
    return {
      label: 'Undo',
      onClick: () => {
        onUndo(undoRuleId);
      },
    };
  }
  if (viewTransactionId !== undefined) {
    return {
      label: 'View',
      onClick: () => {
        onView(viewTransactionId);
      },
    };
  }
  return undefined;
}

function selectionFor(
  question: QuestionCard | null,
  selection: { id: string; index: number } | null,
): number {
  if (question === null) return 0;
  if (selection?.id === question.id) return selection.index;
  return bestIndex(question);
}

function bestIndex(question: QuestionCard): number {
  const index = splitOptions(question.options).choices.findIndex((o) => o.id === question.bestOptionId);
  return Math.max(0, index);
}

/**
 * State and actions for a question stack: optimistic answers over the server queue, selection,
 * the confirm-twice rule for voiding, skip/navigation, toasts with Undo or View.
 */
export function useQuestionStack(questions: readonly QuestionCard[], focusId: string | null = null) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const ids = useMemo(() => questions.map((q) => q.id), [questions]);
  // A link is honoured once, when the stack opens (a new link remounts the stack via its key).
  const [state, setState] = useState(() => openedStack(ids, focusId));
  const [missedLink, setMissedLink] = useState(() => linkMissed(ids, focusId));
  const dispatch = useCallback(
    (action: StackAction) => {
      setState((s) => stackReducer(s, action, ids));
    },
    [ids],
  );
  const visible = useMemo(() => visibleIds(ids, state), [ids, state]);
  const frontId = currentId(ids, state);
  const current = useMemo(() => questions.find((q) => q.id === frontId) ?? null, [frontId, questions]);
  const [selection, setSelection] = useState<{ id: string; index: number } | null>(null);
  const [armed, setArmed] = useState<{ id: string; optionId: string } | null>(null);
  const [pickerFor, setPickerFor] = useState<QuestionCard | null>(null);

  const selectedIndex = selectionFor(current, selection);
  const armedOptionId = current !== null && armed?.id === current.id ? armed.optionId : null;

  const undoRule = useCallback((ruleId: string) => {
    startTransition(async () => {
      const result = await undoRuleAction(ruleId);
      if (result.ok) toast(undoFeedback(result.data.revertedTransactionIds.length));
      else toast(result.error.title, { description: result.error.message });
    });
  }, []);

  const submit = useCallback(
    (question: QuestionCard, payload: AnswerPayload, label: string) => {
      setMissedLink(false);
      dispatch({ type: 'answer', id: question.id });
      setArmed(null);
      startTransition(async () => {
        const result = await answerQuestionAction({ questionId: question.id, ...payload });
        if (!result.ok) {
          if (result.error.code === 'conflict') dispatch({ type: 'settled', id: question.id });
          else dispatch({ type: 'restore', id: question.id });
          toast(result.error.title, { description: result.error.message });
          return;
        }
        dispatch({ type: 'settled', id: question.id });
        if (result.data.autoResolvedQuestionIds.length > 0) {
          dispatch({ type: 'hideMany', ids: result.data.autoResolvedQuestionIds });
        }
        const feedback = answerFeedback(result.data, label);
        toast(feedback.message, {
          description: feedback.description,
          action: toastAction(feedback, undoRule, (id) => {
            router.push(`/timeline?t=${id}`);
          }),
        });
      });
    },
    [dispatch, router, undoRule],
  );

  const choose = useCallback(
    (optionId: string) => {
      if (current === null) return;
      const option = current.options.find((o) => o.id === optionId);
      if (option === undefined) return;
      if (option.action.type === 'something_else') {
        setPickerFor(current);
        return;
      }
      // Needs the counted amount: only cashCount() below can answer it.
      if (isCashCount(option.action)) return;
      if (isDestructive(option.action) && armedOptionId !== option.id) {
        const armedFor = { id: current.id, optionId: option.id };
        setArmed(armedFor);
        setTimeout(() => {
          setArmed((a) => (a === armedFor ? null : a));
        }, ARM_TIMEOUT_MS);
        return;
      }
      submit(current, { optionId }, option.label);
    },
    [armedOptionId, current, submit],
  );

  const handleCommand = useCallback(
    (command: QuestionKeyCommand) => {
      if (current === null) return;
      if (command.type === 'go') {
        dispatch({ type: 'go', direction: command.direction });
        return;
      }
      if (command.type === 'skip') {
        dispatch({ type: 'skip', id: current.id });
        return;
      }
      // A cash-count card has no tappable choices: its amount form answers it, keys must not.
      const choices = tappableChoices(current.options);
      if (choices.length === 0) return;
      const { other } = splitOptions(current.options);
      const last = other === null ? choices.length - 1 : choices.length;
      if (command.type === 'choose') {
        const option = choices[command.index];
        if (option !== undefined) choose(option.id);
      } else if (command.type === 'confirm') {
        const option = choices[selectedIndex];
        if (option !== undefined) choose(option.id);
        else if (other !== null) setPickerFor(current);
      } else {
        setSelection({ id: current.id, index: Math.min(last, Math.max(0, selectedIndex + command.delta)) });
      }
    },
    [choose, current, dispatch, selectedIndex],
  );

  const answerCustom = useCallback(
    (custom: AnswerPayload & { custom: unknown }, label: string) => {
      const question = pickerFor;
      setPickerFor(null);
      if (question !== null) submit(question, custom, label);
    },
    [pickerFor, submit],
  );

  const cashCount = useCallback(
    (optionId: string, minor: number) => {
      if (current !== null) {
        submit(current, { optionId, cashCountedMinor: minor }, cashCountLabel(current, minor));
      }
    },
    [current, submit],
  );

  return {
    current,
    visible,
    optionCount: current === null ? 0 : tappableChoices(current.options).length,
    position: current === null ? 0 : visible.indexOf(current.id) + 1,
    selectedIndex,
    armedOptionId,
    pickerFor,
    pending: state.pending.length > 0,
    /** Opened from a link to a question that is already answered; cleared once you answer or skip. */
    missedLink,
    setPickerFor,
    choose,
    handleCommand,
    answerCustom,
    cashCount,
    skip: useCallback(() => {
      setMissedLink(false);
      if (current !== null) dispatch({ type: 'skip', id: current.id });
    }, [current, dispatch]),
    go: useCallback(
      (direction: -1 | 1) => {
        dispatch({ type: 'go', direction });
      },
      [dispatch],
    ),
  };
}
