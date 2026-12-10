/**
 * Digits in any script, and where a one-time code could be: shared by the bound-sender filter
 * (formats/sms-filter.ts, D-132) and the plug-ins that read a bank's alert whole (D-139).
 */

const ANY_DIGIT = /\p{Nd}/gu;
const ONE_DIGIT = /^\p{Nd}$/u;
const ASCII_DIGIT = /^\d$/u;
const DIGIT = /\d/gu;
/** How far back a digit's block may start: the longest run of touching digit blocks is short. */
const DIGIT_RUN_LIMIT = 60;
const MIN_CODE = 4;
const MAX_CODE = 8;
/**
 * Digit groups joined by a space or a mark ('482 913', '48-29-13', '482.913', '48/29/13',
 * '48:29:13', '482,913', '48_29_13', '48*29*13').
 */
const GROUPED_DIGITS = /\d+(?:[ .\-/:,_*]\d+)*/gu;
const GROUP_MARK = /[ .\-/:,_*]/u;

/** A digit's value in any script: how far it sits from its block's zero (touching blocks too). */
function digitValue(digit: string): number {
  const at = digit.codePointAt(0) ?? 0;
  let before = 0;
  while (before < DIGIT_RUN_LIMIT && ONE_DIGIT.test(String.fromCodePoint(at - before - 1))) before += 1;
  return before % 10;
}

/** The text with every digit in ASCII: '١٤-١١-٢٠٢٦' reads '14-11-2026'. After NFKC. */
export function asciiDigits(text: string): string {
  return text.replaceAll(ANY_DIGIT, (digit) => (ASCII_DIGIT.test(digit) ? digit : String(digitValue(digit))));
}

/** How many ASCII digits a word holds. */
export function digitsIn(word: string): number {
  return word.match(DIGIT)?.length ?? 0;
}

/** As many digits as a one-time code has: 4 to 8. */
export function isCodeLength(digits: number): boolean {
  return digits >= MIN_CODE && digits <= MAX_CODE;
}

/**
 * Whether a name or a note holds a number a code could be, with no exception: 4 to 8 digits in any
 * script, alone or in groups joined by a space or a mark ('482 913', '48-29-13', '48/29/13', '482,913'),
 * in all or in one group. Where no number belongs (a merchant, a location, a transfer note), a date
 * or a reference is no reason to read past one.
 */
export function holdsCodeRun(text: string): boolean {
  return [...asciiDigits(text.normalize('NFKC')).matchAll(GROUPED_DIGITS)].some(
    ([run]) =>
      isCodeLength(digitsIn(run)) || run.split(GROUP_MARK).some((group) => isCodeLength(group.length)),
  );
}
