/**
 * Fast add's shortcut: N (or n) opens it from anywhere, but never while the person types, with a
 * modifier held, or over what they have open: a sheet, a confirmation, a picker or a menu (the
 * same rule that keeps the AI notice from interrupting). Pure but for reading the page.
 */
import { isEditableTarget } from '@/lib/editable';
import { overlayIsOpen } from '@/lib/interruption';

export function opensFastAdd(event: KeyboardEvent, doc: Document): boolean {
  if (event.key !== 'n' && event.key !== 'N') return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return false;
  return !isEditableTarget(event.target) && !overlayIsOpen(doc);
}
