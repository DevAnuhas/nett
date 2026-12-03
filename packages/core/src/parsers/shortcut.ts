/**
 * What the iPhone Shortcut runs before anything leaves the phone (D-023, D-047), in this order:
 *
 *   1. visible = the text with zero-width characters and soft hyphens removed (Replace Text)
 *   2. checked = visible with the banks' do-not-share footers removed (Replace Text)
 *   3. stop when visible mentions a one-time code (SHORTCUT_OTP_PATTERN), unless it is a
 *      money-moved alert (SHORTCUT_MONEY_ALERT_PATTERN) with nothing code-like left in checked
 *      (SHORTCUT_CODE_LEFT_PATTERN): the server's `isOtp`, step for step, from the same sources
 *   4. stop unless visible matches a bank alert signature (SHORTCUT_ALERT_PATTERN)
 *
 * `shortcutDecision` is the same logic in JavaScript; scripts/shortcut/check-icu.ts runs it in ICU.
 * The phone cannot do what the server's `cleanText` does beyond removing invisible characters: no
 * NFKC (full-width or ligature letters other than the OTP letters, full-width digits) and no
 * whitespace collapsing. The server's `isOtp` stays the backstop for those.
 *
 * Match Text and Replace Text use ICU regular expressions (NSRegularExpression); the repo tests
 * them as JavaScript RegExps. The patterns are written in the subset both engines read alike;
 * `icuSubsetProblems` enforces it in tests:
 *
 *   allowed   literals, `.`, `|`, groups `( )`, lookahead `(?= (?!`, quantifiers `* + ? {n} {n,}
 *             {n,m}` (and lazy `?`), character classes `[...]` / `[^...]` with ranges and escapes,
 *             `\uhhhh`, `\s \S \d \D \w \W \b`, `^` `$`, and one leading `(?i)` (JavaScript:
 *             stripped and passed as the `i` flag).
 *   refused   lookbehind `(?<= (?<!`, named groups and back-references `(?<n> \k<n>`, Unicode
 *             properties `\p{..}`, atomic groups `(?>`, possessive quantifiers `*+ ++ ?+`,
 *             ICU-only escapes `\A \z \Z \Q \E \G \h \R \X \N`, POSIX classes `[[:..:]]`, nested
 *             classes and set operations inside `[...]` (ICU reads `[` `&&` `--` there as set
 *             syntax), and any other inline flag, `(?:` included.
 *   careful   `\d \w \W \b` are Unicode-aware in ICU and ASCII-only in JavaScript, so signatures
 *             and the money-alert pattern spell digits `[0-9]`; elsewhere ICU matching more only
 *             stops more. JavaScript's `\s` also matches U+FEFF and ICU's does not: step 1 removes
 *             it before any `\s` is tested.
 */
import type { BankParser, SmsAlertType } from '../types.ts';
import { PARSERS } from './index.ts';
import {
  CODE_SIGNAL_SOURCE,
  CODE_WORDS_SOURCE,
  MONEY_ALERT_SOURCE,
  OTP_SIGNAL_SOURCE,
  OTP_WARNING_SOURCE,
} from './otp.ts';
import { INVISIBLE_SOURCE } from './shared/text.ts';

/** `(?i)(a|b|…)`: one case-insensitive alternation, as Match Text takes it. */
function anyOf(alternatives: readonly string[]): string {
  if (alternatives.length === 0) throw new RangeError('no alternatives');
  return `(?i)(${alternatives.join('|')})`;
}

/** Step 1: zero-width characters and the soft hyphen, removed (the server's `cleanText` does too). */
export const SHORTCUT_INVISIBLE_PATTERN = INVISIBLE_SOURCE;

/** Step 2: the banks' do-not-share footers ('Get protected -Do not Share OTP'), replaced by a space. */
export const SHORTCUT_FOOTER_PATTERN = `(?i)${OTP_WARNING_SOURCE}`;

/** Step 3: any mention of a one-time code (the server's OTP and code signals). */
export const SHORTCUT_OTP_PATTERN = anyOf([OTP_SIGNAL_SOURCE, CODE_SIGNAL_SOURCE]);

