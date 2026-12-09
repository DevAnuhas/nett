/**
 * Whether the person is in the middle of something a notice must not interrupt: an open sheet,
 * confirmation, picker or menu, or typing in a field. A notice that opens on its own waits rather
 * than take focus from them (it would close their picker or sheet, and lose their place).
 */
import { isEditableTarget } from '@/lib/questions/keys';

/** What renders only while open: Nett's sheets and confirmations, its pickers' lists, menus. */
const OPEN_OVERLAY = '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]';

export function personIsBusy(doc: Document): boolean {
  return doc.querySelector(OPEN_OVERLAY) !== null || isEditableTarget(doc.activeElement);
}
