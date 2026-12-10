/**
 * What is stored of a bank text its reader could not read exactly (D-139). A number out of place
 * could be a one-time code, and codes are never stored, so every digit is masked: each word with a
 * number character in it becomes '#' throughout (`maskValues`; a word is any run of characters that
 * are not space, punctuation or symbols, so no number character of any script is left). The
 * opening's figure alone stays ('LKR 500.00'): it is money, the question asks it anyway, and two
 * held alerts of one shape stay two messages.
 */
import { maskValues } from './sample.ts';

/** The text with every digit masked but its first `kept` characters (the opening's figure). */
export function maskedSmsBody(text: string, kept: number): string {
  const at = Math.min(Math.max(kept, 0), text.length);
  return text.slice(0, at) + maskValues(text.slice(at));
}
