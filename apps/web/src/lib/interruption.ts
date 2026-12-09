/**
 * Whether the person is in the middle of something that must not be interrupted: an open sheet,
 * confirmation, picker or menu, or typing in a field. What opens on its own (the AI notice) or from
 * a shortcut (fast add's N) waits rather than take focus from them: it would close their picker or
 * sheet, or open over a confirmation, and lose their place.
 */
import { isEditableTarget } from '@/lib/editable';

/**
 * What is on the page only while it is open: a sheet or dialog, a confirmation, a menu, and a
 * picker's list (Nett renders a listbox only inside an open picker: ChoiceList in its popover or
 * sheet, and cmdk's CommandList inside the place picker's sheet). A sheet, dialog or menu on its way
 * out (Radix's exit animation, `data-state="closed"`) no longer counts; a listbox inside a closing
 * popover or sheet carries no state of its own and still counts for the length of its close (100 ms
 * for the popover, 0.5 s for the phone sheet), which errs on the safe side: nothing opens over it.
 */
const OPEN_OVERLAY =
  ':is([role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]):not([data-state="closed"])';

/** An open sheet, confirmation, picker or menu. */
export function overlayIsOpen(doc: Document): boolean {
  return doc.querySelector(OPEN_OVERLAY) !== null;
}

export function personIsBusy(doc: Document): boolean {
  return overlayIsOpen(doc) || isEditableTarget(doc.activeElement);
}
