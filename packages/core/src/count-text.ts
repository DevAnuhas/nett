/**
 * Counts of things in words: "1,204 transactions", "4 questions, 3 rules". Start over says this
 * under each line of what it deletes, on the web and in the app. Pure.
 */
import { groupThousands } from './money.ts';

/** A thing a person counts, in both numbers: { one: 'person', many: 'people' }. */
export interface Noun {
  one: string;
  many: string;
}

export interface Counted {
  noun: Noun;
  /** How many: a whole number, 0 or more. */
  n: number;
}

/**
 * The counts in their order, joined with ", ". Things there are none of are left out; null when
 * there is nothing at all. Thousands are grouped as money is (groupThousands). A count that is not
 * a whole number from 0 up is a bug in the caller: RangeError.
 */
export function countText(items: readonly Counted[]): string | null {
  for (const { n } of items) {
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`not a count: ${n}`);
  }
  const said = items
    .filter(({ n }) => n > 0)
    .map(({ noun, n }) => `${groupThousands(String(n))} ${n === 1 ? noun.one : noun.many}`);
  return said.length === 0 ? null : said.join(', ');
}
