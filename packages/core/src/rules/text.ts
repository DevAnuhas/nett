/**
 * Text keys for matching descriptions, merchants and patterns. Everything compares on upper-case
 * alphanumeric tokens so punctuation, spacing and case never decide a match.
 */

/** Stored pattern form: upper-case, single spaces, trimmed (what nett.rules.pattern holds). */
export function normalizePattern(value: string): string {
  return value.trim().toUpperCase().replaceAll(/\s+/gu, ' ');
}

/** Comparison key: upper-case alphanumeric tokens separated by single spaces. */
export function textKey(value: string): string {
  return value
    .toUpperCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Description with the parts that change every time removed: any token containing a digit
 * (amounts, dates, references, account numbers, terminal ids) and punctuation.
 * 'IB CEFT CHGS K PERERA 03/11/26' -> 'IB CEFT CHGS K PERERA'.
 */
export function stripVolatile(value: string): string {
  return textKey(value)
    .split(' ')
    .filter((token) => token.length > 0 && !/\p{N}/u.test(token))
    .join(' ');
}

/** Number of letters in a string (to refuse patterns that would match almost anything). */
export function letterCount(value: string): number {
  return value.match(/\p{L}/gu)?.length ?? 0;
}

function bigrams(value: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < value.length - 1; i += 1) {
    const gram = value.slice(i, i + 2);
    out.set(gram, (out.get(gram) ?? 0) + 1);
  }
  return out;
}

function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  for (const [gram, count] of ga) overlap += Math.min(count, gb.get(gram) ?? 0);
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

/** Containment of a reasonably long name in the other (bank truncation, glued prefixes). */
const CONTAINMENT_MIN_CHARS = 6;
const CONTAINMENT_SCORE = 0.9;

/**
 * Similarity of two merchant names / descriptions in [0, 1]. Character-bigram Dice on the compact
 * keys, raised to 0.9 when one compact key (>= 6 chars) is contained in the other, which covers
 * Sampath's truncated names and statement prefixes like 'PURCHASE '. Symmetric.
 */
export function merchantSimilarity(a: string, b: string): number {
  const ca = textKey(a).replaceAll(' ', '');
  const cb = textKey(b).replaceAll(' ', '');
  if (ca.length === 0 || cb.length === 0) return 0;
  if (ca === cb) return 1;
  const [short, long] = ca.length <= cb.length ? [ca, cb] : [cb, ca];
  const contained = short.length >= CONTAINMENT_MIN_CHARS && long.includes(short);
  return Math.max(dice(ca, cb), contained ? CONTAINMENT_SCORE : 0);
}
