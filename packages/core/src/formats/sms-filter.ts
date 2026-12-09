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
import { isDateName } from './date-names.ts';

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
// The numbers a message prints, sentence by sentence (the loose-code check)
// ------------------------------------------------------------------------------------------

/** A line break, kept as a word of its own: a label's reach and a clause end there. */
const BREAK = '¶';
const LINE_BREAK = /\r\n|\r|\n/gu;
/** Brackets, quotes and sentence punctuation around a word, read past to see the word itself. */
const AROUND = /^[(["'“‘]+|[)\]"'”’.,;:!?]+$/gu;
/** A digit in any script ('0', '௦', '٠'), read as its ASCII digit before anything else. */
const ANY_DIGIT = /\p{Nd}/gu;
const ONE_DIGIT = /^\p{Nd}$/u;
const DIGIT = /\d/gu;
const DIGITS_ONLY = /^\d+$/u;
const LETTER = /\p{L}/u;
/** One mask group: 'XXXX', '****', '#', '••', or two dots or more ('...0001'). */
const MASK = String.raw`(?:[Xx*#•]+|\.{2,})`;
/**
 * A card, account or phone number glued to its mask, in groups or not: 'XXXX0001', '#4321',
 * 'XXXX-XXXX-XXXX-1234', '+100****0000'.
 */
const MASKED = new RegExp(String.raw`^\+?\d*(?:${MASK}[-.]?)+\d+$`, 'u');
/** A mask alone, its digits a space after it: '****', 'XXXX-XXXX-XXXX'. */
const MASK_ONLY = new RegExp(String.raw`^${MASK}(?:[-.]${MASK})*[-.]?$`, 'u');
/** An account or card glued to its label: 'A/C:XXXX0001', 'AC#0001', 'Card:1234'. */
const LABELLED = new RegExp(
  String.raw`^(?:a\/?c|acc(?:t|ount)?|card)(?:no)?[:#.-]*(?:${MASK}[-.]?)*\d+$`,
  'iu',
);
/** The labels whose number is the person's own card, account or reference: never asking material. */
const CARD_LABEL = /^(?:card|ending)[.:#]*$/iu;
const ACCOUNT_LABEL = /^(?:a\/?c|acc(?:t|ount)?)[.:#]*$/iu;
const REFERENCE_LABEL = /^ref(?:erence)?[.:#]*$/iu;
/** Labels of an identifier the message may ask you to use ('Use ID 000000 to approve'). */
const GENERIC_LABEL = /^(?:no|number|txn|trx|tran|trace|rrn|id)[.:#]*$/iu;
/** A word that ends its clause: a label there names nothing after it, unless an abbreviation. */
const ENDS_CLAUSE = /[.,;!?][)\]"'”’]*$/u;
const ENDS_SENTENCE = /[.;!?][)\]"'”’]*$/u;
const ABBREVIATION = /^(?:no|ref|acct|a\/c)\.$/iu;
/** Digits joined by a date's, a time's or a number's own marks: '14/11', '10:15', '1,250'. */
const NUMBERISH = /\d[/:.,]\d/u;
/** Three numbers in one word, as a date prints them: '14-11-2026', '2026-11-14', '14/11/26'. */
const THREE_PARTS = /^(?<a>\d{1,4})[-/.](?<b>\d{1,2})[-/.](?<c>\d{2,4})$/u;
/** A time in one word with its seconds, dotted: '14.30.45'. */
const DOTTED_TIME = /^(?<h>\d{1,2})\.(?<m>\d{2})\.(?<s>\d{2})$/u;
/** A 24-hour time with no marks, in range: '1430', never '2400'. */
const HHMM = /^(?:[01]\d|2[0-3])[0-5]\d$/u;
/** A date with its month named in the middle, in any script: '14-Nov-2026', '14NOV26'. */
const NAMED_DATE = /^\d{1,2}[-/.]?(?<month>[\p{L}\p{M}]{2,16})[-/.]?\d{2,4}$/u;
const YEAR = /^(?:19|20)\d{2}$/u;
const SPACES = /\s+/u;
const MAX_MONTH = 12;
const MAX_DAY = 31;
const MAX_HOUR = 23;
const MAX_MINUTE = 59;
const YEAR_DIGITS = 4;
const MIN_CODE = 4;
const MAX_CODE = 8;
const DATE_GROUPS = 3;
/** How far back a digit's block may start: the longest run of touching digit blocks is short. */
const DIGIT_RUN_LIMIT = 60;

/** A word as printed, and as read past its brackets and punctuation. */
interface Word {
  raw: string;
  clean: string;
}

const NO_WORD: Word = { raw: '', clean: '' };

/** What a number is: none, the person's own (card, account, reference), labelled, or a code. */
type NumberKind = 'none' | 'own' | 'labelled' | 'bare' | 'glued';

/** What a label before a number says about it. */
type Label = 'own' | 'labelled' | 'card' | 'account' | null;

/** One sentence of the scan: its words, and what its numbers are. */
export interface ScannedSentence {
  text: string;
  /** A code standing alone, bare or glued to letters ('000000', 'G-000000', 'FT1234ABC'). */
  code: boolean;
  /** A bare one: digits only, in one word or in groups, no label before it. */
  bare: boolean;
  /** A code or a labelled identifier: what words that ask for a number may ask for. */
  material: boolean;
  /** Any number of a code's length, the person's own included. */
  number: boolean;
}

/** What the numbers outside the money figures are (the loose-code check, D-132). */
export interface LooseNumbers {
  code: boolean;
  bare: boolean;
  sentences: readonly ScannedSentence[];
}

/** A digit's value in any script: how far it sits from its block's zero (touching blocks too). */
function digitValue(digit: string): number {
  const at = digit.codePointAt(0) ?? 0;
  let before = 0;
  while (before < DIGIT_RUN_LIMIT && ONE_DIGIT.test(String.fromCodePoint(at - before - 1))) before += 1;
  return before % 10;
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
 * What the words before a number say it is. A label names the one number right after it, in its
 * clause: one that ended its clause ('…your card. 000000', '…your card, 000000', a line break)
 * names nothing, unless it is an abbreviation ('No.', 'Ref.', 'Acct.', 'A/C.').
 */
function labelOf(before: Word, beforeThat: Word): Label {
  if (before.raw === BREAK) return null;
  if (ENDS_CLAUSE.test(before.raw) && !ABBREVIATION.test(before.raw)) return null;
  if (MASK_ONLY.test(before.clean)) return 'own';
  if (CARD_LABEL.test(before.clean)) return 'card';
  if (before.clean.toLowerCase() === 'with' && CARD_LABEL.test(beforeThat.clean)) return 'card';
  if (ACCOUNT_LABEL.test(before.clean)) return 'account';
  if (REFERENCE_LABEL.test(before.clean)) return 'own';
  return GENERIC_LABEL.test(before.clean) ? 'labelled' : null;
}

function labelledKind(label: Exclude<Label, null>): NumberKind {
  return label === 'labelled' ? 'labelled' : 'own';
}

/** One word with 4 to 8 digits: what it is. 'G-000000' is glued, '000-000' and '12-34-56' bare. */
function judgeWord(word: string, label: Label, before: Word): NumberKind {
  if (!isCodeLength(digitsIn(word))) return 'none';
  if (MASKED.test(word) || LABELLED.test(word) || isDottedTime(word)) return 'none';
  // Three numbers are a date only when they make one: '12-34-56' is a code, whatever joins them.
  const date = THREE_PARTS.test(word) ? isDateWord(word) : NUMBERISH.test(word) || isDateWord(word);
  if (date || (YEAR.test(word) && isDateName(before.clean))) return 'none';
  if (label !== null) return labelledKind(label);
  return LETTER.test(word) ? 'glued' : 'bare';
}

/**
 * Digit groups a space apart, in one clause, as one number: a code when they hold 4 to 8 digits in
 * all, or one group does ('000 000'); never a date in groups ('14 11 26'). A label names only the
 * first group: the rest is judged on its own ('Card 1234 000000'), except three or more equal groups
 * after an account's label, which are its number ('A/C 1234 5678 9012'), and a 24-hour time after a
 * card's number ('card ending 4321 1430').
 */
function judgeRun(run: readonly string[], label: Label, before: Word): NumberKind[] {
  const [first, ...rest] = run;
  if (first === undefined) return [];
  if (label !== null) {
    const equal = run.length >= DATE_GROUPS && run.every((group) => group.length === first.length);
    if (label === 'account' && equal) return ['own'];
    const named: NumberKind = isCodeLength(digitsIn(first)) ? labelledKind(label) : 'none';
    const [next, ...more] = rest;
    if (next === undefined || (label === 'card' && more.length === 0 && HHMM.test(next))) return [named];
    return [named, ...judgeRun(rest, null, { raw: first, clean: first })];
  }
  if (rest.length === 0) return [judgeWord(first, null, before)];
  if (isDateParts(run)) return ['none'];
  let digits = 0;
  for (const group of run) digits += digitsIn(group);
  return [isCodeLength(digits) || run.some((group) => isCodeLength(digitsIn(group))) ? 'bare' : 'none'];
}

/** A sentence's numbers, as they are added. */
interface Building {
  words: string[];
  kinds: NumberKind[];
}

function finished(b: Building): ScannedSentence {
  const code = b.kinds.some((k) => k === 'bare' || k === 'glued');
  const material = code || b.kinds.includes('labelled');
  return {
    text: b.words.join(' '),
    code,
    bare: b.kinds.includes('bare'),
    material,
    number: material || b.kinds.includes('own'),
  };
}

/**
 * The numbers outside the money figures, sentence by sentence (the loose-code check, D-132). A code
 * is 4 to 8 digits in any script, read as ASCII after NFKC, in one word ('000000', '(000000)',
 * 'G-000000', '000-000', '12-34-56') or in groups a space apart in one clause ('000 000'). Never a
 * code: a card, account or phone number glued to its mask or label ('XXXX0001', 'XXXX-XXXX-XXXX-1234',
 * '+100****0000', 'A/C:XXXX0001'); a date by its day and month ('14-Nov-2026', '2026-11-14',
 * '14NOV26', '14 11 26'); a time ('10:15', '14.30.45') or a number with its own marks ('1,250'); a
 * year after its month ('Nov 2026'). The one number right after a label is the person's own (a card,
 * an account, a reference: 'A/C 0001', 'card ending 4321', 'Ref 000111', '**** 0001') or a labelled
 * identifier ('ID 000000', 'Txn 000000'). Read as codes, and counted: a reference glued to its letters
 * or dots ('FT1234ABC', 'Ref.No. 000111') and a phone number of 4 to 8 digits.
 */
export function looseNumbers(text: string): LooseNumbers {
  const words = withoutFigures(asciiDigits(text.normalize('NFKC')))
    .split(SPACES)
    .filter((raw) => raw !== '')
    .map((raw): Word => ({ raw, clean: raw.replaceAll(AROUND, '') }));
  const sentences: ScannedSentence[] = [];
  let building: Building = { words: [], kinds: [] };
  let run: string[] = [];
  let runLabel: Label = null;
  let runBefore = NO_WORD;
  const closeRun = (): void => {
    building.kinds.push(...judgeRun(run, runLabel, runBefore));
    run = [];
  };
  const closeSentence = (): void => {
    if (run.length > 0) closeRun();
    if (building.words.length > 0) sentences.push(finished(building));
    building = { words: [], kinds: [] };
  };
  for (const [i, word] of words.entries()) {
    if (word.raw === BREAK) {
      closeSentence();
    } else {
      const before = words[i - 1] ?? NO_WORD;
      const beforeThat = words[i - 2] ?? NO_WORD;
      building.words.push(word.raw);
      if (DIGITS_ONLY.test(word.clean)) {
        if (run.length === 0) {
          runLabel = labelOf(before, beforeThat);
          runBefore = before;
        }
        run.push(word.clean);
        // A run of groups ends with its clause: '…ending 4321. 1430' is two numbers.
        if (ENDS_CLAUSE.test(word.raw)) closeRun();
      } else {
        if (run.length > 0) closeRun();
        building.kinds.push(judgeWord(word.clean, labelOf(before, beforeThat), before));
      }
      if (ENDS_SENTENCE.test(word.raw) && !ABBREVIATION.test(word.raw)) closeSentence();
    }
  }
  closeSentence();
  return { code: sentences.some((s) => s.code), bare: sentences.some((s) => s.bare), sentences };
}

/** A code standing outside the money figures (`looseNumbers`). */
export function hasLooseCode(text: string): boolean {
  return looseNumbers(text).code;
}

/** The text with its line breaks kept as words: a label's reach and a clause end there. */
function withBreaks(text: string): string {
  return text.replaceAll(LINE_BREAK, ` ${BREAK} `);
}

// ------------------------------------------------------------------------------------------
// A bound sender's filter
// ------------------------------------------------------------------------------------------

/** Why a message is dropped unstored: a one-time code, or a message about the person's security. */
export type SmsDrop = 'otp' | 'security';

/** A word about codes, PINs or passwords. */
const CODE_WORD = /\b(?:code|pin|passcode|password|passwd|tac|otp)s?\b/iu;

/** A message about codes, PINs, passwords, sign-ins, devices, verification or a blocked card. */
const SECURITY = [
  CODE_WORD,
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
 * 'PIN verified' and 'Verified by Visa'. Read past only in an alert whose past-tense money word sits
 * beside its amount, with no strong asking words anywhere and no weak ones in their own sentence.
 */
const ALERT_WORDS = [
  /\b(?:auth(?:ori[sz]ation)?|appr(?:oval)?)\.?\s+code\s*[:#.-]?\s*(?=[a-z]*\d)[a-z\d]{4,10}\b/giu,
  /\bpin\s+verified\b/giu,
  /\bverified\s+by\s+visa\b/giu,
] as const;

/** Money that has already moved, in the past tense: 'debited', 'spent', 'paid', 'authorised'. */
const MOVED_WORDS =
  /\b(?:debited|credited|spent|paid|withdrawn|charged|used|purchased|received|deposited|refunded|transferred|authori[sz]ed)\b/giu;
/**
 * Weak asking words: ordinary in an alert ('will be shown', 'Use your card safely'), so they ask
 * for a number only in that number's own sentence.
 */
const WEAK_ASKS = /\b(?:use|valid)\b|\b(?:to|will|shall|can|must)\s+be\b/iu;
/** Strong asking words: they ask for a number anywhere in the message. */
const STRONG_ASKS =
  /\b(?:expires?|expiry|expiring)\b|\bto\s+(?:confirm|approve|complete|verify|authori[sz]e)\b|\breceived\b[^.]{0,40}\bcodes?\b|\b(?:do\s*not|don'?t|never)\s+(?:share|disclose|reveal|give)\b/iu;
/** A do-not-share instruction: a number in its sentence is a secret, the person's own or not. */
const DO_NOT_SHARE = /\b(?:do\s*not|don'?t|never)\s+(?:share|disclose|reveal|give)\b/iu;
/** Where one sentence ends: a sentence mark before a space or the end, or a line break (never a comma). */
const CLAUSE_END = /[.;!?](?=\s|$)|¶/gu;

/**
 * Whether the message asks for a number it prints (D-132): strong words anywhere beside a code or a
 * labelled identifier ('Use ID 000000 to approve', 'Txn ID 000000 to confirm'), weak words in that
 * number's own sentence, or a do-not-share instruction in the sentence of any number ('Your
 * reference 000000 — do not share': engineering call; owner may override). A card's, account's or reference's own number is asked for by no word
 * but that instruction.
 */
function asksForNumber(numbers: LooseNumbers): boolean {
  const material = numbers.sentences.some((s) => s.material);
  if (material && numbers.sentences.some((s) => STRONG_ASKS.test(s.text))) return true;
  return numbers.sentences.some(
    (s) => (s.material && WEAK_ASKS.test(s.text)) || (s.number && DO_NOT_SHARE.test(s.text)),
  );
}

function clauseEnds(text: string): number[] {
  return [...text.matchAll(CLAUSE_END)].map((m) => m.index);
}

/** The sentence a span sits in: from the sentence end before it to the one after it. */
function clauseOf(text: string, ends: readonly number[], span: { start: number; end: number }): Figure {
  const start = (ends.findLast((at) => at < span.start) ?? -1) + 1;
  return { start, end: ends.find((at) => at >= span.end) ?? text.length };
}

/**
 * Money that moved, said beside the money: a past-tense money word in the amount's sentence with no
 * code word between them ('was used at SAMPLE BAKERY NUGEGODA for a purchase of LKR 640.00'),
 * never one a code word separates from it ('received … approval code 000000 for LKR 5,000.00').
 */
function movedNearAmount(text: string): boolean {
  const ends = clauseEnds(text);
  return moneyFigures(text).some((figure) => {
    const clause = clauseOf(text, ends, figure);
    const before = text.slice(clause.start, figure.start);
    const after = text.slice(figure.end, clause.end);
    const last = [...before.matchAll(MOVED_WORDS)].at(-1);
    if (last !== undefined && !CODE_WORD.test(before.slice(last.index + last[0].length))) return true;
    const next = [...after.matchAll(MOVED_WORDS)].at(0);
    return next !== undefined && !CODE_WORD.test(after.slice(0, next.index));
  });
}

/** The text with its everyday alert words blanked, where they may be read past. */
function withoutAlertWords(text: string): string {
  if (STRONG_ASKS.test(text)) return text;
  const ends = clauseEnds(text);
  let out = text;
  for (const re of ALERT_WORDS) {
    out = out.replaceAll(re, (match: string, at: number) => {
      const clause = clauseOf(text, ends, { start: at, end: at + match.length });
      return WEAK_ASKS.test(text.slice(clause.start, clause.end)) ? match : ' '.repeat(match.length);
    });
  }
  return out;
}

/**
 * Why a bound sender's message is dropped unstored, or null to keep it (D-132):
 * - `otp`: `isOtp` drops it, as on every route, unless it is an alert of money that moved whose
 *   only code words are a do-not-share warning;
 * - `security`, counted on Capture health:
 *   - a code standing alone where a footer was read past (`isOtp`'s own exception shape included);
 *   - words that ask for a number it prints (`asksForNumber`), footed or not;
 *   - with no footer, a bare number and no past-tense money word beside its amount
 *     (engineering call; owner may override);
 *   - a message about codes, passwords, sign-ins, devices, verification or a blocked card.
 */
export function boundSmsDrop(text: string): SmsDrop | null {
  const t = cleanText(text);
  const rest = withoutCodeFooters(t);
  const footed = rest !== t;
  if (isOtp(t) && (isOtp(rest) || !readsAsMoneyMoved(rest))) return 'otp';
  const marked = withoutCodeFooters(withBreaks(text));
  const numbers = looseNumbers(marked);
  if (footed && numbers.code) return 'security';
  if (asksForNumber(numbers)) return 'security';
  const moved = movedNearAmount(marked);
  if (!footed && numbers.bare && !moved) return 'security';
  const words = moved ? withoutAlertWords(marked) : marked;
  return SECURITY.some((re) => re.test(words)) ? 'security' : null;
}

/**
 * A code whoever sent it, a bound sender included: dropped first, before any lookup of who sent it
 * (D-132). The rest of what `isOtp` drops is kept only from a bound sender (`boundSmsDrop`).
 */
export function isCodeForEverySender(text: string): boolean {
  return boundSmsDrop(text) === 'otp';
}

/**
 * What a message's route drops before anything is stored (D-132): a bound sender's filter, else
 * what `isOtp` drops (no sender, a contact's name, a plug-in bank's sender). The one decision ingest
 * makes once a code has been dropped for every sender (`isCodeForEverySender`).
 */
export function smsDropFor(text: string, route: { bound: boolean }): SmsDrop | null {
  if (route.bound) return boundSmsDrop(text);
  return isOtp(text) ? 'otp' : null;
}

/** Never stored from a bound sender, and never learned from: a code or a security message. */
export function isSecurityText(text: string): boolean {
  return boundSmsDrop(text) !== null;
}
