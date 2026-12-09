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
/** A digit in any script ('0', '௦', '٠'), read as its ASCII digit before anything else. */
const ANY_DIGIT = /\p{Nd}/gu;
const ONE_DIGIT = /^\p{Nd}$/u;
const DIGIT = /\d/gu;
const DIGITS_ONLY = /^\d+$/u;
/** One mask group: 'XXXX', '****', '#', '••', or two dots or more ('...0001'). */
const MASK = String.raw`(?:[Xx*#•]+|\.{2,})`;
/** A card or account glued to its mask, in groups or not: 'XXXX0001', '#4321', 'XXXX-XXXX-XXXX-1234'. */
const MASKED = new RegExp(String.raw`^(?:${MASK}[-.]?)+\d+$`, 'u');
/** A mask alone, its digits a space after it: '****', 'XXXX-XXXX-XXXX'. */
const MASK_ONLY = new RegExp(String.raw`^${MASK}(?:[-.]${MASK})*[-.]?$`, 'u');
/** An account or card glued to its label: 'A/C:XXXX0001', 'AC#0001', 'Card:1234'. */
const LABELLED = new RegExp(
  String.raw`^(?:a\/?c|acc(?:t|ount)?|card)(?:no)?[:#.-]*(?:${MASK}[-.]?)*\d+$`,
  'iu',
);
/** A label the number after it belongs to: an account, a card ('ending') or a reference. */
const LABEL =
  /^(?:a\/?c|acc(?:t|ount)?|card|ending|ref(?:erence)?|no|number|txn|trx|tran|trace|rrn|id)[.:#]*$/iu;
/** An account's own label: digit groups after it that match in length make one account number. */
const ACCOUNT_LABEL = /^(?:a\/?c|acc(?:t|ount)?)[.:#]*$/iu;
/** A word that ends its sentence: a label there names nothing after it, unless it is an abbreviation. */
const ENDS_SENTENCE = /[.!?][)\]"'”’]*$/u;
const ABBREVIATION = /^(?:no|ref|acct|a\/c)\.$/iu;
/** Digits joined by a date's, a time's or a number's own marks: '14/11', '10:15', '1,250'. */
const NUMBERISH = /\d[/:.,]\d/u;
/** Three numbers in one word, as a date prints them: '14-11-2026', '2026-11-14', '14/11/26'. */
const THREE_PARTS = /^(?<a>\d{1,4})[-/.](?<b>\d{1,2})[-/.](?<c>\d{2,4})$/u;
/** A time in one word with its seconds, dotted: '14.30.45'. */
const DOTTED_TIME = /^(?<h>\d{1,2})\.(?<m>\d{2})\.(?<s>\d{2})$/u;
/** A 24-hour time with no marks: '1430'. */
const HHMM = /^(?<h>[01]\d|2[0-3])(?<m>[0-5]\d)$/u;
const MAX_MONTH = 12;
const MAX_DAY = 31;
const MAX_HOUR = 23;
const MAX_MINUTE = 59;
const YEAR_DIGITS = 4;
/** A date with its month named in the middle: '14-Nov-2026', '14NOV26'. */
const NAMED_DATE = /^\d{1,2}[-/.]?(?<month>\p{L}{3,9})[-/.]?\d{2,4}$/u;
const YEAR = /^(?:19|20)\d{2}$/u;
const SPACES = /\s+/u;
const MIN_CODE = 4;
const MAX_CODE = 8;
const DATE_GROUPS = 3;

/** A word as printed, and as read past its brackets and punctuation. */
interface Word {
  raw: string;
  clean: string;
}

const NO_WORD: Word = { raw: '', clean: '' };

/** What the numbers outside the money figures are (the loose-code check, D-132). */
export interface LooseNumbers {
  /** A code standing alone, where a bound sender's alert must print none. */
  code: boolean;
  /** A 4-to-8-digit number a label or mask names ('Ref 000111'): no code, unless asked for. */
  labelled: boolean;
}

/** The value of a digit in any script: its distance from its block's zero. */
function digitValue(digit: string): number {
  const at = digit.codePointAt(0) ?? 0;
  let value = 0;
  while (value < 9 && ONE_DIGIT.test(String.fromCodePoint(at - value - 1))) value += 1;
  return value;
}

/** The text with every digit in ASCII: '١٤-١١-٢٠٢٦' reads '14-11-2026'. After NFKC. */
function asciiDigits(text: string): string {
  return text.replaceAll(ANY_DIGIT, (digit) => (DIGITS_ONLY.test(digit) ? digit : String(digitValue(digit))));
}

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

function inRange(part: string, max: number, min = 1): boolean {
  const n = Number(part);
  return n >= min && n <= max;
}

/**
 * Three numbers that make a date: a year first, then a month and a day ('2026-11-14'); else a day
 * and a month either way round ('14-11-2026', '11/14/2026'), then a year of 2 or 4 digits. Never
 * '12-34-56', '2026-13-45', '14-11-202' or '00 00 00'.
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

/** A dotted time with its hours, minutes and seconds in range: '14.30.45', never '25.61.00'. */
function isDottedTime(word: string): boolean {
  const t = DOTTED_TIME.exec(word)?.groups;
  return (
    t !== undefined &&
    inRange(t.h ?? '', MAX_HOUR, 0) &&
    inRange(t.m ?? '', MAX_MINUTE, 0) &&
    inRange(t.s ?? '', MAX_MINUTE, 0)
  );
}

/**
 * The number after this word is the account, card or reference it names: 'A/C 0001', '**** 0001'.
 * A label that ended its sentence ('…from your card. 000000') names nothing, unless it is an
 * abbreviation ('No. 000111', 'Ref. 000111', 'Acct. 000111', 'A/C. 0001').
 */
function namesItsNumber(before: Word): boolean {
  if (MASK_ONLY.test(before.clean)) return true;
  if (!LABEL.test(before.clean)) return false;
  return !ENDS_SENTENCE.test(before.raw) || ABBREVIATION.test(before.raw);
}

/** One word: a code, a number its label names, or neither. 'G-000000', '000-000' are codes. */
function judgeWord(word: string, before: Word): LooseNumbers {
  const none = { code: false, labelled: false };
  if (!isCodeLength(digitsIn(word))) return none;
  if (MASKED.test(word) || LABELLED.test(word) || isDottedTime(word)) return none;
  // Three numbers are a date only when they make one: '12-34-56' is a code, whatever joins them.
  if (THREE_PARTS.test(word)) return isDateWord(word) ? none : { code: true, labelled: false };
  if (NUMBERISH.test(word) || isDateWord(word)) return none;
  if (YEAR.test(word) && isDateName(before.clean)) return none;
  return namesItsNumber(before) ? { code: false, labelled: true } : { code: true, labelled: false };
}

function both(a: LooseNumbers, b: LooseNumbers): LooseNumbers {
  return { code: a.code || b.code, labelled: a.labelled || b.labelled };
}

/**
 * Digit groups a space apart, as one number: a code when they hold 4 to 8 digits in all, or one
 * group does ('000 000'); never a date in groups ('14 11 26'). A label or mask names only the first
 * group after it ('Card 1234 000000': the rest is judged on its own), except that equal groups
 * after an account's label are its number ('A/C 1234 5678 9012') and a 24-hour time may follow a
 * labelled number ('card ending 4321 1430'). A phone number in groups holds more and is none.
 */
function judgeRun(run: readonly string[], before: Word): LooseNumbers {
  const none = { code: false, labelled: false };
  const [first, ...rest] = run;
  if (first === undefined) return none;
  if (namesItsNumber(before)) {
    const sameLength = rest.length > 0 && rest.every((group) => group.length === first.length);
    if (sameLength && ACCOUNT_LABEL.test(before.clean)) return none;
    const named = { code: false, labelled: isCodeLength(digitsIn(first)) };
    const [next, ...more] = rest;
    if (next === undefined || (more.length === 0 && HHMM.test(next))) return named;
    return both(named, judgeRun(rest, { raw: first, clean: first }));
  }
  if (rest.length === 0) return judgeWord(first, before);
  if (isDateParts(run)) return none;
  let digits = 0;
  for (const group of run) digits += digitsIn(group);
  const code = isCodeLength(digits) || run.some((group) => isCodeLength(digitsIn(group)));
  return { code, labelled: false };
}

/**
 * The numbers outside the money figures (the loose-code check, D-132): a code is 4 to 8 digits in
 * any script, in one word ('000000', '(000000)', 'G-000000', '000-000', '12-34-56') or in groups a
 * space apart ('000 000'). Not a card or account glued to its mask or label ('XXXX0001',
 * 'XXXX-XXXX-XXXX-1234', 'A/C:XXXX0001'); not a date by its day and month ('14-Nov-2026',
 * '2026-11-14', '14NOV26', '14 11 26'), a time ('10:15', '14.30.45') or a number with its own marks
 * ('1,250'), or a year after its month ('Nov 2026'). The one number right after a label (`LABEL`)
 * or a mask is a labelled number instead ('A/C 0001', 'Ref 000111', '**** 0001'), unless the label
 * ended its sentence. Read as codes, and counted: a reference glued to its letters ('FT1234ABC')
 * and a phone number of 4 to 8 digits.
 */
export function looseNumbers(text: string): LooseNumbers {
  const words = withoutFigures(asciiDigits(text.normalize('NFKC')))
    .split(SPACES)
    .map((raw): Word => ({ raw, clean: raw.replaceAll(AROUND, '') }));
  let found: LooseNumbers = { code: false, labelled: false };
  let run: string[] = [];
  let runBefore = NO_WORD;
  // A word after the last ends the last run of digit groups.
  for (const [i, word] of [...words, NO_WORD].entries()) {
    const before = words[i - 1] ?? NO_WORD;
    if (DIGITS_ONLY.test(word.clean)) {
      if (run.length === 0) runBefore = before;
      run.push(word.clean);
    } else {
      if (run.length > 0) found = both(found, judgeRun(run, runBefore));
      run = [];
      found = both(found, judgeWord(word.clean, before));
    }
  }
  return found;
}

/** A code standing outside the money figures (`looseNumbers`). */
export function hasLooseCode(text: string): boolean {
  return looseNumbers(text).code;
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

/** How many words either side of a figure its past-tense money word may be. */
const NEAR_WORDS = 4;

/** The words of a text, at most `n` of them from its start (`from: 'start'`) or its end. */
function wordsAt(text: string, n: number, from: 'start' | 'end'): string {
  const all = text.split(SPACES).filter((w) => w !== '');
  return (from === 'start' ? all.slice(0, n) : all.slice(-n)).join(' ');
}

/**
 * Money that moved, said beside the money: a past-tense money word within four words of a figure,
 * in its clause ('LKR 1,250.00 debited', 'was used for LKR 1,250.00'), never only somewhere else
 * ('We received your request. … LKR 5,000.00 transfer', or a long clause that names it early).
 */
function movedNextToMoney(text: string): boolean {
  const ends = [...text.matchAll(CLAUSE_END)].map((m) => m.index);
  return moneyFigures(text).some((figure) => {
    const start = ends.findLast((at) => at < figure.start) ?? -1;
    const end = ends.find((at) => at >= figure.end) ?? text.length;
    const before = wordsAt(text.slice(start + 1, figure.start), NEAR_WORDS, 'end');
    const after = wordsAt(text.slice(figure.end, end), NEAR_WORDS, 'start');
    return MOVED_WORDS.test(`${before} ${after}`);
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
  const numbers = looseNumbers(rest);
  // Words that ask for a number, beside one: a code, footer or not ('Use ID 000000 to approve').
  // Without such a number they are ordinary ('will be shown', 'Do not share your card details').
  const asked = CODE_ASKS.test(rest) && (numbers.code || numbers.labelled);
  if (isOtp(t)) {
    if (isOtp(rest) || !moved) return 'otp';
    // The loose-code check is the backstop when a footer is read past.
    if (numbers.code) return 'security';
  }
  if (asked) return 'security';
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
