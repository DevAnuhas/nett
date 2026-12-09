'use client';
import { useCallback, useEffect, useRef } from 'react';
import type { QuestionCard as QuestionCardData } from '@nett/server/contracts.ts';
import { EmptyState } from '@/components/nett/empty-state';
import type { PickerData } from '@/lib/data/types';
import { useQuestionKeys } from '@/lib/questions/use-question-keys';
import { useQuestionStack } from '@/lib/questions/use-question-stack';
import { StackCard } from './stack-card';
import { StackFooter } from './stack-footer';
import { StackHeader } from './stack-header';
import { SomethingElseSheet } from './something-else-sheet';
import type { PickerAnswer } from './something-else-sheet';

interface QuestionStackProps {
  questions: QuestionCardData[];
  picker: PickerData | null;
  canExplain?: boolean;
  /** 'home': one card with the next ones peeking. 'page': navigation, swipe and keyboard shortcuts. */
  variant: 'home' | 'page';
  /** `/questions?q=<id>`: bring this question to the front (page only). */
  focusId?: string | null;
  /** Today in the owner's time zone, by the server's clock (the AI preview's dates). */
  today: string;
}

const LINK_MISSED = (
  <p className="rounded-md bg-muted px-3.5 py-3 text-sm text-muted-foreground">
    The question you opened is already answered. Nothing more is needed there.
  </p>
);

export function QuestionStack({
  questions,
  picker,
  canExplain = false,
  variant,
  focusId = null,
  today,
}: QuestionStackProps) {
  const stack = useQuestionStack(questions, focusId);
  const missed = stack.missedLink ? LINK_MISSED : null;
  const {
    current,
    visible,
    position,
    handleCommand,
    go,
    skip,
    cashCount: handleCashCount,
    confirmVoid: handleConfirmVoid,
    cancelVoid: handleCancelVoid,
  } = stack;
  const page = variant === 'page';
  const { root, returnFocus } = stack;
  const container = useRef<HTMLDivElement>(null);
  const focusNext = useRef(false);

  useQuestionKeys(page && stack.pickerFor === null && current !== null, stack.optionCount, handleCommand);

  useEffect(() => {
    if (!focusNext.current || current === null) return;
    focusNext.current = false;
    document.querySelector<HTMLElement>(`[id="question-${current.id}"]`)?.focus();
  }, [current]);

  const rememberFocus = useCallback(() => {
    focusNext.current = container.current?.contains(document.activeElement) === true;
  }, []);
  const handleChoose = useCallback(
    (optionId: string) => {
      rememberFocus();
      stack.choose(optionId);
    },
    [rememberFocus, stack],
  );
  const handleSomethingElse = useCallback(() => {
    if (current !== null) stack.setPickerFor(current);
  }, [current, stack]);
  const handlePickerOpenChange = useCallback(
    (open: boolean) => {
      if (!open) stack.setPickerFor(null);
    },
    [stack],
  );
  const handleCustom = useCallback(
    (custom: PickerAnswer, saveAsRule: boolean, label: string) => {
      stack.answerCustom({ custom, saveAsRule }, label);
    },
    [stack],
  );

  if (current === null) {
    return (
      <div ref={root} className="flex flex-col gap-4">
        {missed}
        <EmptyState title="All answered" tone="done">
          Nothing left to ask. New questions appear here when an SMS or a statement needs you.
        </EmptyState>
      </div>
    );
  }

  return (
    <div ref={root}>
      <div ref={container} className="flex flex-col gap-4">
        {missed}
        {page ? <StackHeader position={position} total={visible.length} onGo={go} /> : null}
        <StackCard
          question={current}
          depth={visible.length}
          selectedIndex={stack.shownSelection}
          confirmingVoid={stack.confirmingVoid}
          onConfirmVoid={handleConfirmVoid}
          onCancelVoid={handleCancelVoid}
          returnFocus={returnFocus}
          interactive={page}
          onGo={go}
          onChoose={handleChoose}
          onSomethingElse={handleSomethingElse}
          onCashCount={handleCashCount}
        />
        <StackFooter
          variant={variant}
          position={position}
          total={visible.length}
          optionCount={stack.optionCount}
          onSkip={skip}
        />
        <SomethingElseSheet
          target={stack.pickerTarget}
          picker={picker}
          canExplain={canExplain}
          onOpenChange={handlePickerOpenChange}
          onAnswer={handleCustom}
          returnFocus={returnFocus}
          today={today}
        />
      </div>
    </div>
  );
}
