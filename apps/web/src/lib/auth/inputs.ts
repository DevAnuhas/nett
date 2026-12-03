/**
 * Sign-in form inputs: the email address and the emailed 6-digit code (hosted mailer_otp_length,
 * local auth.email.otp_length). Pure.
 */
import { z } from 'zod';

export const CODE_LENGTH = 6;

/**
 * Dashes people paste from the email ("123-456"): the hyphen-minus, the Unicode hyphens and dashes
 * (U+2010 to U+2015, decimal 8208 to 8213) and the minus sign (U+2212). Code points, not a regex: as text
 * they are easy to confuse, and a formatter may turn escapes into look-alike characters.
 */
const DASHES = new Set([45, 8208, 8209, 8210, 8211, 8212, 8213, 8722].map((c) => String.fromCodePoint(c)));

/** Strips spaces and dashes ("123 456", "123-456"); digits and anything else are kept as typed. */
export function normalizeCode(raw: string): string {
  let code = '';
  for (const ch of raw) {
    if (!DASHES.has(ch) && !/\s/u.test(ch)) code += ch;
  }
  return code;
}

/** Exactly six digits: the moment the form submits itself. */
export function isCompleteCode(code: string): boolean {
  return /^\d{6}$/u.test(code);
}

const EMAIL = z.email();

export function isEmailAddress(value: string): boolean {
  return EMAIL.safeParse(value).success;
}
