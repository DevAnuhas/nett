/**
 * Learned SMS templates (docs/learned-formats.md §3.3, §5; D-131). The model reads ONE masked
 * example of a sender's wording and marks its slots; code turns that into one anchored regular
 * expression and reads every later message of that wording itself. The model never sees a digit
 * and never sees a one-time code or a security message: they are dropped first.
 *
 * Confidence (§5): a template is refused when it learns no direction, more or less than one amount,
 * or no merchant where one is needed, so an unsure reading never becomes a template. A message the
 * template matches but whose amount, account or date does not read is `unsure`, never guessed.
 * Pure, never throws.
 */
import { normalizeMerchant } from '../parsers/merchant.ts';
import { instantToLocal, localToIso, parseIsoInstant } from '../parsers/shared/dates.ts';
import { accountRefFromPrinted, parseClock, positiveMoney } from '../parsers/shared/sms.ts';
import { cleanText } from '../parsers/shared/text.ts';
import type { AccountRef, Currency, Money, ParsedSms } from '../types.ts';
import { DATE_FORMATS, readDate } from './dates.ts';
import type { DateFormat } from './dates.ts';
import { maskValues } from './sample.ts';
import { IN_WORDS, isSecurityText, moneyFigures, OUT_WORDS, WITHDRAWAL_WORDS } from './sms-filter.ts';
import { normalizeSender } from '../sender.ts';

export const SMS_TEMPLATE_SCHEMA = 1;
/** Longer messages are not learned (bank alerts are short; anything longer is not one). */
export const MAX_SMS_EXAMPLE = 400;

export const SMS_KINDS = [
  'card_purchase',
  'atm_withdrawal',
  'account_credit',
  'transfer_out',
  'declined',
] as const;
export type SmsKind = (typeof SMS_KINDS)[number];

export const SLOT_NAMES = [
  'amount',
  'currency',
  'account',
  'merchant',
  'date',
  'time',
  'balance',
  'other',
] as const;
export type SlotName = (typeof SLOT_NAMES)[number];

/** The model's answer for one masked message. `text` is the slot exactly as the masked example prints it. */
export interface SmsTemplateOutput {
  is_transaction: boolean;
  kind: SmsKind | null;
  slots: { name: SlotName; text: string }[];
}

export type SmsPart = { lit: string } | { slot: SlotName };

export interface SmsTemplate {
  schema: typeof SMS_TEMPLATE_SCHEMA;
  /** The sender, in normalizeSender's one form (D-132). */
  sender: string;
  kind: SmsKind;
  parts: SmsPart[];
  /** The currency slot names it, or it is fixed (the account's when learned). */
  currency: { kind: 'slot' } | { kind: 'fixed'; code: Currency };
  /** Inferred from the real example, never by the model; null without a date slot. */
  dateFormat: DateFormat | null;
}

// ------------------------------------------------------------------------------------------
// Before anything is learned: the filter and the mask
// ------------------------------------------------------------------------------------------

/** A bound sender's filter, and what it is built from (D-132): formats/sms-filter.ts. */
export { boundSmsDrop, isCodeForEverySender, isSecurityText, smsDropFor } from './sms-filter.ts';
export type { SmsDrop } from './sms-filter.ts';

/**
 * The example as the model sees it, or null when it must not go: single-spaced, every number
 * character '#' and every letter of a month or day name '@' (sample.ts `maskValues`).
 */
export function maskSmsExample(text: string): string | null {
  const t = cleanText(text);
  if (t === '' || t.length > MAX_SMS_EXAMPLE || isSecurityText(t)) return null;
  return maskValues(t);
}

// ------------------------------------------------------------------------------------------
// Resolving the answer into a template
// ------------------------------------------------------------------------------------------

export type SmsResolveFailure =
  | 'not_a_transaction'
  | 'invalid_template' // shape, a slot not in the example, a required slot missing
  | 'no_match' // the template does not read the real message it was learned from
  | 'unsure'; // it reads it, but the amount, date or account does not

