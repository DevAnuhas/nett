'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState, useTransition } from 'react';
import type { QuestionCard } from '@nett/server/contracts.ts';
import { answerQuestionAction, undoRuleAction } from '@/lib/actions/questions';
import {
  answerFeedback,
  cashCountLabel,
  showAnswerToast,
  offerMoveAnyway,
  showProblemToast,
  showRuleUndoneToast,
} from './answer-feedback';
import { useAnsweredQuestions } from './answered';
import type { AnswerPayload } from './answers';
import type { QuestionKeyCommand } from './keys';
import { isCashCount, isDestructive, questionTarget, splitOptions, tappableChoices } from './options';
import {
  currentId,
  linkMissed,
  openedStack,
  questionIds,
  stackFocusTarget,
  stackReducer,
  visibleIds,
} from './stack';
import type { StackAction } from './stack';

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

/** Undo the rule an answer just saved (the toast's Undo). */
function useUndoRule(): (ruleId: string) => void {
  const [, startTransition] = useTransition();
  return useCallback((ruleId: string) => {
    startTransition(async () => {
      const result = await undoRuleAction(ruleId);
      if (result.ok) showRuleUndoneToast(result.data.revertedTransactionIds.length);
      else showProblemToast(result.error);
    });
  }, []);
}

interface PendingVoid {
  question: QuestionCard;
  optionId: string;
  label: string;
}

/**
 * A void option waiting for its ConfirmSheet: voiding cannot be undone, so it is never one tap.
 * Confirming submits it as the answer; cancelling leaves the question as it was.
 */
function useVoidConfirmation(
  submit: (question: QuestionCard, payload: AnswerPayload, label: string) => void,
) {
  const [pending, setPending] = useState<PendingVoid | null>(null);
  const confirm = useCallback(() => {
    if (pending !== null) submit(pending.question, { optionId: pending.optionId }, pending.label);
    setPending(null);
  }, [pending, submit]);
  const cancel = useCallback(() => {
    setPending(null);
  }, []);
  return useMemo(
    () => ({ reason: pending?.label ?? null, ask: setPending, confirm, cancel }),
    [cancel, confirm, pending],
  );
}

/**
 * State and actions for a question stack: optimistic answers over the server queue, selection,
 * the ConfirmSheet before any void, skip/navigation, toasts with Undo or View.
 */
export function useQuestionStack(questions: readonly QuestionCard[], focusId: string | null = null) {
  const router = useRouter();
  const answered = useAnsweredQuestions();
  const [, startTransition] = useTransition();
  const ids = useMemo(() => questionIds(questions), [questions]);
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
  const [pickerFor, setPickerFor] = useState<QuestionCard | null>(null);

  const selectedIndex = selectionFor(current, selection);
  // Enter answers the best guess by default; only a selection made with the keys is drawn filled.
  const shownSelection = current !== null && selection?.id === current.id ? selection.index : -1;

  const undoRule = useUndoRule();
  // The stack's outermost element, in both states (a card in front, all answered). A void or a
  // Something else answer takes the front card away while its sheet is open: focus then goes to the
  // next card's question, else the section's heading (D-115).
  const root = useRef<HTMLDivElement>(null);
  const returnFocus = useCallback(() => stackFocusTarget(root.current), []);

  const submit = useCallback(
    function send(question: QuestionCard, payload: AnswerPayload, label: string) {
      setMissedLink(false);
      dispatch({ type: 'answer', id: question.id });
      answered.hide([question.id]);
      startTransition(async () => {
        const result = await answerQuestionAction({ questionId: question.id, ...payload });
        if (!result.ok) {
          const offered = offerMoveAnyway(result.error, payload, (again) => {
            send(question, again, label);
          });
          // Answered elsewhere: it stays gone. Anything else, a feed duplicate too, comes back.
          const back = offered || result.error.code !== 'conflict';
          dispatch({ type: back ? 'restore' : 'settled', id: question.id });
          if (back) answered.restore(question.id);
          if (!offered) showProblemToast(result.error);
          return;
        }
        dispatch({ type: 'settled', id: question.id });
        if (result.data.autoResolvedQuestionIds.length > 0) {
          dispatch({ type: 'hideMany', ids: result.data.autoResolvedQuestionIds });
          answered.hide(result.data.autoResolvedQuestionIds);
        }
        showAnswerToast(answerFeedback(result.data, label), undoRule, (id) => {
          router.push(`/timeline?t=${id}`);
        });
      });
    },
    [answered, dispatch, router, undoRule],
  );

  const voiding = useVoidConfirmation(submit);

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
      if (isDestructive(option.action)) {
        voiding.ask({ question: current, optionId, label: option.label });
        return;
      }
      submit(current, { optionId }, option.label);
    },
    [current, submit, voiding],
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
    root,
    returnFocus,
    current,
    visible,
    optionCount: current === null ? 0 : tappableChoices(current.options).length,
    position: current === null ? 0 : visible.indexOf(current.id) + 1,
    selectedIndex,
    shownSelection,
    /** The reason of a void waiting for its confirmation, or null. */
    confirmingVoid: voiding.reason,
    confirmVoid: voiding.confirm,
    cancelVoid: voiding.cancel,
    pickerFor,
    /** What "Something else" files: the question it was opened for. */
    pickerTarget: useMemo(() => (pickerFor === null ? null : questionTarget(pickerFor)), [pickerFor]),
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
