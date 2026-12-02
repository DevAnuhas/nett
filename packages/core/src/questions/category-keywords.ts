/**
 * Common merchant words and the default category they suggest (a categorize question's best guess
 * when the merchant has no history, §6.1). Deliberately small and explicit: extend it here.
 *
 * Matching: on the merchant's upper-case word tokens (accents dropped); a keyword of several words
 * must appear as consecutive tokens ('FOOD CITY'), and a keyword never matches inside a word
 * ('MARKET' does not match 'MARKETING'; 'SUPERMARKET' has its own entry). Entries are tried in
 * order and the first group with a match wins, so the more specific groups come first (a
 * 'PHARMACY DELIVERY' is Health, not Eating out).
 *
 * Categories are named as the bootstrap creates them; a user who renamed or archived one simply
 * gets no keyword guess for it.
 */

export interface CategoryKeywords {
  /** The default category's name (matched case-insensitively against the user's categories). */
  category: string;
  /** Why the guess was made, shown as the option's hint. */
  hint: string;
  keywords: readonly string[];
}

export const CATEGORY_KEYWORDS: readonly CategoryKeywords[] = [
  {
    category: 'Subscriptions',
    hint: 'Looks like a subscription',
    keywords: ['NETFLIX', 'SPOTIFY', 'YOUTUBE', 'ICLOUD', 'GOOGLE'],
  },
  {
    category: 'Phone & internet',
    hint: 'Looks like a phone or internet bill',
    keywords: ['TELCO', 'MOBITEL', 'DIALOG', 'HUTCH', 'SLT'],
  },
  {
    category: 'Utilities',
    hint: 'Looks like a utility bill',
    keywords: ['ELECTRICITY', 'CEB', 'WATER'],
  },
  {
    category: 'Health',
    hint: 'Looks like a pharmacy or hospital',
    keywords: ['PHARMACY', 'HOSPITAL', 'CHANNEL'],
  },
  {
    category: 'Transport',
    hint: 'Looks like a ride or fuel',
    keywords: ['PICKME', 'UBER', 'FUEL', 'PETROL', 'FILLING'],
  },
  {
    category: 'Groceries',
    hint: 'Looks like a supermarket',
    keywords: ['SUPERMARKET', 'MARKET', 'FOOD CITY'],
  },
  {
    category: 'Eating out',
    hint: 'Looks like a café or restaurant',
    keywords: ['CAFE', 'RESTAURANT', 'HOTEL', 'BAKERY', 'DELIVERY', 'KFC', 'PIZZA'],
  },
];

function tokens(text: string): string[] {
  return text
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length === 0) return false;
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    if (needle.every((word, j) => haystack[i + j] === word)) return true;
  }
  return false;
}

/** The first keyword group the merchant's words match, or null. */
export function keywordCategory(
  merchant: string | null,
  table: readonly CategoryKeywords[] = CATEGORY_KEYWORDS,
): CategoryKeywords | null {
  if (merchant === null) return null;
  const words = tokens(merchant);
  return table.find((group) => group.keywords.some((k) => containsRun(words, tokens(k)))) ?? null;
}
