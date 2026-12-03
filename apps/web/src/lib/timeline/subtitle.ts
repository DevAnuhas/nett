/**
 * A row's subtitle from its parts (category or counterpart, place, …), saying nothing twice
 * (design review 2): "Cash, untracked" over the Cash wallet read "Cash, untracked, Cash". Pure.
 *
 * The rule: a part is dropped when every word in it has already been said, by the title or by an
 * earlier part. A part that adds a word is kept whole, because parts are names ("ComBank Everyday",
 * "Kamal owes me") and cutting words out of a name would misname it. Words are compared after
 * Unicode normalisation and lower-casing, so case, spacing and punctuation never count as new. A
 * missing or blank part has no words, so it adds nothing either.
 */

/** Letters (with their combining marks, for Sinhala and Tamil) and digits. */
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

function words(text: string): string[] {
  return text.normalize('NFKC').toLocaleLowerCase('en').match(WORD) ?? [];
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