/** What a reading got before it stopped being sure: each part null when it did not read. */
export interface SmsFacts {
  amount: Money | null;
  occurredAt: string | null;
  merchant: string | null;
  account: AccountRef | null;
}

/** Which way the money went, as the template's kind or the bank's own words say; null: neither says. */
export type SmsDirection = 'out' | 'in' | null;

/** An unsure reading's facts, likely direction and kind: what the person is asked to confirm (D-132). */
export interface SmsUnsureReading {
  facts: SmsFacts;
  direction: SmsDirection;
  /** The kind the template or the answer gave (an ATM answer posts as a withdrawal); null: none. */
  smsKind: SmsKind | null;
}

/**
 * The account of a bound sender's message whose wording names none: its binding says which, so it
 * is never routed by (D-132). Only a sender the person bound can learn such a wording.
 */
export const NO_ACCOUNT: AccountRef = { kind: 'account_number', value: '' };

/** At most this many free-text slots (merchant, balance, other): each is a lazy match. */
const MAX_FREE_TEXT_SLOTS = 3;

export type SmsResolveResult =
  | { ok: true; template: SmsTemplate; parsed: ParsedSms }
  | {
      ok: false;
      failure: SmsResolveFailure;
      detail: string;
      reading?: SmsUnsureReading;
      /** Why nothing is asked: its amount could be the balance or a fee (`checkAmount`). */
      unsureOf?: 'amount';
    };

const MAX_SLOTS = 12;
const MAX_SLOT_TEXT = 120;
/** A template must have wording: this many letters outside its slots at least. */
const MIN_LITERAL_LETTERS = 8;
const LETTER = /\p{L}/gu;

class SmsRefusalError extends Error {
  readonly failure: SmsResolveFailure;
  /** Whether the person may be asked what the refused wording read (false: it would be a guess). */
  readonly ask: boolean;
  constructor(failure: SmsResolveFailure, detail: string, ask: boolean) {
    super(detail);
    this.name = 'SmsRefusalError';
    this.failure = failure;
    this.ask = ask;
  }
}

function refuse(detail: string, failure: SmsResolveFailure = 'invalid_template'): never {
  throw new SmsRefusalError(failure, detail, true);
}

/**
 * An unsure refusal whose reading would be a guess shown as fact: the message is not asked about,
 * so it stays unread, listed and counted, and can be learned again (D-132).
 */
