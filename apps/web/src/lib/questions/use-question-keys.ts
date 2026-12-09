'use client';
import { useEffect } from 'react';
import { isEditableTarget } from '@/lib/editable';
import { questionKeyCommand } from './keys';
import type { QuestionKeyCommand } from './keys';

/** Listens for the question shortcuts while `enabled`; leaves typing, menus and dialogs alone. */
export function useQuestionKeys(
  enabled: boolean,
  optionCount: number,
  onCommand: (command: QuestionKeyCommand) => void,
) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      const { target } = event;
      if (
        target instanceof Element &&
        target.closest('[role="dialog"],[role="menu"],[role="listbox"]') !== null
      ) {
        return;
      }
      const command = questionKeyCommand(
        {
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          editable: isEditableTarget(target),
        },
        optionCount,
      );
      if (command === null) return;
      // Enter on a focused button already activates it; let the browser do that.
      if (command.type === 'confirm' && target instanceof HTMLButtonElement) return;
      event.preventDefault();
      onCommand(command);
    }
    if (enabled) document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled, onCommand, optionCount]);
}
