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
/** A number, then a currency code: '500.00 LKR'. */
const NUMBER_FIRST = new RegExp(
  String.raw`(?<![\p{L}\p{N}.,])${NUMBER}\s?(?<word>[a-z]{3})(?![\p{L}\p{N}])`,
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
const CODE_RUN = /^\d{4,8}$/u;
const YEAR = /^(?:19|20)\d{2}$/u;
const SPACES = /\s+/u;

/** The text with its money figures blanked, so their digits are never taken for a code. */
function withoutFigures(text: string): string {
  let out = text;
  for (const f of moneyFigures(text)) {
    out = `${out.slice(0, f.start)}${' '.repeat(f.end - f.start)}${out.slice(f.end)}`;
  }
  return out;
}

/**
 * A number of 4 to 8 digits standing alone outside the money figures, where a code would be:
 * '000000', '(000000)', 'Ref 123456'. Not a card or account glued to its mask ('#4321',
 * 'XXXX0001'), a date or time ('14/11/2026', '10:15'), or a year after its month ('Nov 2026').
 */
export function hasLooseCode(text: string): boolean {
  const words = withoutFigures(text)
    .split(SPACES)
    .map((word) => word.replaceAll(AROUND, ''));
  return words.some((word, i) => CODE_RUN.test(word) && !(YEAR.test(word) && isDateName(words[i - 1] ?? '')));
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
 * Words a card alert prints that are not about the person's security, read past only in money that
 * moved: the card network's approval code with its value ('Auth code 123456', 'Approval Code:
 * A1B2C3'; never 'your auth code is …'), 'PIN verified' and 'Verified by Visa'.
 */
const ALERT_WORDS = [
  /\b(?:auth(?:ori[sz]ation)?|appr(?:oval)?)\.?\s+code\s*[:#.-]?\s*(?=[a-z]*\d)[a-z\d]{4,10}\b/giu,
  /\bpin\s+verified\b/giu,
  /\bverified\s+by\s+visa\b/giu,
] as const;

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
  if (moved) for (const re of ALERT_WORDS) words = words.replaceAll(re, ' ');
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