function refuseWithoutAsking(detail: string): never {
  throw new SmsRefusalError('unsure', detail, false);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The answer's shape, exactly. */
export function readSmsOutput(value: unknown): SmsTemplateOutput {
  if (!isRecord(value)) refuse('answer');
  const keys = Object.keys(value).toSorted();
  if (keys.join(',') !== 'is_transaction,kind,slots') refuse('answer keys');
  if (typeof value.is_transaction !== 'boolean') refuse('is_transaction');
  const { kind, slots } = value;
  if (kind !== null && !SMS_KINDS.some((k) => k === kind)) refuse('kind');
  if (!Array.isArray(slots) || slots.length > MAX_SLOTS) refuse('slots');
  return {
    is_transaction: value.is_transaction,
    kind: kind === null ? null : (SMS_KINDS.find((k) => k === kind) ?? refuse('kind')),
    slots: slots.map((s: unknown) => {
      if (!isRecord(s) || Object.keys(s).toSorted().join(',') !== 'name,text') refuse('slot keys');
      const name = SLOT_NAMES.find((n) => n === s.name) ?? refuse('slot name');
      if (typeof s.text !== 'string' || s.text === '' || s.text.length > MAX_SLOT_TEXT) refuse('slot text');
      return { name, text: s.text };
    }),
  };
}

function count(slots: readonly { name: SlotName }[], name: SlotName): number {
  return slots.filter((s) => s.name === name).length;
}

/** Slots read as free text, up to the wording after them. */
const LAZY: ReadonlySet<SlotName> = new Set(['merchant', 'balance', 'other']);

/**
 * What each kind needs, so an unsure answer never becomes a template. A bound sender's wording may
 * name no account: the binding says which.
 */
function checkSlots(kind: SmsKind, slots: readonly { name: SlotName }[], bound: boolean): void {
  if (count(slots, 'amount') !== 1) refuse('exactly one amount');
  for (const once of ['currency', 'account', 'merchant', 'date', 'time', 'balance'] as const) {
    if (count(slots, once) > 1) refuse(`at most one ${once}`);
  }
  if (slots.filter((s) => LAZY.has(s.name)).length > MAX_FREE_TEXT_SLOTS) refuse('too many free-text slots');
  if (kind !== 'declined' && count(slots, 'account') !== 1 && !(bound && count(slots, 'account') === 0)) {
    refuse('an account');
  }
  if ((kind === 'card_purchase' || kind === 'declined') && count(slots, 'merchant') !== 1) {
    refuse('a merchant');
  }
  if (count(slots, 'time') === 1 && count(slots, 'date') === 0) refuse('a time needs a date');
}

/**
 * The bank's own words must agree with the direction the model learned: a single message has no
 * running balance to prove its sign, so the wording does. Only ever refuses: a template whose words
 * say the other direction, or say none, is unsure and never saved.
 */
const DECLINE_WORDS = /\b(?:declined|rejected|unsuccessful|failed|insufficient)\b/iu;

function literalWords(parts: readonly SmsPart[]): string {
  return parts.map((p) => ('lit' in p ? p.lit : ' ')).join(' ');
}

/** Which way the bank's own words say the money went: one way only, or null. */
function wordsDirection(parts: readonly SmsPart[]): SmsDirection {
  const words = literalWords(parts);
  const out = OUT_WORDS.test(words);
  const into = IN_WORDS.test(words);
  if (DECLINE_WORDS.test(words) || out === into) return null;
  return out ? 'out' : 'in';
}

function checkDirection(kind: SmsKind, parts: readonly SmsPart[]): void {
  const words = literalWords(parts);
  const out = OUT_WORDS.test(words);
  const into = IN_WORDS.test(words);
  const declined = DECLINE_WORDS.test(words);
  let fits = out && !into && !declined;
  if (kind === 'declined') fits = declined;
  if (kind === 'account_credit') fits = into && !out && !declined;
  // A withdrawal posts as cash: only a wording whose own words name one ('ATM', 'withdrawn').
  if (kind === 'atm_withdrawal') fits &&= WITHDRAWAL_WORDS.test(words);
  if (!fits) refuse(`the message's own words do not say ${kind}`, 'unsure');
}

/**
 * The kind a refused wording's question carries (D-132): a withdrawal only when the bank's own words
 * name one, so an "out" answer posts cash; otherwise none, and the answer alone gives the direction.
 */
function refusedKind(kind: SmsKind | null, parts: readonly SmsPart[]): SmsKind | null {
  return kind === 'atm_withdrawal' && WITHDRAWAL_WORDS.test(literalWords(parts)) ? kind : null;
}

/** The example cut into literal wording and slots, left to right; every slot must be found in order. */
function partsOf(masked: string, slots: readonly { name: SlotName; text: string }[]): SmsPart[] {
  const parts: SmsPart[] = [];
  let at = 0;
  for (const slot of slots) {
    const found = masked.indexOf(slot.text, at);
    if (found === -1) refuse(`the ${slot.name} slot is not in the example after what came before it`);
    const previous = parts.at(-1);
    const between = masked.slice(at, found);
    if (
      between.trim() === '' &&
      previous !== undefined &&
      'slot' in previous &&
      (LAZY.has(previous.slot) || LAZY.has(slot.name))
    ) {
      // 'LKR1,250.00' is fine; a free-text slot needs words around it to know where it ends, or
      // matching a long message nearly like it takes ever longer.
      refuse('a free-text slot with no wording between it and the next');
    }
    if (found > at) parts.push({ lit: between });
    parts.push({ slot: slot.name });
    at = found + slot.text.length;
  }
  if (at < masked.length) parts.push({ lit: masked.slice(at) });
  let letters = 0;
  for (const p of parts) if ('lit' in p) letters += p.lit.match(LETTER)?.length ?? 0;
  if (letters < MIN_LITERAL_LETTERS) refuse('the template has too little wording of its own');
  return parts;
}

const SLOT_PATTERN: Readonly<Record<SlotName, string>> = {
  amount: String.raw`[0-9][0-9,]*(?:\.[0-9]{1,3})?`,
  currency: String.raw`[A-Za-z]{3}|Rs\.?`,
  account: String.raw`[0-9Xx*#•.\-]*[0-9]{3,}`,
  merchant: String.raw`.{1,${MAX_SLOT_TEXT}}?`,
  date: String.raw`[0-9]{1,4}[/.\-][0-9]{1,2}[/.\-][0-9]{2,4}|[0-9]{1,2}[\s\-][A-Za-z]{3,9}[\s\-][0-9]{2,4}`,
  time: String.raw`[0-9]{1,2}[:.][0-9]{2}(?:[:.][0-9]{2})?(?:\s?[AaPp][Mm])?`,
  balance: String.raw`.{1,${MAX_SLOT_TEXT}}?`,
  other: String.raw`.{1,${MAX_SLOT_TEXT}}?`,
};

function escapeLiteral(lit: string): string {
  return lit
    .split(/(?<space>\s+)/u)
    .map((piece) =>
      /^\s+$/u.test(piece)
        ? String.raw`\s+`
        : // A '#' is a masked character of a word with a number in it (a digit, or a letter beside
          // one: 'FT1234AB'), of an email address, or a '#' the bank printed ('ending #1234'). An '@'
          // is a masked letter of a month or day name in any script ('on @@@' reads 'on Sat';
          // Sinhala and Tamil vowel signs are marks), or an '@' printed. A run of either is one masked
          // word, so it reads a word of any length ('Sat' learned reads 'Tuesday').
          piece
            .replaceAll(/[.*+?^${}()|[\]\\/]/gu, String.raw`\$&`)
            .replaceAll(/#+/gu, String.raw`[\p{L}\p{M}\p{N}#]+`)
            .replaceAll(/@+/gu, String.raw`[\p{L}\p{M}\p{Cf}@]+`),
    )
    .join('');
}

/** The template as one anchored regular expression, a named group per slot. */
export function compileSms(parts: readonly SmsPart[]): RegExp {
  const used = new Map<string, number>();
  const body = parts
    .map((p) => {
      if ('lit' in p) return escapeLiteral(p.lit);
      const n = (used.get(p.slot) ?? 0) + 1;
      used.set(p.slot, n);
      return `(?<${p.slot}${n}>${SLOT_PATTERN[p.slot]})`;
    })
    .join('');
  return new RegExp(`^\\s*${body}\\s*$`, 'u');
}

/** One-argument read of a group. */
function group(match: RegExpExecArray, name: SlotName): string | null {
  return match.groups?.[`${name}1`]?.trim() ?? null;
}

/** The date's local day in the owner's zone, for choosing a date format by the receive day. */
function receivedDay(receivedAt: string, timeZone: string): string | null {
  const ms = parseIsoInstant(receivedAt);
  if (ms === null) return null;
  const l = instantToLocal(ms, timeZone);
  return `${l.year}-${String(l.month).padStart(2, '0')}-${String(l.day).padStart(2, '0')}`;
}

function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

/**
 * The format of one printed date: the formats that read it as a day within 3 days of when it
 * arrived. One date (several formats agreeing on it) is the answer; none or two dates is unsure.
 */
function inferSmsDateFormat(text: string, around: string): DateFormat | null {
  const readings = DATE_FORMATS.flatMap((format) => {
    if (format === 'excel') return [];
    const date = readDate(text, format, false);
    return date !== null && daysApart(date, around) <= 3 ? [{ format, date }] : [];
  });
  const dates = new Set(readings.map((r) => r.date));
  const [first] = readings;
  return dates.size === 1 && first !== undefined ? first.format : null;
}

export interface SmsContext {
  sender: string;
  receivedAt: string;
  timeZone: string;
  /** The currency of the account the sender is for, used when the message names none. */
  currency: Currency;
  /** The person bound this sender to an account: its wording may name none (NO_ACCOUNT). */
  bound?: boolean;
}

/** The account a slot names: a full number, a masked suffix, or the last four of a card. */
function accountOf(text: string | null, kind: SmsKind): AccountRef | null {
  if (text === null) return null;
  const digits = /(?<d>[0-9]{3,})$/u.exec(text.trim())?.groups?.d;
  if (digits === undefined) return null;
  if (kind === 'card_purchase' || kind === 'atm_withdrawal' || kind === 'declined') {
    return digits.length >= 4 ? { kind: 'card_last4', value: digits.slice(-4) } : null;
  }
  return (
    accountRefFromPrinted(text.replaceAll(/[\s.\-•]/gu, '')) ?? { kind: 'account_suffix', value: digits }
  );
}

/** When it happened: the printed date and time in the owner's zone, else when it arrived. */
function occurredAt(match: RegExpExecArray, template: SmsTemplate, ctx: SmsContext): string | null {
  const dateText = group(match, 'date');
  if (dateText === null || template.dateFormat === null) return ctx.receivedAt;
  const date = readDate(dateText, template.dateFormat, false);
  if (date === null) return null;
  const timeText = group(match, 'time');
  const meridiem = /(?<m>[AaPp][Mm])$/u.exec(timeText ?? '')?.groups?.m;
  const clock =
    timeText === null
      ? { hour: 0, minute: 0, second: 0 }
      : parseClock(timeText.replace(/\s?[AaPp][Mm]$/u, ''), meridiem);
  if (clock === null) return null;
  const [year, month, day] = date.split('-').map(Number);
  return localToIso({ year: year ?? 0, month: month ?? 0, day: day ?? 0, ...clock }, ctx.timeZone);
}

export type SmsRead =
  | { kind: 'read'; parsed: ParsedSms }
  | { kind: 'no_match' }
  | ({ kind: 'unsure'; reason: 'amount' | 'account' | 'date' } & SmsUnsureReading);

function hasSlot(template: Pick<SmsTemplate, 'parts'>, name: SlotName): boolean {
  return template.parts.some((p) => 'slot' in p && p.slot === name);
}

/** The direction a kind of message means. */
function kindDirection(kind: SmsKind): SmsDirection {
  if (kind === 'account_credit') return 'in';
  return kind === 'declined' ? null : 'out';
}

function build(match: RegExpExecArray, template: SmsTemplate, ctx: SmsContext): SmsRead {
  const currency =
    template.currency.kind === 'slot' ? (group(match, 'currency') ?? '') : template.currency.code;
  const amount = positiveMoney(currency, group(match, 'amount') ?? '');
  const at = occurredAt(match, template, ctx);
  const account =
    accountOf(group(match, 'account'), template.kind) ??
    (ctx.bound === true && !hasSlot(template, 'account') ? NO_ACCOUNT : null);
  const merchantRaw = group(match, 'merchant') ?? '';
  const unsure = (reason: 'amount' | 'account' | 'date'): SmsRead => ({
    kind: 'unsure',
    reason,
    facts: { amount, occurredAt: at, merchant: merchantRaw === '' ? null : merchantRaw, account },
    direction: kindDirection(template.kind),
    smsKind: template.kind,
  });
  if (amount === null) return unsure('amount');
  if (at === null) return unsure('date');
  if (template.kind === 'declined') {
    return {
      kind: 'read',
      parsed: {
        type: 'declined',
        account,
        merchantRaw,
        merchant: normalizeMerchant(merchantRaw),
        amount,
        occurredAt: at,
      },
    };
  }
  if (account === null) return unsure('account');
  switch (template.kind) {
    case 'card_purchase': {
      const merchant = normalizeMerchant(merchantRaw);
      return {
        kind: 'read',
        parsed: {
          type: 'card_purchase',
          account,
          merchantRaw,
          merchant,
          amount,
          occurredAt: at,
          channel: 'card',
        },
      };
    }
    case 'atm_withdrawal': {
      return {
        kind: 'read',
        parsed: {
          type: 'atm_withdrawal',
          account,
          location: merchantRaw,
          amount,
          occurredAt: at,
          feeFolded: false,
        },
      };
    }
    case 'account_credit': {
      return {
        kind: 'read',
        parsed: { type: 'account_credit', account, amount, occurredAt: at, channel: 'learned' },
      };
    }
    case 'transfer_out': {
      return { kind: 'read', parsed: { type: 'transfer_out', account, amount, occurredAt: at } };
    }
    default: {
      return { kind: 'no_match' };
    }
  }
}

/** Reads a message with a saved template, deterministically. */
export function applySmsTemplate(template: SmsTemplate, text: string, ctx: SmsContext): SmsRead {
  if (normalizeSender(ctx.sender) !== template.sender) return { kind: 'no_match' };
  const match = compileSms(template.parts).exec(cleanText(text));
  return match === null ? { kind: 'no_match' } : build(match, template, ctx);
}

/** A step's refusal: what is said of it, and whether its reading may be asked about. */
interface Refused {
  ok: false;
  failure: SmsResolveFailure;
  detail: string;
  ask: boolean;
}

/** Runs a resolving step: a refusal becomes its failure, anything unexpected `invalid_template`. */
function guarded<T>(step: () => T): { ok: true; value: T } | Refused {
  try {
    return { ok: true, value: step() };
  } catch (error) {
    if (error instanceof SmsRefusalError) {
      return { ok: false, failure: error.failure, detail: error.message, ask: error.ask };
    }
    return { ok: false, failure: 'invalid_template', detail: 'unexpected', ask: true };
  }
}

/** A refusal as the resolver says it. */
function refusal(refused: Refused): Extract<SmsResolveResult, { ok: false }> {
  const said = { ok: false as const, failure: refused.failure, detail: refused.detail };
  // Only the amount check refuses without asking.
  return refused.ask ? said : { ...said, unsureOf: 'amount' };
}

/** An answer cut against its example: its kind (null when it gave none), slots and wording. */
interface Shape {
  kind: SmsKind | null;
  transaction: boolean;
  slots: readonly { name: SlotName; text: string }[];
  parts: SmsPart[];
  masked: string;
}

/**
 * The answer cut into wording and slots; null only for a clean "not a transaction" (no kind, no
 * slot). An answer that contradicts itself is cut too, so it can be asked about.
 */
function shapeOf(answer: unknown, masked: string): Shape | null {
  const out = readSmsOutput(answer);
  if (!out.is_transaction && out.kind === null && out.slots.length === 0) return null;
  return {
    kind: out.kind,
    transaction: out.is_transaction,
    slots: out.slots,
    parts: partsOf(masked, out.slots),
    masked,
  };
}

/**
 * The slots whose printed numbers are read past before the money figures left over are counted:
 * the account, date and time (never money) and the amount and balance themselves.
 */
const READ_PAST = /^(?:account|date|time|amount|balance)\d+$/u;
/** Words that name a balance: an amount right after them is the balance, never what moved. */
const BALANCE_WORDS = /\b(?:avl|avbl|avail(?:able)?|bal|balance)\b/iu;
const SPACES = /\s+/u;

function slotAt(parts: readonly SmsPart[], name: SlotName): number {
  return parts.findIndex((p) => 'slot' in p && p.slot === name);
}

/** The last few words printed before a part, slots read past ('Avl Bal LKR' before an amount). */
function wordsBefore(parts: readonly SmsPart[], at: number): string {
  return literalWords(parts.slice(0, at)).trim().split(SPACES).slice(-3).join(' ');
}

/**
 * The amount is what moved, never the balance or a fee (D-132). The wording is never saved, and
 * nothing is asked (every option would carry a guess as the amount), when:
 * - the balance is marked before the amount (the two swapped);
 * - the words just before the amount name a balance ('Avl Bal LKR');
 * - a money figure is left over once the account, date, time, amount and balance are read past (a
 *   second amount, a fee): counted on the real message the template reads, however it is printed
 *   ('LKR 2500.00', 'LKR 2,500', 'LKR2500').
 */
function checkAmount(shape: Shape, text: string): void {
  const amountAt = slotAt(shape.parts, 'amount');
  const balanceAt = slotAt(shape.parts, 'balance');
  if (balanceAt !== -1 && balanceAt < amountAt) {
    refuseWithoutAsking('the balance is marked before the amount');
  }
  if (BALANCE_WORDS.test(wordsBefore(shape.parts, amountAt))) {
    refuseWithoutAsking('the words before the amount name a balance');
  }
  const read = new RegExp(compileSms(shape.parts).source, 'du').exec(text);
  let rest = text;
  for (const [name, at] of Object.entries(read?.indices?.groups ?? {})) {
    if (at !== undefined && READ_PAST.test(name)) {
      rest = `${rest.slice(0, at[0])}${' '.repeat(at[1] - at[0])}${rest.slice(at[1])}`;
    }
  }
  if (moneyFigures(rest).length > 0) {
    refuseWithoutAsking('a money figure is printed besides the amount and the balance');
  }
}

/** The template a shape makes, read against the real message: one sure reading, or a refusal. */
function checkedTemplate(
  shape: Shape,
  text: string,
  ctx: SmsContext,
): { template: SmsTemplate; parsed: ParsedSms } {
  const { kind } = shape;
  if (!shape.transaction || kind === null) {
    refuse('the answer says both that it is and is not a transaction', 'unsure');
  }
  checkSlots(kind, shape.slots, ctx.bound === true);
  checkDirection(kind, shape.parts);
  const real = cleanText(text);
  const match = compileSms(shape.parts).exec(real);
  if (match === null) refuse('the template does not read the message it was learned from', 'no_match');
  checkAmount(shape, real);
  const template = templateOf(shape, kind, match, ctx);
  const dateText = group(match, 'date');
  if (dateText !== null && template.dateFormat === null) {
    refuse('the date reads two ways, or not near when it arrived', 'unsure');
  }
  const read = build(match, template, ctx);
  if (read.kind !== 'read') {
    const why = read.kind === 'unsure' ? read.reason : 'no match';
    refuse(`the real message does not read: ${why}`, 'unsure');
  }
  return { template, parsed: read.parsed };
}

function templateOf(shape: Shape, kind: SmsKind, match: RegExpExecArray, ctx: SmsContext): SmsTemplate {
  const dateText = group(match, 'date');
  const around = receivedDay(ctx.receivedAt, ctx.timeZone);
  return {
    schema: SMS_TEMPLATE_SCHEMA,
    sender: normalizeSender(ctx.sender),
    kind,
    parts: shape.parts,
    currency: count(shape.slots, 'currency') === 1 ? { kind: 'slot' } : { kind: 'fixed', code: ctx.currency },
    dateFormat: dateText === null || around === null ? null : inferSmsDateFormat(dateText, around),
  };
}

/**
 * The kind a refused wording's facts are read as (D-132), which decides whether its digits are a card
 * or an account. The answer's kind when the bank's words say its direction (and, for a withdrawal,
 * name one): a card debit refused for its merchant keeps its card, a transfer its account. Otherwise
 * what the words' direction gives: money in; a withdrawal they name; a purchase when the answer
 * marked a merchant, else a transfer. When the words give no direction, the answer's kind, or a
 * purchase.
 */
function readingKind(shape: Shape): SmsKind {
  const direction = wordsDirection(shape.parts);
  const answered = shape.kind;
  const namesWithdrawal = WITHDRAWAL_WORDS.test(literalWords(shape.parts));
  const agrees =
    answered !== null &&
    answered !== 'declined' &&
    kindDirection(answered) === direction &&
    (answered !== 'atm_withdrawal' || namesWithdrawal);
  if (agrees) return answered;
  if (direction === 'in') return 'account_credit';
  if (direction === 'out' && namesWithdrawal) return 'atm_withdrawal';
  if (direction === 'out') return hasSlot(shape, 'merchant') ? 'card_purchase' : 'transfer_out';
  return answered ?? 'card_purchase';
}

/**
 * What a refused wording still read of its own message, for the question the person is asked
 * (D-132): the facts its slots read, and the direction the bank's own words give (never the
 * model's, which may be what was refused). Null when the wording does not read the message. When
 * its amount could be the balance or a fee, `checkAmount` refuses, and nothing is asked.
 */
function refusedReading(shape: Shape, text: string, ctx: SmsContext): SmsUnsureReading | null {
  const real = cleanText(text);
  const match = compileSms(shape.parts).exec(real);
  if (match === null) return null;
  // Its amount must be what moved, as for a saved wording: else asking would show the balance or
  // a fee as the amount, so the message stays unread instead.
  // Thrown on to the resolver, which asks nothing and records why.
  checkAmount(shape, real);
  // The facts its slots read, as the bank's own words give them (its card is a card).
  const read = build(match, templateOf(shape, readingKind(shape), match, ctx), ctx);
  const direction = wordsDirection(shape.parts);
  const smsKind = refusedKind(shape.kind, shape.parts);
  if (read.kind === 'unsure') return { facts: read.facts, direction, smsKind };
  if (read.kind === 'no_match') return null;
  const { parsed } = read;
  // The merchant from its slot, whatever kind the refused answer said (a credit carries none).
  const merchant = group(match, 'merchant');
  const account = 'account' in parsed ? parsed.account : null;
  const facts = {
    amount: 'amount' in parsed ? parsed.amount : null,
    occurredAt: 'occurredAt' in parsed ? parsed.occurredAt : null,
    merchant,
    account,
  };
  return { facts, direction, smsKind };
}

/**
 * The template an answer describes, checked against the masked example it was learned from and the
 * real message: every slot found in order, the slots each kind needs, wording of its own, the bank's
 * words agreeing with the direction, a date format that reads the real date unambiguously, and a
 * reading of the real message that is sure. A refusal of a wording that was cut into slots carries
 * what it still read (`reading`), so the person can be asked instead (D-132).
 */
export function resolveSmsTemplate(
  answer: unknown,
  example: { masked: string; text: string },
  ctx: SmsContext,
): SmsResolveResult {
  const shaped = guarded(() => shapeOf(answer, example.masked));
  if (!shaped.ok) return refusal(shaped);
  const shape = shaped.value;
  if (shape === null) return { ok: false, failure: 'not_a_transaction', detail: 'not a transaction' };
  const checked = guarded(() => checkedTemplate(shape, example.text, ctx));
  if (checked.ok) return { ok: true, ...checked.value };
  if (!checked.ask) return refusal(checked);
  const reading = guarded(() => refusedReading(shape, example.text, ctx));
  if (reading.ok) {
    return reading.value === null ? refusal(checked) : { ...refusal(checked), reading: reading.value };
  }
  // Its amount could be the balance or a fee: asked about nothing, and the record says so.
  return reading.ask ? refusal(checked) : { ...refusal(checked), unsureOf: 'amount' };
}

/** The template's wording without its slots: what makes it one layout (its key). */
export function smsSkeleton(template: Pick<SmsTemplate, 'sender' | 'parts'>): string {
  return [template.sender, ...template.parts.map((p) => ('lit' in p ? p.lit : `{${p.slot}}`))].join('');
}
