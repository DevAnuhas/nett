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
/**
 * A number shaped like money (cents, or thousands groups), then a currency code: '500.00 LKR',
 * '2,500 LKR'. A bare run before a code ('000000 CAD') is no figure: it may be the code itself.
 */
const MONEY_SHAPED = String.raw`(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d+)`;
const NUMBER_FIRST = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])${MONEY_SHAPED}\s?(?<word>[a-z]{3})(?![\p{L}\p{N}])`,
  'giu',
);
const CURRENCY_MARK = /^(?:rs\.?|[$€£₹])$/iu;

function isCurrencyWord(word: string): boolean {
  return CURRENCY_MARK.test(word) || isKnownCurrency(word.toUpperCase());
}

/** Where a figure is printed: [start, end) in the text. */
export interface Figure {
  start: number;
  end: number;
}

/**
 * Every number printed beside a currency word, left to right, each once: an amount, a balance, a
 * fee. A word that only looks like a code ('PIN 1234', 'for 5000') is not a currency.
 */
export function moneyFigures(text: string): Figure[] {
  const found: Figure[] = [];
  for (const re of [CURRENCY_FIRST, NUMBER_FIRST]) {
    for (const m of text.matchAll(re)) {
      if (isCurrencyWord(m.groups?.word ?? '')) found.push({ start: m.index, end: m.index + m[0].length });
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

/** Money that moved: a figure printed with its currency, and words that say it went out or came in. */
export function readsAsMoneyMoved(text: string): boolean {
  return moneyFigures(text).length > 0 && (OUT_WORDS.test(text) || IN_WORDS.test(text));
}

// ------------------------------------------------------------------------------------------
// A number standing alone where a code would be
// ------------------------------------------------------------------------------------------

/** Brackets, quotes and sentence punctuation around a word, read past to see the word itself. */
const AROUND = /^[(["'“‘]+|[)\]"'”’.,;:!?]+$/gu;
/** A digit in any script ('0', '௦', '٠'); full-width digits are ASCII after NFKC. */
const DIGIT = /\p{Nd}/gu;
const DIGITS_ONLY = /^\p{Nd}+$/u;
/** A card or account glued to its mask: 'XXXX0001', '#4321', '****0001'. */
const MASKED = /^[Xx*#•]+\p{Nd}+$/u;
/** Digits joined by a date's, a time's or a number's own marks: '14/11/2026', '10:15', '1,250'. */
const NUMBERISH = /\p{Nd}[/:.,]\p{Nd}/u;
const YEAR = /^(?:19|20)\d{2}$/u;
const SPACES = /\s+/u;
const MIN_CODE = 4;
const MAX_CODE = 8;

/** The text with its money figures blanked, so their digits are never taken for a code. */
function withoutFigures(text: string): string {
  let out = text;
  for (const f of moneyFigures(text)) {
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

/** One word with 4 to 8 digits in any script, counted across letters and dashes: 'G-000000', '000000-'. */
function isCodeWord(word: string, before: string): boolean {
  if (!isCodeLength(digitsIn(word)) || MASKED.test(word) || NUMBERISH.test(word)) return false;
  return !(YEAR.test(word) && isDateName(before));
}

/**
 * A code standing outside the money figures, where a bound sender's alert must print none: 4 to 8
 * digits in any script, in one word ('000000', '(000000)', 'Ref 123456', 'G-000000') or in groups a
 * space apart ('000 000'). Not a card or account glued to its mask ('#4321', 'XXXX0001'), a date, a
 * time or a number with its own marks ('14/11/2026', '10:15', '1,250'), or a year after its month
 * ('Nov 2026'). A card or account number a space after its mask ('**** 0001', 'A/C 0001') reads
 * as one: rule 3 errs on dropping, counted (D-132).
 */
export function hasLooseCode(text: string): boolean {
  const words = withoutFigures(text.normalize('NFKC'))
    .split(SPACES)
    .map((word) => word.replaceAll(AROUND, ''));
  let grouped = 0;
  let groups = 0;
  for (const [i, word] of words.entries()) {
    if (isCodeWord(word, words[i - 1] ?? '')) return true;
    const digitGroup = DIGITS_ONLY.test(word);
    // A run of digit groups ends here: '000 000' is one code, '011 2 303 050' a phone number.
    if (!digitGroup && groups > 1 && isCodeLength(grouped)) return true;
    grouped = digitGroup ? grouped + digitsIn(word) : 0;
    groups = digitGroup ? groups + 1 : 0;
  }
  return groups > 1 && isCodeLength(grouped);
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
/** Words that ask for a code: an approval code beside them is one, in an alert or not. */
const CODE_ASKS =
  /\b(?:valid|expires?|expiry|use)\b|\bto\s+(?:confirm|approve|complete|verify|authori[sz]e)\b/iu;

/** Whether a bound sender's alert words may be read past: money moved, and no code asked for. */
function readsPastAlertWords(text: string, moved: boolean): boolean {
  return moved && MOVED_WORDS.test(text) && !CODE_ASKS.test(text);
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
    if (hasLooseCode(rest)) return 'security';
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
