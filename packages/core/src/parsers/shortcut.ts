/**
 * The patterns the iPhone Shortcut runs before anything leaves the phone (D-023, D-047):
 *
 *   1. SHORTCUT_OTP_PATTERN   matches -> stop. One-time codes never leave the phone.
 *   2. SHORTCUT_ALERT_PATTERN no match -> stop. Personal messages never leave the phone.
 *
 * Both run in the Shortcuts "Match Text" action, which uses ICU regular expressions
 * (NSRegularExpression), and in this repo's tests and pages as JavaScript RegExps. They are written
 * in the subset both engines read the same way; `icuSubsetProblems` enforces it in tests:
 *
 *   allowed   literals, `.`, `|`, groups `( )`, quantifiers `* + ? {n} {n,} {n,m}` (and lazy `?`),
 *             character classes `[...]` / `[^...]` with ranges and escapes, `\s \S \d \D \w \W \b`,
 *             `^` `$`, and one leading `(?i)` (JavaScript: stripped and passed as the `i` flag).
 *   refused   lookbehind `(?<= (?<!`, named groups and back-references `(?<n> \k<n>`, Unicode
 *             properties `\p{..}`, atomic groups `(?>`, possessive quantifiers `*+ ++ ?+`,
 *             ICU-only escapes `\A \z \Z \Q \E \G \h \R \X \N`, POSIX classes `[[:..:]]`, nested
 *             classes and set operations inside `[...]` (ICU reads `[` `&&` `--` there as set
 *             syntax), and any other inline flag.
 *   careful   `\d \w \W \b` are Unicode-aware in ICU and ASCII-only in JavaScript. Bank alerts are
 *             ASCII, so signatures spell digits `[0-9]`; the OTP pattern may use `\d` (ICU matching
 *             more there only drops more).
 */
import type { BankParser, SmsAlertType } from '../types.ts';
import { PARSERS } from './index.ts';

/**
 * One-time codes, in every phrasing the server's `isOtp` drops (D-023, D-030). A bare "OTP" is not
 * enough (Sampath debits end "Get protected -Do not Share OTP"): it needs a code-like neighbour.
 * The server still runs `isOtp` before storing anything, as the backstop.
 */
const OTP_ALTERNATIVES = [
  // OTP spelled out or abbreviated, next to the code or the words around it.
  String.raw`one[\s-]*time[\s-]*(pass|pin|code)`,
  String.raw`verification[\s-]*code`,
  String.raw`pass[\s-]?code`,
  String.raw`o\.t\.p`,
  String.raw`otp\s*[:#]?\s*\d`,
  String.raw`(following|your)\s+otp`,
  String.raw`otp\s*(is|:)`,
  String.raw`otp\s+at\s+merchant`,
  // One-time codes that never say OTP.
  String.raw`(authenti(cation|cate)|security|secure|log[\s-]?in|sign[\s-]?in|access|confirmation)[\s-]*(code|pin|password)`,
  String.raw`\bis\s+your\b[^.\n]{0,30}\b(code|pin|password)\b`,
  String.raw`(share|disclose|reveal|give)\s+(this|the|your)\s+(code|pin)\b`,
  String.raw`\btan\b\W{0,3}\d{4,8}\b`,
] as const;

/** `(?i)(a|b|…)`: one case-insensitive alternation, as Match Text takes it. */
function anyOf(alternatives: readonly string[]): string {
  if (alternatives.length === 0) throw new RangeError('no alternatives');
  return `(?i)(${alternatives.join('|')})`;
}

export const SHORTCUT_OTP_PATTERN = anyOf(OTP_ALTERNATIVES);

export interface AlertSignature {
  bankCode: string;
  type: SmsAlertType;
  signature: string;
}

/** Every alert type (a Record, so a new ParsedSms alert type cannot be left out). */
const ALERT_TYPES: Readonly<Record<SmsAlertType, true>> = {
  card_purchase: true,
  atm_withdrawal: true,
  account_credit: true,
  transfer_out: true,
  declined: true,
  cancelled: true,
};

export function isSmsAlertType(type: string): type is SmsAlertType {
  return Object.hasOwn(ALERT_TYPES, type);
}

