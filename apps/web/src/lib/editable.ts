/** Where the person is typing: keys pressed there are theirs, and nothing should interrupt them. */

/** Inputs that take no typing: a key pressed on them is not text. */
const NOT_TYPED = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'image',
  'color',
  'file',
  'hidden',
]);

/** True for a text field, a text area or content the person edits: keyboard events there are left alone. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) return !NOT_TYPED.has(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}
