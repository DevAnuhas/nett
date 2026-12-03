/**
 * The typed confirmation in a ConfirmSheet ("Type start over to confirm"). Case and spacing are
 * forgiven, since phone keyboards capitalise the first letter and add a trailing space after
 * autocomplete; the words themselves must match. Pure.
 */
function normalise(text: string): string {
  return text.trim().replaceAll(/\s+/gu, ' ').toLocaleLowerCase('en');
}

export function matchesTypedPhrase(typed: string, phrase: string): boolean {
  const wanted = normalise(phrase);
  return wanted !== '' && normalise(typed) === wanted;
}
