/**
 * The descriptor scrubber (docs/ai.md §4): what a bank or merchant wrote, made safe to send. Any
 * masked number (`****1234`, `XXXX-XXXX-1234`), any number of 7 digits or more printed in groups (a
 * phone, or a card number split by spaces, dots, slashes, underscores or dashes) and any run of five
 * or more digits becomes `#`, whatever script the digits are in; everything else stays as written,
 * Sinhala and Tamil included.
 * Pure and total. Names and remembered facts go through the same rules (scrubText): a number a
 * person typed into a name still never leaves Nett.
 */
import { oneLine, plainText } from './text.ts';

/** The longest descriptor sent: bank descriptors are short, and the window sends up to 31 of them. */
export const MAX_DESCRIPTOR = 120;

/** Mask characters banks print in place of digits. */
const MASK = String.raw`[*•xX]`;

/**
 * What separates the groups of a number, as banks and merchants print them: a space, a dot, a
 * slash, an underscore or a dash ('4111 1111', '4111.1111', '4111/1111', '4111_1111', '4111-1111').
 */
const SEP = String.raw`[\s./_-]`;

/**
 * A digit in any script (`\p{Nd}`): ASCII, Sinhala lith, Tamil, full-width and every other decimal
 * digit Unicode knows, so a number written in another script is scrubbed like any other.
 */
const DIGIT = String.raw`\p{Nd}`;

/**
 * A masked number: two or more mask characters next to digits, either way round, with optional
 * separators between groups ('****1234', '1234 **** 5678', 'XXXX-XXXX-XXXX-1234', '4111.XXXX.1111'),
 * or a run of four or more mask stars or bullets on their own. Letters X alone (a name like 'XXL')
 * stay.
 */
const MASKED = new RegExp(
  `(?:${MASK}{2,}${SEP}?)+${DIGIT}+(?:${SEP}?(?:${MASK}{2,}|${DIGIT}+))*|${DIGIT}+(?:${SEP}?${MASK}{2,})+(?:${SEP}?${DIGIT}+)?|[*•]{4,}`,
  'gu',
);

/**
 * A grouped number: an optional + or bracket, then 7 digits or more with separators or brackets
 * between them. Phone numbers, and card or account numbers printed in groups ('4111/1111/1111/1111').
 */
const GROUPED = new RegExp(String.raw`\+?\(?${DIGIT}(?:[\s()./_-]*${DIGIT}){6,}`, 'gu');

/** Five or more digits in a row, in any script: account numbers, references, card numbers. */
const DIGIT_RUN = new RegExp(`${DIGIT}{5,}`, 'gu');

/** Neighbouring marks merged: '# - #' is one '#'. */
const MARKS = new RegExp(`#(?:${SEP}*#)+`, 'gu');

/** Any text as the model may see it, at most `maxLength` characters. */
export function scrubText(text: string, maxLength: number): string {
  const scrubbed = oneLine(text)
    .replaceAll(MASKED, '#')
    .replaceAll(GROUPED, '#')
    .replaceAll(DIGIT_RUN, '#')
    .replaceAll(MARKS, '#');
  return plainText(scrubbed, maxLength);
}

/** A descriptor as the model may see it. */
export function scrubDescriptor(text: string): string {
  return scrubText(text, MAX_DESCRIPTOR);
}

/** The words of a person's own name worth scrubbing: 3 letters or more, each once, lower case. */
export function nameTokens(name: string | null): string[] {
  if (name === null) return [];
  const words = name.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
  return [...new Set(words)];
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
}

/**
 * A descriptor without the owner's own name (best effort, docs/ai.md §4.3): each of the name's words
 * of 3 letters or more becomes `#` where it stands as a whole word, whatever its case. A bank that
 * prints the account holder's name in a form of its own (initials, a shortened name) is not caught.
 */
export function withoutName(text: string, tokens: readonly string[]): string {
  if (tokens.length === 0) return text;
  const words = tokens.map((t) => escapeRegExp(t)).join('|');
  const name = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${words})(?![\p{L}\p{N}])`, 'giu');
  return text.replaceAll(name, '#').replaceAll(MARKS, '#');
}
