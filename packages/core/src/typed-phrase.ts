/**
 * Typed confirmations, the gravest actions' guard ("Type start over to confirm", "Type delete my
 * account to confirm"): one rule for the web's ConfirmSheet, which enables its button by it, and
 * for every server that refuses by it (the web's actions, the use-cases, the app API), so a screen
 * that sends the wrong text is refused, never trusted. Case and spacing are forgiven, since phone
 * keyboards capitalise the first letter and add a trailing space after autocomplete; the words
 * themselves must match. Pure.
 */

/** What the person types to confirm Start over (the owner's words, D-057). */
export const START_OVER_PHRASE = 'start over';

/** What the person types to delete their account (D-107). */
export const DELETE_ACCOUNT_PHRASE = 'delete my account';

function normalise(text: string): string {
  return text.trim().replaceAll(/\s+/gu, ' ').toLocaleLowerCase('en');
}

/** Whether `typed` confirms `phrase`. An empty phrase never matches, so typing nothing confirms nothing. */
export function matchesTypedPhrase(typed: string, phrase: string): boolean {
  const wanted = normalise(phrase);
  return wanted !== '' && normalise(typed) === wanted;
}

/** Whether a value sent to a server confirms Start over: only a string that matches the phrase. */
export function isStartOverConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && matchesTypedPhrase(typed, START_OVER_PHRASE);
}

/** Whether what was sent confirms deleting the account. Anything but text is refused. */
export function isDeleteAccountConfirmation(typed: unknown): boolean {
  return typeof typed === 'string' && matchesTypedPhrase(typed, DELETE_ACCOUNT_PHRASE);
}
