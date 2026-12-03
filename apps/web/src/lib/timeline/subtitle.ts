/**
 * A row's subtitle from its parts (category or counterpart, place, …), saying nothing twice
 * (design review 2): "Cash, untracked" over the Cash wallet read "Cash, untracked, Cash". Pure.
 *
 * The rule: a part is dropped when every word in it has already been said, by the title or by an
 * earlier part. A part that adds a word is kept whole, because parts are names ("ComBank Everyday",
 * "Kamal owes me") and cutting words out of a name would misname it. Words are compared after
 * Unicode normalisation and lower-casing, so case, spacing and punctuation never count as new, and
 * a plural is the same word as its singular ("Bank fees" under "Bank fee"). A missing or blank
 * part has no words, so it adds nothing either.
 */

/** Letters (with their combining marks, for Sinhala and Tamil) and digits. */
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** A plural is the same word ("fees" is "fee"); short words and double s ("bus", "class") stay. */
function singular(word: string): string {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function words(text: string): string[] {
  return (text.normalize('NFKC').toLocaleLowerCase('en').match(WORD) ?? []).map((w) => singular(w));
}

/** The parts that add something, joined with commas; null when none do (no empty line). */
export function rowSubtitle(title: string, parts: readonly (string | null)[]): string | null {
  const said = new Set(words(title));
  const kept: string[] = [];
  for (const part of parts) {
    const partWords = part === null ? [] : words(part);
    if (part === null || partWords.every((w) => said.has(w))) continue;
    kept.push(part.trim());
    for (const w of partWords) said.add(w);
  }
  return kept.length === 0 ? null : kept.join(', ');
}

/**
 * The row's place as a subtitle part: left out on that place's own timeline (?account=), whose page
 * heading is already its name, so "ComBank Everyday" is not said again under every row.
 */
export function placePart(
  account: { id: string; name: string } | null,
  scopedTo: string | null,
): string | null {
  return account === null || account.id === scopedTo ? null : account.name;
}
