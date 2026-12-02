/**
 * One-time-password detection. Runs on the server before anything is stored (and the phone
 * Shortcut applies a cruder version). A false negative stores an OTP, which is unacceptable; a
 * rare false positive drops a message, which the statement later makes up for.
 */
import { cleanText } from './shared/text.ts';

/**
 * Any OTP mention: 'OTP' not glued to a preceding letter (also 'O.T.P', 'O T P', 'OTPs',
 * 'OTP000000'), 'one time password/passcode/PIN/code' with any spacing or hyphens,
 * 'verification code', 'passcode'.
 */
const OTP_SIGNAL =
  /(?<!\p{L})o[\s.-]?t[\s.-]?p|one[\s-]*time[\s-]*(?:pass(?:word|code)?|pin|code)|verification[\s-]*code|pass[\s-]?code/iu;

/** A message that reports money that already moved: '<CCY> <amount> debited from AC ...'. */
const MONEY_ALERT =
  /^(?:[a-z]{3}|rs\.?)\s?\d[\d,]*(?:\.\d+)?\s+(?:debited|credited)\s+(?:from|to)\s+(?:ac|a\/c|account)\b/iu;

/** Security footers that mention OTPs without carrying one ('Get protected -Do not Share OTP'). */
const OTP_WARNING =
  /(?:get\s+protected\s*-?\s*)?(?:do\s*not|don'?t|never)\s+(?:share|disclose|reveal|give)\s+(?:your\s+|the\s+|this\s+|any\s+)?(?:otp|one[\s-]*time[\s-]*password)s?(?:\s+with\s+anyone)?/giu;

/** Words that suggest a code is present even when the OTP word itself is not. */
const CODE_WORDS = /\b(?:code|password|passcode|pin)\b/iu;

/**
 * The single exception to "mentions an OTP": a money-moved alert (Sampath debits) whose only OTP
 * mention is the bank's do-not-share footer, with no other code-like words left.
 */
export function isMoneyAlertWithOtpWarningOnly(text: string): boolean {
  const t = cleanText(text);
  if (!MONEY_ALERT.test(t)) return false;
  const stripped = t.replaceAll(OTP_WARNING, ' ');
  return !OTP_SIGNAL.test(stripped) && !CODE_WORDS.test(stripped);
}

/**
 * True for one-time-password messages. Checked on the phone (Shortcut) AND on the server before
 * anything is stored. Errs on the side of dropping.
 */
export function isOtp(text: string): boolean {
  const t = cleanText(text);
  if (!OTP_SIGNAL.test(t)) return false;
  return !isMoneyAlertWithOtpWarningOnly(t);
}
