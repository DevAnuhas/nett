/**
 * Typed confirmations ("Type start over to confirm"): one rule for the web's ConfirmSheet, the web's
 * Start over action and the app API's Start over, so the screen and both servers always agree.
 * Case and spacing are forgiven, since phone keyboards capitalise the first letter and add a
 * trailing space after autocomplete; the words themselves must match. Pure.
 */

/** What the person types to confirm Start over (the owner's words, D-057). */
export const START_OVER_PHRASE = 'start over';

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
