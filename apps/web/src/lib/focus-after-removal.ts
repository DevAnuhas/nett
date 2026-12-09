/**
 * Where focus goes when an action removes what it was started from (the owner's rule, D-115): the
 * next item in the list, else the section's heading. Work it out before the item leaves, while
 * "next" is still the item after it, and hand it to the ConfirmSheet (D-113: `onConfirm` settles
 * with it). Headings it may return carry tabIndex -1 (SectionHeader `focusable`).
 */

/** What can take focus in a list item: its controls, in reading order. */
const CONTROL = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The heading that names the nearest section around `element` (its `aria-labelledby`), else the
 * page's own heading. Null for an element no longer on the page.
 */
export function sectionHeading(element: Element): HTMLElement | null {
  if (!element.isConnected) return null;
  const section = element.closest('section[aria-labelledby]');
  const id = section?.getAttribute('aria-labelledby') ?? null;
  const named = id === null ? null : document.querySelector<HTMLElement>(`[id="${id}"]`);
  return named ?? document.querySelector<HTMLElement>('h1');
}

/**
 * The first control of the next list item after the one holding `opener` (an item with nothing to
 * focus is passed over), else the section's heading.
 */
export function focusAfterRemoval(opener: Element): HTMLElement | null {
  let next = opener.closest('li')?.nextElementSibling ?? null;
  while (next !== null) {
    const control = next.querySelector<HTMLElement>(CONTROL);
    if (control !== null) return control;
    next = next.nextElementSibling;
  }
  return sectionHeading(opener);
}

/**
 * As focusAfterRemoval, for a list whose section is drawn only while it has items (Questions'
 * possible recurring charges): when the item leaving is the list's only one, the section and its
 * heading leave with it, so focus goes to the page's own heading.
 */
export function focusAfterRemovalFromTransientList(opener: Element): HTMLElement | null {
  if (!opener.isConnected) return null;
  const items = opener.closest('li')?.parentElement?.children.length ?? 0;
  return items > 1 ? focusAfterRemoval(opener) : document.querySelector<HTMLElement>('h1');
}
