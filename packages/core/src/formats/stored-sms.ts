/**
 * What is stored of a bank text its reader could not read exactly (D-139). A number out of place
 * could be a one-time code, and codes are never stored, so every digit is masked: each word with a
 * number character in it becomes '#' throughout (`maskValues`; a word is any run of characters that
 * are not space, punctuation or symbols, so no number character of any script is left). The
 * opening's figure alone stays ('LKR 500.00'), wherever it sits: it is money, the question asks it anyway, and two
 * held alerts of one shape stay two messages.
 */
import type { TextSpan } from '../types.ts';
import { maskValues } from './sample.ts';

/** The text with every digit masked but the opening's figure, where it sits. */
export function maskedSmsBody(text: string, figure: TextSpan | null): string {
  if (figure === null) return maskValues(text);
  const start = Math.min(Math.max(figure.start, 0), text.length);
  const end = Math.min(Math.max(figure.end, start), text.length);
  return maskValues(text.slice(0, start)) + text.slice(start, end) + maskValues(text.slice(end));
}
