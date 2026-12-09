/**
 * What a bank message's own words say before anything is stored or learned (D-132): whether money
 * moved, the money figures it prints, and, for a sender the person bound, whether it is a code or a
 * security message, dropped unstored.
 *
 * `isOtp` (the phone's filter, unchanged) is the floor on every route. A bound sender's filter is
 * stricter, and reads past a bank's do-not-share warning only on an alert of money that moved with
 * no number standing alone where a code would be.
 */
import { isKnownCurrency } from '../money.ts';
import { isOtp, withoutCodeFooters } from '../parsers/otp.ts';
import { cleanText } from '../parsers/shared/text.ts';
import { isDateName } from './sample.ts';

/** Words that say money went out: the direction a wording is proven by. */
export const OUT_WORDS =
  /\b(?:debited|purchase[ds]?|spent|used|withdrawn|withdrawals?|withdrew|paid|payment|sent|charged|transfer(?:red)?\s+to)\b/iu;
/** Words that say money came in. */
export const IN_WORDS =
  /\b(?:credited|credit\s+for|received|deposit(?:ed)?|refund(?:ed)?|transfer(?:red)?\s+from)\b/iu;
/** Words that name a cash withdrawal: only a wording that prints one is a withdrawal. */
export const WITHDRAWAL_WORDS = /\b(?:atm|cash|withdrawn|withdrawals?|withdrew)\b/iu;

// ------------------------------------------------------------------------------------------
// Money figures
// ------------------------------------------------------------------------------------------

const NUMBER = String.raw`\d[\d,]*(?:\.\d+)?`;
/** A currency word, then a number: 'LKR 2,500.00', 'Rs.500', 'LKR2500', '$12.00'. */
const CURRENCY_FIRST = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?<word>rs\.?|[a-z]{3}|[$€£₹])\s?${NUMBER}`,
  'giu',
);
/** A number, then a currency code: '500.00 LKR', '5000 LKR', '1,25,000.00 LKR'. */
const NUMBER_FIRST = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])(?<number>${NUMBER})\s?(?<word>[a-z]{3})(?![\p{L}\p{N}])`,
  'giu',
);
/** A run of digits with no cents or groups: before a currency code it may be the code itself. */
const BARE_RUN = /^\d+$/u;
const CURRENCY_MARK = /^(?:rs\.?|[$€£₹])$/iu;

function isCurrencyWord(word: string): boolean {
  return CURRENCY_MARK.test(word) || isKnownCurrency(word.toUpperCase());
}

/** Where a figure is printed: [start, end) in the text. */
export interface Figure {
  start: number;
  end: number;
}

