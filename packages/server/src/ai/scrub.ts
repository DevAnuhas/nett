/**
 * The descriptor scrubber (docs/ai.md §4): what a bank or merchant wrote, made safe to send. Any
 * masked number (`****1234`, `XXXX-XXXX-1234`), anything shaped like a phone number and any run of
 * five or more digits becomes `#`; everything else stays as written, Sinhala and Tamil included.
 * Pure and total. Names and remembered facts go through the same rules (scrubText): a number a
 * person typed into a name still never leaves Nett.
 */
import { oneLine, plainText } from './text.ts';

/** The longest descriptor sent: bank descriptors are short, and the window sends up to 31 of them. */
export const MAX_DESCRIPTOR = 120;

/** Mask characters banks print in place of digits. */
const MASK = String.raw`[*•xX]`;

/**
 * A masked number: two or more mask characters next to digits, either way round, with optional
 * spaces or dashes between groups ('****1234', '1234 **** 5678', 'XXXX-XXXX-XXXX-1234'), or a run
 * of four or more mask stars or bullets on their own. Letters X alone (a name like 'XXL') stay.
 */
const MASKED = new RegExp(
  String.raw`(?:${MASK}{2,}[\s-]?)+\d+(?:[\s-]?(?:${MASK}{2,}|\d+))*|\d+(?:[\s-]?${MASK}{2,})+(?:[\s-]?\d+)?|[*•]{4,}`,
  'gu',
);

/** A phone number: an optional +, then digits with spaces, dots, dashes or brackets, 7 digits or more. */
const PHONE = /\+?\(?\d(?:[\s().-]*\d){6,}/gu;

/** Five or more digits in a row: account numbers, references, card numbers. */
const DIGIT_RUN = /\d{5,}/gu;

/** Any text as the model may see it, at most `maxLength` characters. */
export function scrubText(text: string, maxLength: number): string {
  const scrubbed = oneLine(text)
    .replaceAll(MASKED, '#')
    .replaceAll(PHONE, '#')
    .replaceAll(DIGIT_RUN, '#')
    .replaceAll(/#(?:[\s-]*#)+/gu, '#');
  return plainText(scrubbed, maxLength);
}

/** A descriptor as the model may see it. */
export function scrubDescriptor(text: string): string {
  return scrubText(text, MAX_DESCRIPTOR);
}