/** Step 3, the exception: a money-moved alert ('LKR 500.00 debited from AC ...'). */
export const SHORTCUT_MONEY_ALERT_PATTERN = `(?i)${MONEY_ALERT_SOURCE}`;

/** Step 3, the exception: anything code-like left once the footers are gone. */
export const SHORTCUT_CODE_LEFT_PATTERN = anyOf([OTP_SIGNAL_SOURCE, CODE_SIGNAL_SOURCE, CODE_WORDS_SOURCE]);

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

/** What the phone's Match Text steps found in one text (steps 3 and 4). */
export interface ShortcutMatches {
  /** visible mentions a one-time code */
  otp: boolean;
  /** visible is a money-moved alert */
  money: boolean;
  /** checked (footers removed) still has something code-like */
  codeLeft: boolean;
  /** visible matches a bank alert signature */
  alert: boolean;
}

export type ShortcutDecision = 'stop_otp' | 'stop_not_alert' | 'send';

/** Steps 3 and 4 from what the Match Text steps found, whichever engine found it. */
export function decide(m: ShortcutMatches): ShortcutDecision {
  if (m.otp && !(m.money && !m.codeLeft)) return 'stop_otp';
  return m.alert ? 'send' : 'stop_not_alert';
}

function replaceAll(pattern: string, text: string, replacement: string): string {
  const once = shortcutRegExp(pattern);
  return text.replaceAll(new RegExp(once.source, `${once.flags}g`), replacement);
}

/** The phone's steps 1 to 4 in JavaScript: the same patterns, in the same order. */
export function shortcutMatches(text: string): ShortcutMatches {
  const visible = replaceAll(SHORTCUT_INVISIBLE_PATTERN, text, '');
  const checked = replaceAll(SHORTCUT_FOOTER_PATTERN, visible, ' ');
  return {
    otp: shortcutRegExp(SHORTCUT_OTP_PATTERN).test(visible),
    money: shortcutRegExp(SHORTCUT_MONEY_ALERT_PATTERN).test(visible),
    codeLeft: shortcutRegExp(SHORTCUT_CODE_LEFT_PATTERN).test(checked),
    alert: shortcutRegExp(SHORTCUT_ALERT_PATTERN).test(visible),
  };
}

/** Whether the phone sends a text, and if not, which step stops it. */
export function shortcutDecision(text: string): ShortcutDecision {
  return decide(shortcutMatches(text));
}

/**
 * "Set it up manually" (a shortcut built by hand): one Replace Text turns the footers and the
 * invisible characters into spaces ('O TP' still reads as OTP), then anything code-like stops it.
 * Simpler than the prebuilt steps, and it sends no one-time code either: a text it sends that the
 * server's isOtp drops mentions an OTP only in a do-not-share footer.
 */
export const SHORTCUT_MANUAL_CLEANUP_PATTERN = `(?i)(${OTP_WARNING_SOURCE}|${INVISIBLE_SOURCE})`;

/** The hand-built steps' decision, in JavaScript. */
export function shortcutManualDecision(text: string): ShortcutDecision {
  const cleaned = replaceAll(SHORTCUT_MANUAL_CLEANUP_PATTERN, text, ' ');
  if (shortcutRegExp(SHORTCUT_CODE_LEFT_PATTERN).test(cleaned)) return 'stop_otp';
  return shortcutRegExp(SHORTCUT_ALERT_PATTERN).test(text) ? 'send' : 'stop_not_alert';
}

/** Every pattern the shortcut runs, by step (the generator and the manifest read these). */
export const SHORTCUT_PATTERNS = {
  invisible: SHORTCUT_INVISIBLE_PATTERN,
  footer: SHORTCUT_FOOTER_PATTERN,
  otp: SHORTCUT_OTP_PATTERN,
  moneyAlert: SHORTCUT_MONEY_ALERT_PATTERN,
  codeLeft: SHORTCUT_CODE_LEFT_PATTERN,
  alert: SHORTCUT_ALERT_PATTERN,
} as const;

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
