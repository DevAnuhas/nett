// @vitest-environment happy-dom
/**
 * The question shortcuts (1–4 answer, s skips, the arrows move) act on the card in front, never
 * while something is open over it: on /questions with "Void this transaction?" open, 1 answered
 * the card behind the confirmation, because the shortcuts checked sheets, menus and lists only.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VoidConfirm } from '@/components/questions/void-confirm';
import { focusReturned } from '@/lib/testing/focus-return';
import { stubViewport } from '@/lib/testing/sheet';
import type { QuestionKeyCommand } from './keys';
import { useQuestionKeys } from './use-question-keys';

function Keys({ onCommand }: { onCommand: (command: QuestionKeyCommand) => void }) {
  useQuestionKeys(true, 3, onCommand);
  return <main>Question 1 of 3</main>;
}

function noop(): void {
  // The confirmation stays open here.
}

async function press(key: string): Promise<void> {
  await act(async () => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key });
  });
}

describe('useQuestionKeys', () => {
  afterEach(async () => {
    cleanup();
    await focusReturned();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('answers with 1 when nothing is open over the card', async () => {
    const onCommand = vi.fn<(command: QuestionKeyCommand) => void>();
    render(<Keys onCommand={onCommand} />);
    await press('1');
    expect(onCommand).toHaveBeenCalledWith({ type: 'choose', index: 0 });
  });

  it('does nothing with 1, s or an arrow while a confirmation is open', async () => {
    const onCommand = vi.fn<(command: QuestionKeyCommand) => void>();
    render(<Keys onCommand={onCommand} />);
    const confirmation = document.createElement('div');
    confirmation.setAttribute('role', 'alertdialog');
    confirmation.dataset.state = 'open';
    document.body.append(confirmation);
    await act(async () => {
      for (const key of ['1', 's', 'ArrowRight', 'ArrowDown']) {
        fireEvent.keyDown(document.body, { key });
      }
    });
    expect(onCommand).not.toHaveBeenCalled();
  });

  it('does nothing while "Void this transaction?" is open over the card', async () => {
    stubViewport(true);
    const onCommand = vi.fn<(command: QuestionKeyCommand) => void>();
    render(
      <>
        <Keys onCommand={onCommand} />
        <VoidConfirm reason="It was cancelled" onConfirm={noop} onCancel={noop} />
      </>,
    );
    await screen.findByRole('alertdialog', { name: 'Void this transaction?' });
    await press('1');
    await press('2');
    expect(onCommand).not.toHaveBeenCalled();
  });
});