/** Every content signature of every registered bank, in registry order. */
export function alertSignatures(parsers: readonly BankParser[] = PARSERS): AlertSignature[] {
  const out: AlertSignature[] = [];
  for (const p of parsers) {
    for (const [type, signatures] of Object.entries(p.smsAlertSignatures)) {
      if (!isSmsAlertType(type)) continue;
      for (const signature of signatures ?? []) out.push({ bankCode: p.bankCode, type, signature });
    }
  }
  return out;
}

/** One pattern matching any bank alert any registered parser reads (duplicates removed). */
export function shortcutAlertPattern(parsers: readonly BankParser[] = PARSERS): string {
  return anyOf([...new Set(alertSignatures(parsers).map((s) => s.signature))]);
}

export const SHORTCUT_ALERT_PATTERN = shortcutAlertPattern();

/** Marks the Shortcut's test alert: ingest answers `test`, marks the device heard and stores nothing. */
export const SHORTCUT_TEST_MARKER = 'NETT-TEST';

/**
 * What "Send a test" runs the Shortcut with (and what the user may text themselves): a ComBank
 * purchase in the bank's exact format, so the phone's filter passes it, with the test marker as
 * the merchant. It never becomes a transaction.
 */
export const SHORTCUT_TEST_ALERT = `Dear Cardholder, Purchase at ${SHORTCUT_TEST_MARKER} CONNECTION CHECK for LKR 1.00 on 01/01/26 12:00 PM has been authorised on your debit card ending #0000.`;

/** True when the text carries the test marker as a word of its own (not inside a longer token). */
export function isShortcutTestAlert(text: string): boolean {
  return /(?:^|[^a-z0-9-])nett-test(?:$|[^a-z0-9-])/iu.test(text);
}

/** A Match Text pattern as a JavaScript RegExp (the leading `(?i)` becomes the `i` flag). */
export function shortcutRegExp(pattern: string): RegExp {
  const insensitive = pattern.startsWith('(?i)');
  return new RegExp(insensitive ? pattern.slice(4) : pattern, insensitive ? 'iu' : 'u');
}

const REFUSED: readonly { find: RegExp; why: string }[] = [
  { find: /\(\?<[=!]/u, why: 'lookbehind' },
  { find: /\(\?P?<[a-z]/iu, why: 'named group' },
  { find: /\\k</u, why: 'named back-reference' },
  { find: /\\[pP]\{/u, why: 'Unicode property escape' },
  { find: /\(\?>/u, why: 'atomic group' },
  { find: /[^\\][*+?}][+]/u, why: 'possessive quantifier' },
  { find: /\\[AzZQEGhHRXN]/u, why: 'ICU-only escape' },
  { find: /\[\[:/u, why: 'POSIX class' },
];

/** Problems inside character classes: nested `[`, and `&&` / `--` (ICU set operations). */
function classProblems(source: string): string[] {
  const problems: string[] = [];
  let inClass = false;
  for (let i = 0; i < source.length; i += 1) {
    const c = source.charAt(i);
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (!inClass) {
      if (c === '[') inClass = true;
      continue;
    }
    if (c === ']') inClass = false;
    else if (c === '[') problems.push(`nested class at ${i}`);
    else if ((c === '&' || c === '-') && source.charAt(i + 1) === c) problems.push(`set operation at ${i}`);
  }
  return problems;
}

/** Why `pattern` may behave differently in ICU and JavaScript (empty when it is in the subset). */
export function icuSubsetProblems(pattern: string): string[] {
  const body = pattern.startsWith('(?i)') ? pattern.slice(4) : pattern;
  const problems = REFUSED.filter((r) => r.find.test(body)).map((r) => r.why);
  if (/\(\?[a-z-]*[:)]/iu.test(body)) problems.push('inline flag other than a leading (?i)');
  problems.push(...classProblems(body));
  try {
    shortcutRegExp(pattern);
  } catch (error) {
    problems.push(`not a JavaScript RegExp: ${error instanceof Error ? error.message : String(error)}`);
  }
  return problems;
}
