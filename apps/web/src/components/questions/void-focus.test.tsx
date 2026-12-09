// @vitest-environment happy-dom
/**
 * Voiding answers the question, so its card leaves the stack and the next one takes its place.
 * Focus then goes to the next card's question, else the section's heading (the owner's rule), from
 * the card's own void option and from Something else → Void, on desktop and on a phone. Cancel
 * keeps the control that asked. The stack is drawn as QuestionStack draws it: the front card, keyed
 * by question, and the sheets; the answer is optimistic, so the card leaves before the sheet closes.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SectionHeader } from '@/components/nett/section-header';
import { pickerData, questions as fixtureQuestions } from '@/dev/fixtures';
import type { PickerTarget } from '@/lib/questions/options';
import { stackFocusTarget } from '@/lib/questions/stack';
import { sheetsClosed, stubViewport } from '@/lib/testing/sheet';
import { SomethingElseSheet } from './something-else-sheet';
import { StackCard } from './stack-card';

/** Two questions whose best option voids the payment (synthetic). */
function voidable(): typeof fixtureQuestions {
  const base = fixtureQuestions.find((q) => q.options.some((o) => o.action.type === 'void'));
  if (base === undefined) throw new Error('no voidable fixture');
  const options = [
    ...base.options,
    { id: 'other', label: 'Something else', action: { type: 'something_else' as const }, rulable: false },
  ];
  return [
    { ...base, options, id: '0b3f1c2e-0009-4000-8000-000000000001', prompt: 'First question?' },
    { ...base, options, id: '0b3f1c2e-0009-4000-8000-000000000002', prompt: 'Second question?' },
  ];
}

function Stack({ initial }: { initial: typeof fixtureQuestions }) {
  const root = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState(initial);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [current] = queue;
  const answer = useCallback(() => {
    setQueue((now) => now.slice(1));
  }, []);
  const handleChoose = useCallback(
    (optionId: string) => {
      const option = current?.options.find((o) => o.id === optionId);
      if (option?.action.type === 'void') setVoiding(option.label);
    },
    [current],
  );
  const handleConfirmVoid = useCallback(() => {
    setVoiding(null);
    answer();
  }, [answer]);
  const handleCancelVoid = useCallback(() => {
    setVoiding(null);
  }, []);
  const handleSomethingElse = useCallback(() => {
    setPicking(true);
  }, []);
  const handlePickerOpenChange = useCallback((open: boolean) => {
    if (!open) setPicking(false);
  }, []);
  const handleAnswer = useCallback(() => {
    setPicking(false);
    answer();
  }, [answer]);
  const returnFocus = useCallback(() => stackFocusTarget(root.current), []);
  // Something else, offering Void only.
  const target = useMemo<PickerTarget | null>(
    () =>
      picking && current !== undefined
        ? { prompt: current.prompt, tabs: ['void'], subject: null, alwaysRule: false }
        : null,
    [current, picking],
  );
  return (
    <section aria-labelledby="questions-title">
      <SectionHeader id="questions-title" title="2 questions" focusable />
      <div ref={root}>
        {current === undefined ? (
          <p>All answered</p>
        ) : (
          <StackCard
            question={current}
            depth={queue.length}
            selectedIndex={-1}
            confirmingVoid={voiding}
            onConfirmVoid={handleConfirmVoid}
            onCancelVoid={handleCancelVoid}
            returnFocus={returnFocus}
            interactive
            onGo={vi.fn<(direction: -1 | 1) => void>()}
            onChoose={handleChoose}
            onSomethingElse={handleSomethingElse}
            onCashCount={vi.fn<(optionId: string, countedMinor: number) => void>()}
          />
        )}
        <SomethingElseSheet
          target={target}
          picker={pickerData}
          onOpenChange={handlePickerOpenChange}
          onAnswer={handleAnswer}
          returnFocus={returnFocus}
          today="2026-12-04"
        />
      </div>
    </section>
  );
}

/** The card's void option, focused as a keyboard user would have it, then confirmed. */
async function voidFromCard(): Promise<HTMLElement> {
  const option = screen.getByRole('button', { name: /It was cancelled/u });
  option.focus();
  await act(async () => {
    fireEvent.click(option);
  });
  const dialog = await screen.findByRole('alertdialog', { name: 'Void this transaction?' });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void this transaction' }));
  });
  return option;
}

/** Something else → Void: a reason, Void it, then the confirmation. */
async function voidFromSomethingElse(): Promise<void> {
  const opener = screen.getByRole('button', { name: /Something else/u });
  opener.focus();
  await act(async () => {
    fireEvent.click(opener);
  });
  await act(async () => {
    fireEvent.click(await screen.findByRole('button', { name: /It is a duplicate/u }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Void it' }));
  });
  const dialog = await screen.findByRole('alertdialog', { name: 'Void this transaction?' });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void this transaction' }));
  });
}

/** Ends the picker sheet's close too (a [dialog], not an [alertdialog]: sheetsClosed ends only those). */
async function allSheetsClosed(): Promise<void> {
  await sheetsClosed();
  await vi.waitFor(() => {
    for (const sheet of document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="closed"]')) {
      fireEvent.animationEnd(sheet, { animationName: getComputedStyle(sheet).animationName });
    }
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
  await sheetsClosed();
}

const VIEWPORTS = [true, false];

describe('focus after a void', () => {
  afterEach(async () => {
    await allSheetsClosed();
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(VIEWPORTS)('from the card: goes to the next question (desktop %s)', async (wide) => {
    stubViewport(wide);
    render(<Stack initial={voidable()} />);
    await voidFromCard();
    await allSheetsClosed();
    expect(document.activeElement?.textContent).toBe('Second question?');
  });

  it.each(VIEWPORTS)(
    'from the card: goes to the section’s heading after the last question (desktop %s)',
    async (wide) => {
      stubViewport(wide);
      render(<Stack initial={voidable().slice(1)} />);
      await voidFromCard();
      await allSheetsClosed();
      expect([document.activeElement?.tagName, document.activeElement?.textContent]).toStrictEqual([
        'H2',
        '2 questions',
      ]);
    },
  );

  it.each(VIEWPORTS)('from Something else: goes to the next question (desktop %s)', async (wide) => {
    stubViewport(wide);
    render(<Stack initial={voidable()} />);
    await voidFromSomethingElse();
    await allSheetsClosed();
    expect(document.activeElement?.textContent).toBe('Second question?');
  });

  it.each(VIEWPORTS)(
    'from Something else: goes to the section’s heading after the last question (desktop %s)',
    async (wide) => {
      stubViewport(wide);
      render(<Stack initial={voidable().slice(1)} />);
      await voidFromSomethingElse();
      await allSheetsClosed();
      expect(document.activeElement?.textContent).toBe('2 questions');
    },
  );

  it.each(VIEWPORTS)('keeps focus on the void option when kept (desktop %s)', async (wide) => {
    stubViewport(wide);
    render(<Stack initial={voidable()} />);
    const option = screen.getByRole('button', { name: /It was cancelled/u });
    option.focus();
    await act(async () => {
      fireEvent.click(option);
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Keep it' }));
    });
    await allSheetsClosed();
    expect(document.activeElement).toBe(option);
  });
});
