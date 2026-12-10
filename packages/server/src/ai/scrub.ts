/**
 * Scrub identifiers before sending automatically supplied text to the model (docs/ai.md §4).
 * Numbers can contain Unicode decimal digits, bank mask characters, and punctuation, control
 * codes or invisible separators introduced when text is copied. Preserve ordinary words and
 * short unmasked numbers such as store numbers.
 */
import { replaceInLetterRuns } from '@nett/core/parsers/shared/text.ts';
import { PARSERS } from '@nett/core/parsers/index.ts';
import { EXPLICIT_CODE_SIGNAL_SOURCE, OTP_SIGNAL_SOURCE } from '@nett/core/parsers/otp.ts';
import { SHORTCUT_ALERT_PATTERN, shortcutRegExp } from '@nett/core/parsers/shortcut.ts';
import { oneLine, plainText } from './text.ts';

export const MAX_DESCRIPTOR = 120;

const DIGIT = String.raw`\p{Nd}`;
const SYMBOL_MASK = '[*∗•●○∙·×◦▪■□✱✳✶✽]';
const MASK = `(?:${SYMBOL_MASK}|[xX])`;
const IGNORABLE = /\p{Default_Ignorable_Code_Point}/gu;
// A glyph is either a digit or a mask. Exclude masks that Unicode also classifies as punctuation
// so a character cannot match as both a separator and a glyph.
const SEPARATOR = String.raw`(?!${SYMBOL_MASK})[\p{White_Space}\p{P}\p{S}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]`;
// A letter mask stands alone or follows a known bank field label. Treating the end of any
// word as a mask corrupts merchant names such as MAXXXX when a branch number follows it.
// A tightly attached four-digit/four-mask prefix is also a bank mask, even before a merchant.
const WORD_CHAR = String.raw`(?:(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{M}])`;
const X_MASK = String.raw`(?:(?<=${DIGIT}{4})[xX]{4,}|(?<!${WORD_CHAR})[xX]+(?!${WORD_CHAR}))`;
const NUMBER_GLYPH = `(?:${DIGIT}|${SYMBOL_MASK}|${X_MASK})`;
const LABEL_GAP = `(?:${SEPARATOR})*`;
const CARD_BRAND = `(?:master${LABEL_GAP}card|visa|amex|american${LABEL_GAP}express|union${LABEL_GAP}pay|maestro|rupay|discover|jcb|diners${LABEL_GAP}club)`;
const ACCOUNT_FIELD = `(?:account|acct|acc|a(?:${LABEL_GAP}/${LABEL_GAP})?c)`;
const TRANSFER_FIELD = `(?:(?:ceft|slips|ibft|rtgs)(?:${LABEL_GAP}(?:to|from))?|(?:interbank|transfer|funds?${LABEL_GAP}(?:transfer|trf|tfr))${LABEL_GAP}(?:to|from))`;
const REFERENCE_FIELD = `(?:(?:bank|payment|transaction)${LABEL_GAP})?ref(?:erence)?`;
const NUMBER_FIELD = `(?:${ACCOUNT_FIELD}|${TRANSFER_FIELD}|${REFERENCE_FIELD})`;
const CARD_FIELD = `(?:(?:(?:debit|credit|bank|payment|virtual|prepaid)${LABEL_GAP})?card|${CARD_BRAND}(?:${LABEL_GAP}card)?)`;
const BANK_FIELD = `(?:${CARD_FIELD}|${NUMBER_FIELD})`;
const FIELD_QUALIFIER = '(?:number|num|no)';
const FIELD_LABEL = `${BANK_FIELD}(?:${LABEL_GAP}${FIELD_QUALIFIER})?`;
// Nett's bank parsers recognize printed masked suffixes with three visible digits.
const SINGLE_MASK = '[*xX]';
const ATTACHED_SUFFIX = `(?:${SINGLE_MASK}(?:${LABEL_GAP}${DIGIT}){3}|${MASK}(?:${LABEL_GAP}${MASK})+${LABEL_GAP}${DIGIT})(?:${LABEL_GAP}${NUMBER_GLYPH})*`;
const MASKED_SUFFIX = new RegExp(
  String.raw`((?<!${WORD_CHAR})${FIELD_LABEL})${LABEL_GAP}${ATTACHED_SUFFIX}`,
  'giu',
);
const GROUP = new RegExp(
  String.raw`(?:#(?:${SEPARATOR})*)?\+?\(?${NUMBER_GLYPH}(?:(?:${SEPARATOR})*${NUMBER_GLYPH})*`,
  'gu',
);
// When the first mask run touches the following merchant, recognize that run. Across a
// separator, require the ordinary word boundary so the X in XPRESS cannot become a mask.
const JOINER = String.raw`[\p{Cf}\p{Default_Ignorable_Code_Point}]`;
const MASK_TOKEN = `(?:${SYMBOL_MASK}|[xX]+(?!${WORD_CHAR}))`;
const START_MASK = `(?:${JOINER}*[xX]{2,}|${LABEL_GAP}(?:${SYMBOL_MASK}{2,}|[xX]{2,}(?!${WORD_CHAR})|${MASK_TOKEN}${LABEL_GAP}${MASK_TOKEN}))`;
const LEADING_BANK_MASK = new RegExp(
  String.raw`((?<!${WORD_CHAR})${FIELD_LABEL})${LABEL_GAP}${DIGIT}(?:${LABEL_GAP}${DIGIT}){0,3}${START_MASK}(?:${LABEL_GAP}${NUMBER_GLYPH})*`,
  'giu',
);
// An unmasked account or transfer reference can have as few as four digits.
const PRINTED_NUMBER = new RegExp(
  String.raw`((?<!${WORD_CHAR})${NUMBER_FIELD}(?:${LABEL_GAP}${FIELD_QUALIFIER})?)(?:${LABEL_GAP}${DIGIT}){4,}`,
  'giu',
);
// A transfer descriptor may contain just the payee reference, with no label left after parsing.
const REFERENCE_ONLY = new RegExp(
  String.raw`^(?:${ATTACHED_SUFFIX}|#(?:${LABEL_GAP}${DIGIT}){3,}|(?:${DIGIT}${LABEL_GAP}){4,})$`,
  'u',
);
// Standalone copies can carry surrounding brackets, straight quotes, or other punctuation.
// Keep number-mask glyphs and any words so a reference cannot match inside a merchant label.
const WRAPPER = /[\p{White_Space}\p{P}\p{S}]/u;
const REFERENCE_MARKER = new RegExp(`(?:#|${SYMBOL_MASK})`, 'u');

