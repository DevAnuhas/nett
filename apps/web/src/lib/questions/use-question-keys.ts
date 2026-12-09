'use client';
import { useEffect } from 'react';
import { isEditableTarget } from '@/lib/editable';
import { overlayIsOpen } from '@/lib/interruption';
import { questionKeyCommand } from './keys';
import type { QuestionKeyCommand } from './keys';

/**
 * Listens for the question shortcuts while `enabled`; leaves typing alone, and does nothing while
 * anything is open over the card (a sheet, a confirmation such as "Void this transaction?", a picker
 * or a menu: the rule the AI notice and fast add share).
 */
export function useQuestionKeys(
  enabled: boolean,
  optionCount: number,
  onCommand: (command: QuestionKeyCommand) => void,
) {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      if (overlayIsOpen(document)) return;
      const { target } = event;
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
