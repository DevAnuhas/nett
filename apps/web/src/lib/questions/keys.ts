/** Desktop keyboard shortcuts for the question stack: 1-4, Enter, arrows, S. Pure mapping. */

export interface KeyInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  /** Focus is in a text field, select or contenteditable: never steal keystrokes. */
  editable: boolean;
}

export type QuestionKeyCommand =
  | { type: 'choose'; index: number } // answer with this option now
  | { type: 'confirm' } // answer with the selected option (best guess by default)
  | { type: 'select'; delta: -1 | 1 } // move the selection
  | { type: 'go'; direction: -1 | 1 } // previous / next card
  | { type: 'skip' };

export const MAX_NUMBERED_OPTIONS = 4;

/** How many of a card's choices answer to a number key (1..n). "Something else" never does. */
export function numberedOptions(optionCount: number): number {
  return Math.min(Math.max(0, optionCount), MAX_NUMBERED_OPTIONS);
}

export function questionKeyCommand(input: KeyInput, optionCount: number): QuestionKeyCommand | null {
  if (input.editable || input.metaKey || input.ctrlKey || input.altKey) return null;
  const { key } = input;
  if (/^[1-9]$/u.test(key)) {
    const index = Number(key) - 1;
    return index < numberedOptions(optionCount) ? { type: 'choose', index } : null;
  }
  switch (key) {
    case 'Enter': {
      return { type: 'confirm' };
    }
    case 'ArrowRight': {
      return { type: 'go', direction: 1 };
    }
    case 'ArrowLeft': {
      return { type: 'go', direction: -1 };
    }
    case 'ArrowDown': {
      return { type: 'select', delta: 1 };
    }
    case 'ArrowUp': {
      return { type: 'select', delta: -1 };
    }
    case 's':
    case 'S': {
      return { type: 'skip' };
    }
    default: {
      return null;
    }
  }
}

/** True when keyboard events from this element should be left alone. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}