function isStandaloneReference(text: string): boolean {
  let offset = 0;
  let start = text.length;
  let end = 0;
  for (const char of text) {
    if (!WRAPPER.test(char) || REFERENCE_MARKER.test(char)) {
      start = Math.min(start, offset);
      end = offset + char.length;
    }
    offset += char.length;
  }
  return REFERENCE_ONLY.test(text.slice(start, end));
}
const LAST_DIGITS = new RegExp(
  String.raw`((?<!${WORD_CHAR})(?:${BANK_FIELD}${LABEL_GAP}(?:end(?:s|ing)?(?:${LABEL_GAP}(?:with|in))?|${FIELD_QUALIFIER})|ends?\s+(?:with|in)|ending(?:\s+(?:with|in)|(?=\s*:))|last\s+(?:four|4)\s+digits))(?:(?:${SEPARATOR})*${DIGIT}){3,}`,
  'giu',
);
const LABELED_CARD = new RegExp(
  String.raw`((?<!${WORD_CHAR})${CARD_FIELD}(?:${LABEL_GAP}${FIELD_QUALIFIER}|\s*[:#]))(?:${LABEL_GAP}${DIGIT}){3,}`,
  'giu',
);
const PRINTED_BALANCE = new RegExp(
  String.raw`(\b(?:(?:available|current|opening|closing|ledger|outstanding)\s+)?balance\s*[:=])\s*(?:(?:[A-Z]{3}|Rs\.?)\s*)?[-+]?${DIGIT}(?:[.,\p{White_Space}\p{Default_Ignorable_Code_Point}]*${DIGIT})*`,
  'giu',
);
const BANK_FIELDS = [
  LABELED_CARD,
  PRINTED_BALANCE,
  MASKED_SUFFIX,
  LEADING_BANK_MASK,
  PRINTED_NUMBER,
  LAST_DIGITS,
];
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/u;
const FIELD_SPACE = /[\p{White_Space}\p{Cc}]/u;
const NAME_WORD = /[\p{L}\p{M}\p{N}]+/gu;

