/**
 * The typed confirmation the gravest actions ask for ("Type delete my account to confirm"), and the
 * one rule for it: the web's ConfirmSheet enables its button by it, and the server refuses by it, so
 * a screen that sends the wrong text is refused, never trusted. Case and spacing are forgiven, since
 * phone keyboards capitalise the first letter and add a trailing space after autocomplete; the words
 * themselves must match.
 *
 * Pure and dependency-free, so it can move to `@nett/core` with the other typed phrases (Start over's
 * lives in the web and in the app API for now).
 */

/** What the person types to delete their account (D-107). */
export const DELETE_ACCOUNT_PHRASE = 'delete my account';

function normalise(text: string): string {
  return text.trim().replaceAll(/\s+/gu, ' ').toLocaleLowerCase('en');
}

/** Whether `typed` confirms `phrase`. An empty phrase is never confirmed. */
export function matchesTypedPhrase(typed: string, phrase: string): boolean {
  const wanted = normalise(phrase);
  return wanted !== '' && normalise(typed) === wanted;
}

/** Whether what was sent confirms deleting the account. Anything but text is refused. */
export function isDeleteAccountConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && matchesTypedPhrase(typed, DELETE_ACCOUNT_PHRASE);
}
