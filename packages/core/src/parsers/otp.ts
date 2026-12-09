/**
 * One-time-password detection: on the server before anything is stored and, with these very
 * patterns, on the phone (the Nett Shortcut, parsers/shortcut.ts). A false negative stores an
 * OTP, which is unacceptable; a rare false positive drops a message, which the statement later
 * makes up for.
 *
 * The patterns are sources in the subset ICU (the Shortcuts app) and JavaScript read alike
 * (parsers/shortcut.ts): capturing groups only, no lookbehind. The phone has no NFKC, so the OTP
 * letters also accept their full-width forms, written as \u escapes: a literal non-ASCII character
 * inside String.raw reads differently once Bun's transpiler escapes it.
 */
import { cleanText } from './shared/text.ts';

/**
 * Any OTP mention: 'OTP' not glued to a preceding letter (also 'O.T.P', 'O T P', 'OTPs',
 * 'OTP000000', full-width 'ＯＴＰ'), 'one time password/passcode/PIN/code' with any spacing or
 * hyphens, 'verification code', 'passcode'.
 */
export const OTP_SIGNAL_SOURCE = [
  String.raw`(^|[^a-z])[o\uFF4F][\s.-]?[t\uFF54][\s.-]?[p\uFF50]`,
  String.raw`one[\s-]*time[\s-]*(pass(word|code)?|pin|code)`,
  String.raw`verification[\s-]*code`,
  String.raw`pass[\s-]?code`,
].join('|');

/**
 * One-time codes that never say "OTP": '<n> is your security code', 'Your login code: <n>',
 * 'authentication code', 'TAN <n>', 'Never share this code', 'Enter <n> to approve'. Banks and
 * card 3-D Secure pages use all of these. Checked together with the OTP signal (a hit on either
 * drops the message).
 */
export const EXPLICIT_CODE_SIGNAL_SOURCE = [
  String.raw`(authenti(cation|cate)|security|secure|login|log[\s-]?in|sign[\s-]?in|access|confirmation)[\s-]*(code|pin|password)`,
  String.raw`\bis\s+your\b[^.\n]{0,30}\b(code|pin|password)\b`,
  String.raw`(share|disclose|reveal|give)\s+(this|the|your)\s+(code|pin)\b`,
  String.raw`\btan\b\W{0,3}\d{4,8}\b`,
].join('|');

export const CODE_SIGNAL_SOURCE = [
  EXPLICIT_CODE_SIGNAL_SOURCE,
  String.raw`\b(enter|use|type|key\s+in)\s+(the\s+)?(code\s+)?\d{4,8}\s+(to|as)\b`,
].join('|');

/** A message that reports money that already moved: '<CCY> <amount> debited from AC ...'. */
export const MONEY_ALERT_SOURCE = String.raw`^\s*([a-z]{3}|rs\.?)\s?[0-9][0-9,]*(\.[0-9]+)?\s+(debited|credited)\s+(from|to)\s+(ac|a/c|account)\b`;

/** The grammar every do-not-share warning shares: '[Get protected -]Never share your …[ with anyone]'. */
const GET_PROTECTED = String.raw`(get\s+protected\s*-?\s*)?`;
const DO_NOT_SHARE = String.raw`(do\s*not|don'?t|never)\s+(share|disclose|reveal|give)\s+(your\s+|the\s+|this\s+|any\s+)?`;
const OTP_WORD = String.raw`(otp|one[\s-]*time[\s-]*password)`;
const SECRET_WORD = String.raw`(otp|one[\s-]*time[\s-]*password|pin|password|passcode)`;
const WITH_ANYONE = String.raw`(\s+with\s+anyone)?`;

/**
 * Security footers that mention OTPs without carrying one ('Get protected -Do not Share OTP'). The
 * phone runs this very pattern (parsers/shortcut.ts), so it never changes without a Shortcut release.
 */
export const OTP_WARNING_SOURCE = `${GET_PROTECTED}${DO_NOT_SHARE}${OTP_WORD}s?${WITH_ANYONE}`;

/**
 * The same warning when it lists more than the OTP ('Never share your OTP/PIN with anyone', 'your
 * PIN or OTP'): read past only by a bound sender's filter on the server (formats/sms-filter.ts).
 */
export const CODE_FOOTER_SOURCE = String.raw`${GET_PROTECTED}${DO_NOT_SHARE}${SECRET_WORD}s?(\s*(/|,|or|and|&)\s*${SECRET_WORD}s?)*${WITH_ANYONE}`;

/** Words that suggest a code is present even when the OTP word itself is not. */
export const CODE_WORDS_SOURCE = String.raw`\b(code|password|passcode|pin)\b`;

const OTP_SIGNAL = new RegExp(OTP_SIGNAL_SOURCE, 'iu');
const CODE_SIGNAL = new RegExp(CODE_SIGNAL_SOURCE, 'iu');
const MONEY_ALERT = new RegExp(MONEY_ALERT_SOURCE, 'iu');
const OTP_WARNING = new RegExp(OTP_WARNING_SOURCE, 'giu');
const CODE_FOOTER = new RegExp(CODE_FOOTER_SOURCE, 'giu');
const CODE_WORDS = new RegExp(CODE_WORDS_SOURCE, 'iu');

/** The text without its do-not-share-your-OTP footers, as the phone reads it. */
function withoutOtpWarnings(text: string): string {
  return cleanText(text).replaceAll(OTP_WARNING, ' ');
}

/** The text without any do-not-share warning, an OTP's or a list's: what the rest of it says. */
export function withoutCodeFooters(text: string): string {
  return cleanText(text).replaceAll(CODE_FOOTER, ' ');
}

/**
 * The single exception to "mentions an OTP": a money-moved alert (Sampath debits) whose only OTP
 * mention is the bank's do-not-share footer, with no other code-like words left.
 */
export function isMoneyAlertWithOtpWarningOnly(text: string): boolean {
  const t = cleanText(text);
  if (!MONEY_ALERT.test(t)) return false;
  const stripped = withoutOtpWarnings(t);
  return !OTP_SIGNAL.test(stripped) && !CODE_SIGNAL.test(stripped) && !CODE_WORDS.test(stripped);
}

/**
 * True for one-time-password messages. Checked on the phone (the Nett Shortcut runs the same
 * steps) AND on the server before anything is stored. Errs on the side of dropping.
 */
export function isOtp(text: string): boolean {
  const t = cleanText(text);
  if (!OTP_SIGNAL.test(t) && !CODE_SIGNAL.test(t)) return false;
  return !isMoneyAlertWithOtpWarningOnly(t);
}