const ALERT_SIGNATURE = shortcutRegExp(SHORTCUT_ALERT_PATTERN);
const EXPLICIT_CODE = new RegExp(`${OTP_SIGNAL_SOURCE}|${EXPLICIT_CODE_SIGNAL_SOURCE}`, 'iu');
const CODE_INSTRUCTION =
  /\b(?:enter|use|type|key\s+in)\s+(?:(?:the\s+)?code\s+\p{Nd}{4,8}|\p{Nd}{4,8}\s+to\s+(?:approve|verify|authorise|authorize))\b/iu;

function isBankAlert(text: string): boolean {
  return PARSERS.some((parser) => {
    const result = parser.parseSms({
      sender: parser.smsSenders[0] ?? '',
      text,
      receivedAt: '2000-01-01T00:00:00Z',
      timeZone: 'Asia/Colombo',
    });
    return result.type !== 'unrecognised' && result.type !== 'otp';
  });
}

function isBankAlertOrCode(normalized: string, line: string): boolean {
  return (
    EXPLICIT_CODE.test(line) ||
    CODE_INSTRUCTION.test(line) ||
    ALERT_SIGNATURE.test(line) ||
    isBankAlert(normalized)
  );
}

interface Recognition {
  text: string;
  offsets: number[];
}

/** Strip formatting before classifying whitespace. FEFF is both and must not split a field. */
function recognize(source: string): Recognition {
  let text = '';
  const offsets: number[] = [];
  let offset = 0;
  for (const char of source) {
    if (!INVISIBLE.test(char)) {
      text += FIELD_SPACE.test(char) ? ' ' : char;
      for (let unit = 0; unit < char.length; unit += 1) offsets.push(offset + unit);
    }
    offset += char.length;
  }
  return { text, offsets };
}

/** Ordinary written amounts are left intact. Reject recognised bank alerts, fields and codes. */
export function containsPrivateBankText(words: string): boolean {
  const { text } = recognize(words.normalize('NFKC'));
  return isBankAlertOrCode(text, oneLine(text)) || BANK_FIELDS.some((pattern) => text.search(pattern) >= 0);
}

const DIGITS = new RegExp(DIGIT, 'gu');
const MASKS = new RegExp(MASK, 'gu');
const FIVE_DIGITS = /\p{Nd}{5}/u;
const BARE_MASKS = /[*∗•●○∙·]/gu;
const MARKS = /#(?:[\p{White_Space}\p{Pd}\p{Cf}\p{Default_Ignorable_Code_Point}./_−]*#)+/gu;

function scrubGroup(group: string): string {
  const digits = group.match(DIGITS)?.length ?? 0;
  if (digits >= 7 || FIVE_DIGITS.test(group.replaceAll(IGNORABLE, ''))) return '#';
  if (digits >= 4 && group.includes('#')) return '#';
  if (digits > 0 && (group.match(MASKS)?.length ?? 0) >= 2) return '#';
  if (digits === 0 && (group.match(BARE_MASKS)?.length ?? 0) >= 4) return '#';
  return group;
}

