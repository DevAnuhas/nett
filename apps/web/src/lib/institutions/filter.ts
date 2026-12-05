/**
 * The bank picker's search and labels (UI run 5). Pure and client-safe: the options arrive as plain
 * data from the server (institutionOptions), so the parser registry never ships to the browser.
 */
import type { Institution, InstitutionSupport } from '@nett/core/institutions.ts';

/** One picker row: the registry entry plus what Nett can read for it. */
export interface InstitutionOption extends Institution {
  support: InstitutionSupport;
}

export const SUPPORT_LABEL: Readonly<Record<InstitutionSupport, string>> = {
  sms_and_statements: 'SMS + statements',
  statements: 'Statements',
  manual: 'Manual',
};

/** Lower case, no accents or apostrophes, "&" read as "and", words split at anything else. */
function words(text: string): string[] {
  return text
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/['’]/gu, '')
    .replaceAll('&', ' and ')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
}

function haystack(o: InstitutionOption): string[] {
  return [...words(o.name), ...words(o.shortCode), ...o.aliases.flatMap((a) => words(a))];
}

/** 0: the short code exactly; 1: the name starts with the query; 2: any other match. */
function rank(o: InstitutionOption, query: readonly string[]): number {
  if (words(o.shortCode).join(' ') === query.join(' ')) return 0;
  const name = words(o.name);
  return query.every((w, i) => name[i]?.startsWith(w) === true) ? 1 : 2;
}

/**
 * The options every typed word starts a word of (name, short code or alias), best first: an exact
 * short code, then names that begin with the query, then the rest, each in registry order.
 */
export function filterInstitutions(
  options: readonly InstitutionOption[],
  query: string,
): InstitutionOption[] {
  const typed = words(query);
  if (typed.length === 0) return [...options];
  return options
    .filter((o) => {
      const hay = haystack(o);
      return typed.every((w) => hay.some((h) => h.startsWith(w)));
    })
    .map((o, index) => ({ o, index, rank: rank(o, typed) }))
    .toSorted((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ o }) => o);
}

const MINOR_WORDS: ReadonlySet<string> = new Set(['of', 'the', 'and', '&']);

/** The tile text when there is no logo: a short code up to 4 letters, else the name's initials. */
export function monogram(o: Pick<InstitutionOption, 'name' | 'shortCode'>): string {
  if (o.shortCode.length <= 4) return o.shortCode;
  const initials = o.name
    .split(/\s+/u)
    .filter((w) => w !== '' && !MINOR_WORDS.has(w.toLowerCase()))
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return initials.length >= 2 ? initials.slice(0, 4) : o.shortCode.slice(0, 2);
}