/** The figures in a text; `bareBeforeCode` false leaves '000000 CAD' out (the code check). */
function figuresIn(text: string, opts: { bareBeforeCode: boolean }): Figure[] {
  const found: Figure[] = [];
  for (const m of text.matchAll(CURRENCY_FIRST)) {
    if (isCurrencyWord(m.groups?.word ?? '')) found.push({ start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(NUMBER_FIRST)) {
    const bare = BARE_RUN.test(m.groups?.number ?? '');
    if (isCurrencyWord(m.groups?.word ?? '') && (opts.bareBeforeCode || !bare)) {
      found.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  const figures: Figure[] = [];
  for (const figure of found.toSorted((a, b) => a.start - b.start)) {
    // 'LKR 500 USD' reads both ways: one figure.
    const last = figures.at(-1);
    if (last === undefined || figure.start >= last.end) figures.push(figure);
  }
  return figures;
}

/**
 * Every number printed beside a currency word, left to right, each once: an amount, a balance, a
 * fee ('LKR 2,500.00', 'Rs.500', '5000 LKR'). A word that only looks like a code ('PIN 1234', 'for
 * 5000') is not a currency.
 */
export function moneyFigures(text: string): Figure[] {
  return figuresIn(text, { bareBeforeCode: true });
}

/** Money that moved: a figure printed with its currency, and words that say it went out or came in. */
export function readsAsMoneyMoved(text: string): boolean {
  return moneyFigures(text).length > 0 && (OUT_WORDS.test(text) || IN_WORDS.test(text));
}

// ------------------------------------------------------------------------------------------
// A number standing alone where a code would be
// ------------------------------------------------------------------------------------------

/** Brackets, quotes and sentence punctuation around a word, read past to see the word itself. */
const AROUND = /^[(["'“‘]+|[)\]"'”’.,;:!?]+$/gu;
/** A digit in any script ('0', '௦', '٠'); full-width, superscript and circled digits are ASCII after NFKC. */
const DIGIT = /\p{Nd}/gu;
const DIGITS_ONLY = /^\p{Nd}+$/u;
/** One mask group: 'XXXX', '****', '#', '••', or two dots or more ('...0001'). */
const MASK = String.raw`(?:[Xx*#•]+|\.{2,})`;
/** A card or account glued to its mask, in groups or not: 'XXXX0001', '#4321', 'XXXX-XXXX-XXXX-1234'. */
const MASKED = new RegExp(String.raw`^(?:${MASK}[-.]?)+\p{Nd}+$`, 'u');
/** A mask alone, its digits a space after it: '****', 'XXXX-XXXX-XXXX'. */
const MASK_ONLY = new RegExp(String.raw`^${MASK}(?:[-.]${MASK})*[-.]?$`, 'u');
/** An account or card glued to its label: 'A/C:XXXX0001', 'AC#0001', 'Card:1234'. */
const LABELLED = new RegExp(
  String.raw`^(?:a\/?c|acc(?:t|ount)?|card)(?:no)?[:#.-]*(?:${MASK}[-.]?)*\p{Nd}+$`,
  'iu',
);
/** A label the number after it belongs to: an account, a card ('ending') or a reference. */
const LABEL =
  /^(?:a\/?c|acc(?:t|ount)?|card|ending|ref(?:erence)?|no|number|txn|trx|tran|trace|rrn|id)[.:#]*$/iu;
/** Digits joined by a date's, a time's or a number's own marks: '14/11', '10:15', '1,250'. */
const NUMBERISH = /\p{Nd}[/:.,]\p{Nd}/u;
/** Three numbers in one word, as a date prints them: '14-11-2026', '2026-11-14', '14/11/26'. */
const THREE_PARTS = /^(?<a>\d{1,4})[-/.](?<b>\d{1,2})[-/.](?<c>\d{2,4})$/u;
const MAX_MONTH = 12;
const MAX_DAY = 31;
const YEAR_DIGITS = 4;
/** A date with its month named in the middle: '14-Nov-2026', '14NOV26'. */
const NAMED_DATE = /^\p{Nd}{1,2}[-/.]?(?<month>\p{L}{3,9})[-/.]?\p{Nd}{2,4}$/u;
const YEAR = /^(?:19|20)\d{2}$/u;
const SPACES = /\s+/u;
const MIN_CODE = 4;
const MAX_CODE = 8;
const DATE_GROUPS = 3;

/** The text with its money figures blanked, so their digits are never taken for a code. */
function withoutFigures(text: string): string {
  let out = text;
  for (const f of figuresIn(text, { bareBeforeCode: false })) {
    out = `${out.slice(0, f.start)}${' '.repeat(f.end - f.start)}${out.slice(f.end)}`;
  }
  return out;
}

function digitsIn(word: string): number {
  return word.match(DIGIT)?.length ?? 0;
}

function isCodeLength(digits: number): boolean {
  return digits >= MIN_CODE && digits <= MAX_CODE;
}

function inRange(part: string, max: number): boolean {
  const n = Number(part);
  return n >= 1 && n <= max;
}

/**
 * Three numbers that make a date: a year first, then a month and a day ('2026-11-14'); else a day
 * and a month either way round ('14-11-2026', '11/14/2026'), then a year of 2 or 4 digits. Never
 * '12-34-56' or '00 00 00'.
 */
function isDateParts(parts: readonly string[]): boolean {
  const [a = '', b = '', c = ''] = parts;
  if (parts.length !== DATE_GROUPS) return false;
  if (a.length === YEAR_DIGITS) return c.length <= 2 && inRange(b, MAX_MONTH) && inRange(c, MAX_DAY);
  if (a.length > 2 || b.length > 2 || (c.length !== 2 && c.length !== YEAR_DIGITS)) return false;
  return (inRange(a, MAX_DAY) && inRange(b, MAX_MONTH)) || (inRange(a, MAX_MONTH) && inRange(b, MAX_DAY));
}

/** A date in one word: three numbers that make one, or a month named in the middle ('14NOV26'). */
function isDateWord(word: string): boolean {
  const parts = THREE_PARTS.exec(word)?.groups;
  if (parts !== undefined) return isDateParts([parts.a ?? '', parts.b ?? '', parts.c ?? '']);
  const month = NAMED_DATE.exec(word)?.groups?.month;
  return month !== undefined && isDateName(month);
}

/** The number after this word is the account, card or reference it names: 'A/C 0001', '**** 0001'. */
function namesItsNumber(before: string): boolean {
  return LABEL.test(before) || MASK_ONLY.test(before);
}

/** One word with 4 to 8 digits in any script, counted across letters and dashes: 'G-000000', '000-000'. */
function isCodeWord(word: string, before: string): boolean {
  if (!isCodeLength(digitsIn(word))) return false;
  // Three numbers are a date only when they make one: '12-34-56' is a code, whatever joins them.
  if (THREE_PARTS.test(word)) return !isDateWord(word) && !namesItsNumber(before);
  if (MASKED.test(word) || LABELLED.test(word) || NUMBERISH.test(word) || isDateWord(word)) return false;
  if (YEAR.test(word) && isDateName(before)) return false;
  return !namesItsNumber(before);
}

/**
 * Digit groups a space apart, as one number: a code when they hold 4 to 8 digits in all, or one
 * group does ('000 000'); never a date in groups ('14 11 26'). A label or mask names only the first
 * group after it: in 'Card 1234 000000' the rest is judged on its own. A phone number in groups
 * ('011 2 303 050') holds more and is none.
 */
function isCodeRun(run: readonly string[], before: string): boolean {
  const [first, ...rest] = run;
  if (first === undefined) return false;
  if (namesItsNumber(before)) return rest.length > 0 && isCodeRun(rest, first);
  if (rest.length === 0) return isCodeWord(first, before);
  if (isDateParts(run)) return false;
  let digits = 0;
  for (const group of run) digits += digitsIn(group);
  return isCodeLength(digits) || run.some((group) => isCodeLength(digitsIn(group)));
}

/**
 * A code standing outside the money figures, where a bound sender's alert must print none (the
 * loose-code check, D-132): 4 to 8 digits in any script, in one word ('000000', '(000000)',
 * 'G-000000', '000-000', '12-34-56') or in groups a space apart ('000 000'). Not a card or account
 * glued to its mask or label ('XXXX0001', 'XXXX-XXXX-XXXX-1234', 'A/C:XXXX0001'); not the one
 * number right after a label (`LABEL`: A/C, AC, ACC, ACCT, account, card, ending, ref, reference,
 * no, number, txn, trx, tran, trace, RRN, ID) or a mask ('A/C 0001', 'Ref 000111', '**** 0001'),
 * though a second number after it is judged on its own ('Card 1234 000000'); not a date by its
 * day and month ('14-Nov-2026', '2026-11-14', '14NOV26', '14 11 26'), a time or a number with its
 * own marks ('10:15', '1,250'), or a year after its month ('Nov 2026'). Words that ask for the
 * number ('Use ID 000000 to approve') make it a code all the same (`CODE_ASKS`, checked beside
 * this). Read as codes, and counted: a reference glued to its letters ('FT1234ABC',
 * 'TXN12345678') and a phone number of 4 to 8 digits.
 */
export function hasLooseCode(text: string): boolean {
  const words = withoutFigures(text.normalize('NFKC'))
    .split(SPACES)
    .map((word) => word.replaceAll(AROUND, ''));
  let run: string[] = [];
  let runBefore = '';
  // A word after the last ends the last run of digit groups.
  for (const [i, word] of [...words, ''].entries()) {
    const before = words[i - 1] ?? '';
    if (DIGITS_ONLY.test(word)) {
      if (run.length === 0) runBefore = before;
      run.push(word);
    } else {
      if (run.length > 0 && isCodeRun(run, runBefore)) return true;
      run = [];
      if (isCodeWord(word, before)) return true;
    }
  }
  return false;
}

// ------------------------------------------------------------------------------------------
// A bound sender's filter
// ------------------------------------------------------------------------------------------

/** Why a message is dropped unstored: a one-time code, or a message about the person's security. */
export type SmsDrop = 'otp' | 'security';

/** A message about codes, PINs, passwords, sign-ins, devices, verification or a blocked card. */
const SECURITY = [
  /\b(?:code|pin|passcode|password|passwd|tac|otp)s?\b/iu,
  /\b(?:log(?:ged)?[\s-]?in|sign(?:ed)?[\s-]?in|log[\s-]?on)\b/iu,
  /\bverif(?:y|ied|ication)\b/iu,
  /\b(?:new|unknown|unrecogni[sz]ed)\s+device\b/iu,
  /\b(?:blocked|locked|suspended|deactivated|reactivated|unblocked)\b/iu,
  /\bsecurity\b/iu,
  /\bauthori[sz]ation\b/iu,
] as const;

/**
 * Words a card alert prints that are not about the person's security: the card network's approval
 * code with its value ('Auth code 123456', 'Approval Code: A1B2C3'; never 'your auth code is …'),
 * 'PIN verified' and 'Verified by Visa'. Read past only in an alert of money that already moved
 * (`MOVED_WORDS`), and never beside words that ask for a code (`CODE_ASKS`).
 */
const ALERT_WORDS = [
  /\b(?:auth(?:ori[sz]ation)?|appr(?:oval)?)\.?\s+code\s*[:#.-]?\s*(?=[a-z]*\d)[a-z\d]{4,10}\b/giu,
  /\bpin\s+verified\b/giu,
  /\bverified\s+by\s+visa\b/giu,
] as const;

/** Money that has already moved, in the past tense: 'debited', 'spent', 'paid', 'credited'. */
const MOVED_WORDS =
  /\b(?:debited|credited|spent|paid|withdrawn|charged|used|purchased|received|deposited|refunded|transferred)\b/iu;
/**
 * Words that ask for a code, or keep one secret: a number beside them is one, in an alert or not.
 * A do-not-share instruction left once the OTP footer is read past ('Your reference 000000 — do not
 * share') says the number is a secret.
 */
const CODE_ASKS =
  /\b(?:valid|expires?|expiry|use)\b|\bto\s+(?:confirm|approve|complete|verify|authori[sz]e)\b|\b(?:to|will|shall|can|must)\s+be\b|\breceived\b[^.]{0,40}\bcodes?\b|\b(?:do\s*not|don'?t|never)\s+(?:share|disclose|reveal|give)\b/iu;
/** Where one clause ends: a sentence mark before a space or the end (a figure's own dot is none). */
const CLAUSE_END = /[.;!?](?=\s|$)/gu;

/**
 * Money that moved, said beside the money: a past-tense money word in the same clause as a figure
 * ('LKR 1,250.00 debited', 'was used for LKR 1,250.00'), never only somewhere else in the text
 * ('We received your request. … LKR 5,000.00 transfer').
 */
function movedNextToMoney(text: string): boolean {
  const ends = [...text.matchAll(CLAUSE_END)].map((m) => m.index);
  return moneyFigures(text).some((figure) => {
    const start = ends.findLast((at) => at < figure.start) ?? -1;
    const end = ends.find((at) => at >= figure.end) ?? text.length;
    return MOVED_WORDS.test(text.slice(start + 1, end));
  });
}

/** Whether a bound sender's alert words may be read past: money moved, and no code asked for. */
function readsPastAlertWords(text: string, moved: boolean): boolean {
  return moved && movedNextToMoney(text) && !CODE_ASKS.test(text);
}

/**
 * Why a bound sender's message is dropped unstored, or null to keep it (D-132):
 * - `otp`: `isOtp` drops it, as on every route, unless it is an alert of money that moved whose
 *   only code words are a do-not-share warning;
 * - `security`: such an alert with a number standing alone where a code would be, or a message
 *   about codes, passwords, sign-ins, devices, verification or a blocked card. Counted on Capture
 *   health, so a bank whose alerts trip it is never lost silently.
 */
export function boundSmsDrop(text: string): SmsDrop | null {
  const t = cleanText(text);
  const rest = withoutCodeFooters(t);
  const moved = readsAsMoneyMoved(rest);
  if (isOtp(t)) {
    if (isOtp(rest) || !moved) return 'otp';
    // The loose-code check is the backstop here, and words that ask for a number keep it a code.
    if (hasLooseCode(rest) || CODE_ASKS.test(rest)) return 'security';
  }
  let words = rest;
  if (readsPastAlertWords(rest, moved)) for (const re of ALERT_WORDS) words = words.replaceAll(re, ' ');
  return SECURITY.some((re) => re.test(words)) ? 'security' : null;
}

/**
 * A code whoever sent it, a bound sender included: dropped first, before any lookup of who sent it
 * (D-132). The rest of what `isOtp` drops is kept only from a bound sender (`boundSmsDrop`).
 */
export function isCodeForEverySender(text: string): boolean {
  return boundSmsDrop(text) === 'otp';
}

/** Never stored from a bound sender, and never learned from: a code or a security message. */
export function isSecurityText(text: string): boolean {
  return boundSmsDrop(text) !== null;
}