interface Redaction {
  start: number;
  end: number;
  replacement: string;
}

function bankFieldRedactions(text: string): Redaction[] {
  const ranges: Redaction[] = [];
  for (const pattern of BANK_FIELDS) {
    for (const field of text.matchAll(pattern)) {
      ranges.push({
        start: field.index,
        end: field.index + field[0].length,
        replacement: `${field[1] ?? ''} #`,
      });
    }
  }
  return ranges.toSorted((a, b) => a.start - b.start || b.end - a.end);
}

/** Replace only matched ranges in the source, preserving joins and marks outside them. */
function redact(source: string, offsets: readonly number[], ranges: readonly Redaction[]): string {
  let last = 0;
  let result = '';
  for (const range of ranges) {
    const start = offsets[range.start] ?? source.length;
    const end = (offsets[range.end - 1] ?? source.length - 1) + 1;
    if (start >= last) result += `${source.slice(last, start)}${range.replacement}`;
    last = Math.max(last, end);
  }
  return result + source.slice(last);
}

/** Any automatically supplied text as the model may see it, at most `maxLength` characters. */
export function scrubText(text: string, maxLength: number, ownerTokens: readonly string[] = []): string {
  const source = text.normalize('NFKC');
  const recognized = recognize(source);
  if (isBankAlertOrCode(recognized.text, oneLine(recognized.text))) return '#';
  if (isStandaloneReference(recognized.text)) return '#';
  const scrubbed = redact(source, recognized.offsets, bankFieldRedactions(recognized.text))
    .trim()
    .replaceAll(GROUP, scrubGroup)
    .replaceAll(MARKS, '#');
  // A removed number may have been attached to a name. Redact names against the final words.
  return plainText(withoutName(scrubbed, ownerTokens), maxLength);
}

export function scrubDescriptor(text: string, ownerTokens: readonly string[] = []): string {
  return scrubText(text, MAX_DESCRIPTOR, ownerTokens);
}

function foldedWord(word: string): string {
  return word.normalize('NFKC').toLowerCase().replaceAll('ς', 'σ').normalize('NFKC');
}

/** Whole display-name words with at least three letters, including any combining marks. */
export function nameTokens(name: string | null): string[] {
  if (name === null) return [];
  const words = recognize(name.normalize('NFKC')).text.match(/[\p{L}\p{M}]+/gu) ?? [];
  const eligible = words.filter((word) => (word.match(/\p{L}/gu)?.length ?? 0) >= 3);
  return [...new Set(eligible.map((word) => foldedWord(word)))];
}

/**
 * Best-effort matching of the owner's name as whole words in any script. A category descriptor
 * marks each name word '#' and folds runs of marks into one; a learning sample (`keepMask`) drops
 * the name words and leaves its masked shapes ('##/##/####') as they were.
 */
export function withoutName(
  text: string,
  tokens: readonly string[],
  opts: { keepMask?: boolean } = {},
): string {
  if (tokens.length === 0) return text;
  const keepMask = opts.keepMask === true;
  const names = new Set(tokens);
  const recognized = recognize(text);
  const ranges: Redaction[] = [];
  for (const word of recognized.text.matchAll(NAME_WORD)) {
    if (names.has(foldedWord(word[0]))) {
      ranges.push({ start: word.index, end: word.index + word[0].length, replacement: keepMask ? '' : '#' });
    }
  }
  // A name word printed one letter at a time ("P E R E R A"), found anywhere inside the run, goes
  // letter by letter, its spaces kept.
  const redacted = replaceInLetterRuns(
    redact(text, recognized.offsets, ranges),
    (letters) => names.has(foldedWord(letters)),
    () => (keepMask ? '' : '#'),
  );
  return keepMask ? redacted : redacted.replaceAll(MARKS, '#');
}
