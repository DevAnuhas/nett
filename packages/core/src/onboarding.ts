/**
 * Onboarding's picture and the reveal's estimate (docs/onboarding.md §2-3, D-181, D-182): what a
 * person types before they have an account, the one check of it that both apps and the server run,
 * and the daily figure it gives. Pure and free of the parser registry, so the browser can load it:
 * the catalog comes in as an argument (D-194). Import it as `@nett/core/onboarding.ts`, never through
 * `@nett/core`, whose entry re-exports the parsers; its runtime imports stay within money.ts and
 * planning/* (test/onboarding-imports.test.ts). Integer minor units throughout, no IO.
 */
import type { InstitutionKind } from './institutions.ts';
import { add, money, parseAmount, sumMoney, truncateToWholeMajor } from './money.ts';
import { paydaysAround, proposeSavings } from './planning/cycle.ts';
import { daysBetween, localDate, PlanningError } from './planning/dates.ts';
import { truncDiv } from './planning/safe-to-spend.ts';
import type { Minor, Money } from './types.ts';

export const ONBOARDING_PICTURE_VERSION = 1;
/** The most banks and wallets a picture names. */
export const MAX_INSTITUTIONS = 20;
/** The most monthly items a picture holds, savings included. */
export const MAX_MONTHLY_ITEMS = 20;
/** The longest label, in characters (Unicode code points), after the white space around it is dropped. */
export const MAX_LABEL_LENGTH = 40;
/** Every amount in a picture is in rupees. */
export const PICTURE_CURRENCY = 'LKR';
/** The largest salary or monthly amount: Rs 100,000,000.00. */
export const MAX_PICTURE_AMOUNT: Money = money(
  parseAmount('100,000,000.00', PICTURE_CURRENCY),
  PICTURE_CURRENCY,
);
/** A savings percent in basis points: 0.01 % to 100 %. */
const PERCENT_BP = { min: 1, max: 10_000 } as const;
const PAYDAY = { min: 1, max: 31 } as const;

export const MONTHLY_KINDS = ['rent', 'bills', 'loan', 'other', 'savings'] as const;
export type MonthlyKind = (typeof MONTHLY_KINDS)[number];
/** What the person pays every month; savings are held back, not paid. */
export type PaymentKind = Exclude<MonthlyKind, 'savings'>;

export type MonthlyItem =
  | { kind: PaymentKind; label: string; amount: Money }
  | { kind: 'savings'; label: string; amount: Money }
  | { kind: 'savings'; label: string; percentBp: number };

/** docs/onboarding.md §2. Build one only through `parsePicture`. */
export interface OnboardingPicture {
  version: typeof ONBOARDING_PICTURE_VERSION;
  /** Catalog codes of banks and wallets, 0..20, no repeats. */
  institutions: string[];
  /** Day of the month, 1..31; a day the month lacks means its last day. */
  payday: number;
  /** Take-home, in rupees, more than 0 and at most MAX_PICTURE_AMOUNT. */
  salary: Money | null;
  /** 0..20 items, at most one of them savings. */
  monthly: MonthlyItem[];
}

/** What `parsePicture` needs of a catalog row: `INSTITUTIONS` on the server, the same rows as data on a device. */
export type CatalogRow = Readonly<{ code: string; kind: InstitutionKind }>;

/** Every reason a picture is refused. A device shows its own words for each; the server answers `invalid_input`. */
export const PICTURE_PROBLEMS = [
  'wrong_type', // not the kind of value the shape has there: an object, a list, text, a whole number
  'missing', // a key the shape needs is absent
  'unknown_key', // a key the shape does not have
  'unsupported_version', // a version other than 1
  'too_many', // more than 20 institutions or monthly items
  'not_bank_or_wallet', // not the code of a bank or wallet in the catalog
  'repeated', // an institution named a second time
  'out_of_range', // a payday outside 1..31, a percent outside 1..10000 basis points
  'not_lkr', // an amount in anything but rupees
  'not_positive', // an amount of 0 or less
  'too_large', // an amount above Rs 100,000,000.00
  'unknown_kind', // a monthly item that is not rent, bills, loan, other or savings
  'empty', // a label with nothing but white space
  'too_long', // a label over 40 characters
  'bad_character', // a label holding a control character or a broken (lone surrogate) character
  'amount_or_percent', // a savings item needs an amount or a percent: one, not both
  'second_savings', // a savings item after the first
  'savings_above_salary', // a fixed savings amount above the salary
] as const;
export type PictureProblemCode = (typeof PICTURE_PROBLEMS)[number];

export interface PictureProblem {
  /** Keys and list indexes from the picture's root, joined by dots ('monthly.2.label'); '' is the picture itself. */
  path: string;
  code: PictureProblemCode;
}

export type PictureCheck =
  | { ok: true; picture: OnboardingPicture }
  | { ok: false; problems: PictureProblem[] };

type Fields = Readonly<Record<string, unknown>>;

const PICTURE_KEYS = ['version', 'institutions', 'payday', 'salary', 'monthly'] as const;
const AMOUNT_KEYS = ['minor', 'currency'] as const;
const PAYMENT_KEYS = ['kind', 'label', 'amount'] as const;
/** A savings item's keys, and those read from an item whose kind is unknown. */
const ITEM_KEYS = ['kind', 'label', 'amount', 'percentBp'] as const;
/** One Unicode White_Space character: Swift reads the same property (`Unicode.Scalar.Properties.isWhitespace`, D-195). */
const WHITE_SPACE = /^\p{White_Space}$/u;
/**
 * What a one-line, readable label never holds (D-195): controls (tab, newline, NUL, DEL, C1), lone
 * surrogates, line and paragraph separators, every bidirectional control (Unicode's Bidi_Control:
 * the marks U+061C, U+200E, U+200F, the embeddings, overrides and isolates), which can show a label
 * as other than what it holds, and the invisible zero-width space, word joiner and byte order mark,
 * which no platform trims alike (Swift's whitespacesAndNewlines drops U+200B). The zero-width joiner and non-joiner stay: Sinhala
 * and emoji need them. Swift reads the same properties (`isBidiControl`, D-195).
 */
const BAD_CHARACTER = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}\u200B\u2060\uFEFF]/u;

/** Collects every problem in the order the shape lists its fields. */
class Problems {
  readonly list: PictureProblem[] = [];

  add(path: string, code: PictureProblemCode): void {
    this.list.push({ path, code });
  }

  /** Runs `read` and returns its value only when it added no problem. */
  clean<T>(read: () => T): T | undefined {
    const before = this.list.length;
    const value = read();
    return this.list.length === before ? value : undefined;
  }
}

function at(path: string, key: string | number): string {
  return path === '' ? String(key) : `${path}.${key}`;
}

/** An object made by JSON or a literal: never a list, a date or a class instance. */
function isPlainObject(value: unknown): value is Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isKnown<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

/** U+FFFF, the last code point JavaScript holds in one UTF-16 unit (decimal: oxfmt and oxlint disagree on hex case). */
const LAST_SINGLE_UNIT = 65_535;

/**
 * Orders text by Unicode code point, then by length: what Swift compares when it sorts the scalar
 * values of each key. JavaScript's default sort compares UTF-16 units, which puts a character above
 * U+FFFF before U+E000–U+FFFF, and an object's own key order (integer-like keys first) is JavaScript's
 * alone, so neither can be matched on the iPhone.
 */
function byCodePoint(left: string, right: string): number {
  // One walk, allocating nothing: a sort calls this n log n times, on as many keys as a request holds.
  // While the code points match, both strings sit at the same index, so one index walks both.
  let i = 0;
  while (i < left.length && i < right.length) {
    const a = left.codePointAt(i) ?? 0;
    const b = right.codePointAt(i) ?? 0;
    if (a !== b) return a - b;
    i += a > LAST_SINGLE_UNIT ? 2 : 1;
  }
  return left.length - right.length;
}

/**
 * The object at `path` with its unknown keys reported, in code-point order of their names, or
 * undefined (wrong_type) when it is not one.
 */
function objectAt(
  value: unknown,
  path: string,
  keys: readonly string[],
  problems: Problems,
): Fields | undefined {
  if (!isPlainObject(value)) {
    problems.add(path, 'wrong_type');
    return undefined;
  }
  const unknown = Object.keys(value)
    .filter((key) => !keys.includes(key))
    .toSorted(byCodePoint);
  for (const key of unknown) problems.add(at(path, key), 'unknown_key');
  return value;
}

/** Whether `key` is there, reporting it as missing when not. A key set to undefined counts as there. */
function has(fields: Fields, key: string, path: string, problems: Problems): boolean {
  if (Object.hasOwn(fields, key)) return true;
  problems.add(at(path, key), 'missing');
  return false;
}

function wholeNumberIn(
  value: unknown,
  path: string,
  range: { min: number; max: number },
  problems: Problems,
): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    problems.add(path, 'wrong_type');
    return undefined;
  }
  if (value < range.min || value > range.max) {
    problems.add(path, 'out_of_range');
    return undefined;
  }
  return value;
}

function readVersion(value: unknown, problems: Problems): typeof ONBOARDING_PICTURE_VERSION | undefined {
  if (value === ONBOARDING_PICTURE_VERSION) return ONBOARDING_PICTURE_VERSION;
  problems.add('version', 'unsupported_version');
  return undefined;
}

function readInstitutions(
  value: unknown,
  catalog: readonly CatalogRow[],
  problems: Problems,
): string[] | undefined {
  if (!Array.isArray(value)) {
    problems.add('institutions', 'wrong_type');
    return undefined;
  }
  // A list longer than any device makes is refused without reading it: bounded work on any input.
  if (value.length > MAX_INSTITUTIONS) {
    problems.add('institutions', 'too_many');
    return undefined;
  }
  const kinds = new Map(catalog.map((row) => [row.code, row.kind]));
  const seen = new Set<string>();
  return problems.clean(() => {
    // Indexes, not forEach: a hole in the list is read (as undefined), never skipped.
    for (let i = 0; i < value.length; i += 1) {
      const code: unknown = value[i];
      const path = `institutions.${i}`;
      const kind = typeof code === 'string' ? kinds.get(code) : undefined;
      if (typeof code !== 'string') {
        problems.add(path, 'wrong_type');
      } else if (kind !== 'bank' && kind !== 'wallet') {
        problems.add(path, 'not_bank_or_wallet');
      } else if (seen.has(code)) {
        problems.add(path, 'repeated');
      } else {
        seen.add(code);
      }
    }
    return [...seen];
  });
}

/** An amount; one with any problem, an unknown key included, is no amount, so nothing is compared with it. */
function readAmount(value: unknown, path: string, problems: Problems): Money | undefined {
  return problems.clean((): Money | undefined => {
    const fields = objectAt(value, path, AMOUNT_KEYS, problems);
    if (fields === undefined) return undefined;
    let minor: Minor = 0;
    if (has(fields, 'minor', path, problems)) {
      const read = fields.minor;
      const where = at(path, 'minor');
      if (typeof read !== 'number' || !Number.isInteger(read)) problems.add(where, 'wrong_type');
      else if (read <= 0) problems.add(where, 'not_positive');
      else if (read > MAX_PICTURE_AMOUNT.minor) problems.add(where, 'too_large');
      else minor = read;
    }
    if (has(fields, 'currency', path, problems) && fields.currency !== PICTURE_CURRENCY) {
      problems.add(at(path, 'currency'), 'not_lkr');
    }
    return money(minor, PICTURE_CURRENCY);
  });
}

/**
 * `text` without the white space at either end, in one pass from each end. Every White_Space
 * character is a single UTF-16 unit, so stepping by unit is exact. A trim regex such as /\s+$/
 * backtracks quadratically on a long run of spaces before another character.
 */
function trimWhiteSpace(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && WHITE_SPACE.test(text.charAt(start))) start += 1;
  while (end > start && WHITE_SPACE.test(text.charAt(end - 1))) end -= 1;
  return text.slice(start, end);
}

/** The label with the white space around it dropped. */
function readLabel(value: unknown, path: string, problems: Problems): string | undefined {
  if (typeof value !== 'string') {
    problems.add(path, 'wrong_type');
    return undefined;
  }
  const label = trimWhiteSpace(value);
  if (BAD_CHARACTER.test(label)) {
    problems.add(path, 'bad_character');
    return undefined;
  }
  if (label === '') {
    problems.add(path, 'empty');
    return undefined;
  }
  // Code points on purpose, not graphemes: what Postgres's char_length and Swift's unicodeScalars.count
  // count, so the server, the database and both apps agree on every label (D-195).
  // oxlint-disable-next-line typescript/no-misused-spread -- see above
  if ([...label].length > MAX_LABEL_LENGTH) {
    problems.add(path, 'too_long');
    return undefined;
  }
  return label;
}

function readKind(fields: Fields, path: string, problems: Problems): MonthlyKind | undefined {
  if (!has(fields, 'kind', path, problems)) return undefined;
  const { kind } = fields;
  if (isKnown(MONTHLY_KINDS, kind)) return kind;
  problems.add(at(path, 'kind'), 'unknown_kind');
  return undefined;
}

function isPayment(kind: unknown): kind is PaymentKind {
  return isKnown(MONTHLY_KINDS, kind) && kind !== 'savings';
}

/**
 * One monthly item. An item whose kind is missing or unknown still has its label, amount and percent
 * checked, so every problem is listed at once. An item with any problem, an unknown key included, is
 * no item, so nothing is compared with it.
 */
function readItem(value: unknown, path: string, problems: Problems): MonthlyItem | undefined {
  const payment = isPlainObject(value) && isPayment(value.kind);
  return problems.clean((): MonthlyItem | undefined => {
    const fields = objectAt(value, path, payment ? PAYMENT_KEYS : ITEM_KEYS, problems);
    if (fields === undefined) return undefined;
    const kind = readKind(fields, path, problems);
    const label = has(fields, 'label', path, problems)
      ? readLabel(fields.label, at(path, 'label'), problems)
      : undefined;
    const hasAmount = Object.hasOwn(fields, 'amount');
    // A payment's percent is an unknown key (reported above), never read as a value.
    const hasPercent = !payment && Object.hasOwn(fields, 'percentBp');
    if (kind === 'savings' && hasAmount === hasPercent) problems.add(path, 'amount_or_percent');
    if (payment) has(fields, 'amount', path, problems);
    const amount = hasAmount ? readAmount(fields.amount, at(path, 'amount'), problems) : undefined;
    const percentBp = hasPercent
      ? wholeNumberIn(fields.percentBp, at(path, 'percentBp'), PERCENT_BP, problems)
      : undefined;
    if (kind === undefined || label === undefined) return undefined;
    if (kind !== 'savings') return amount === undefined ? undefined : { kind, label, amount };
    if (amount !== undefined) return { kind, label, amount };
    return percentBp === undefined ? undefined : { kind, label, percentBp };
  });
}

function readMonthly(
  value: unknown,
  salary: Money | null | undefined,
  problems: Problems,
): MonthlyItem[] | undefined {
  if (!Array.isArray(value)) {
    problems.add('monthly', 'wrong_type');
    return undefined;
  }
  if (value.length > MAX_MONTHLY_ITEMS) {
    problems.add('monthly', 'too_many');
    return undefined;
  }
  return problems.clean(() => {
    const items: MonthlyItem[] = [];
    let savingsSeen = false;
    for (let i = 0; i < value.length; i += 1) {
      const path = `monthly.${i}`;
      const raw: unknown = value[i];
      const item = readItem(raw, path, problems);
      if (isPlainObject(raw) && raw.kind === 'savings') {
        if (savingsSeen) problems.add(path, 'second_savings');
        savingsSeen = true;
      }
      // Compared only when both are valid: a bad salary is its own problem, not the savings'.
      const fixedSavings = item?.kind === 'savings' && 'amount' in item ? item.amount : null;
      if (
        fixedSavings !== null &&
        salary !== null &&
        salary !== undefined &&
        fixedSavings.minor > salary.minor
      ) {
        problems.add(at(path, 'amount'), 'savings_above_salary');
      }
      if (item !== undefined) items.push(item);
    }
    return items;
  });
}

/**
 * The picture, or every problem with it (docs/onboarding.md §2). A picture with any problem is
 * refused whole, never trimmed to what passes. The picture returned is a fresh copy holding only the
 * shape's keys, labels without the white space around them. `catalog` is every row of the
 * institutions catalog (`INSTITUTIONS`); only its banks and wallets can be picked.
 */
export function parsePicture(input: unknown, catalog: readonly CatalogRow[]): PictureCheck {
  const problems = new Problems();
  const fields = objectAt(input, '', PICTURE_KEYS, problems);
  if (fields === undefined) return { ok: false, problems: problems.list };
  const read = <T>(key: (typeof PICTURE_KEYS)[number], reader: (value: unknown) => T | undefined) =>
    has(fields, key, '', problems) ? reader(fields[key]) : undefined;
  const version = read('version', (value) => readVersion(value, problems));
  const institutions = read('institutions', (value) => readInstitutions(value, catalog, problems));
  const payday = read('payday', (value) => wholeNumberIn(value, 'payday', PAYDAY, problems));
  const salary = read('salary', (value) => (value === null ? null : readAmount(value, 'salary', problems)));
  const monthly = read('monthly', (value) => readMonthly(value, salary, problems));
  if (
    problems.list.length > 0 ||
    version === undefined ||
    institutions === undefined ||
    payday === undefined ||
    salary === undefined ||
    monthly === undefined
  ) {
    return { ok: false, problems: problems.list };
  }
  return { ok: true, picture: { version, institutions, payday, salary, monthly } };
}

/** The zone every platform reads when it is given no zone it knows. */
const FALLBACK_ZONE = 'Asia/Colombo';
/**
 * The zone names every platform reads alike (D-196): `UTC`, `GMT`, or an IANA Area/Location name,
 * letter-led segments joined by at least one '/'. Never an offset ('+05:30'), and never another
 * one-word name: Swift reads `GMT+5`, `UTC+5` and `GMT+05:30` as fixed offsets and ICU's
 * abbreviations (`PST`, `IST`) as zones, which JavaScript's engines read otherwise or not at all, and
 * IANA's one-word legacy links (`Japan`, `EST5EDT`) go with them, since no device reports one.
 */
const ZONE_NAME = /^(?:UTC|GMT|[A-Za-z][\w+-]*(?:\/[A-Za-z][\w+-]*)+)$/u;

/** The name Intl writes for a zone, or null when it does not know it. */
function intlZoneName(timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/**
 * The zone the estimate reads (D-196): a name of ZONE_NAME's shape, exactly as the zone database
 * writes it, that the platform knows, else Asia/Colombo. Intl also reads offsets ('+05:30') and any
 * letter case ('america/new_york'), so those fall back here; the Swift port applies the same shape
 * before `TimeZone(identifier:)`, which reads more than Intl does. A name some engine rewrites to another name
 * ('Europe/Kyiv' as 'Europe/Kiev') is no case slip and stays as it is.
 */
function knownZone(timeZone: string): string {
  if (!ZONE_NAME.test(timeZone)) return FALLBACK_ZONE;
  const written = intlZoneName(timeZone);
  if (written === null) return FALLBACK_ZONE;
  const caseSlip = written !== timeZone && written.toLowerCase() === timeZone.toLowerCase();
  return caseSlip ? FALLBACK_ZONE : timeZone;
}

export interface EstimateMoment {
  /** Now. Its calendar date in `timeZone` is today. */
  today: Date;
  /**
   * IANA zone: the device's before sign-up, the profile's on the server. Anything but a name the zone
   * database knows, written as it writes it, reads as Asia/Colombo (D-196).
   */
  timeZone: string;
}

export type SafeToSpendEstimate =
  | { state: 'no_salary' }
  | {
      state: 'estimate';
      /** leftover spread over the whole cycle, cut down to whole rupees; 0 when nothing is left. */
      daily: Money;
      /** salary − payments − savings; negative when the payments are more than the salary. */
      leftover: Money;
      cycleDays: number;
      /** The most recent payday on or before today. */
      lastPayday: string;
      /** The first payday after today. */
      nextPayday: string;
      /** nextPayday − today, 1 or more. */
      daysLeft: number;
      /** leftover − daily × daysLeft: the even share of the days already gone, plus the rounding; 0 when nothing is left. */
      assumedSpent: Money;
    };

/** salary − every payment − savings (a percent rounds down to the rupee, as the plan's proposal does). */
function leftoverOf(salary: Money, monthly: readonly MonthlyItem[]): Money {
  const payments = sumMoney(
    monthly.flatMap((item) => (item.kind === 'savings' ? [] : [item.amount])),
    salary.currency,
  );
  const savings = monthly.find((item) => item.kind === 'savings');
  let saved: Minor = 0;
  if (savings !== undefined) {
    saved = proposeSavings(
      'amount' in savings
        ? { mode: 'fixed', value: savings.amount.minor, income: salary }
        : { mode: 'percent', value: savings.percentBp, income: salary },
    );
  }
  return money(add(salary.minor, -payments.minor, -saved), salary.currency);
}

/**
 * The reveal's daily figure from the typed picture alone (docs/onboarding.md §3, D-182). It assumes
 * even spending since the last payday, so it spreads the month's leftover over the whole cycle, not
 * over the days left. With no salary there is no figure. Takes a picture `parsePicture` accepted; a
 * payday outside 1..31 or a moment that is not one is a bug (PlanningError).
 */
export function estimateSafeToSpend(
  picture: OnboardingPicture,
  { today, timeZone }: EstimateMoment,
): SafeToSpendEstimate {
  const { payday, salary } = picture;
  if (Number.isNaN(today.getTime())) throw new PlanningError('today is not a moment');
  const date = localDate(today, knownZone(timeZone));
  // Read before the salary, so a payday no month has is a bug even with no salary.
  const { lastPayday, nextPayday } = paydaysAround(date, payday);
  if (salary === null) return { state: 'no_salary' };
  const cycleDays = daysBetween(lastPayday, nextPayday);
  const daysLeft = daysBetween(date, nextPayday);
  const leftover = leftoverOf(salary, picture.monthly);
  const daily =
    leftover.minor <= 0
      ? 0
      : truncateToWholeMajor(money(truncDiv(leftover.minor, cycleDays), salary.currency)).minor;
  const assumedSpent = leftover.minor <= 0 ? 0 : add(leftover.minor, -(daily * daysLeft));
  return {
    state: 'estimate',
    daily: money(daily, salary.currency),
    leftover,
    cycleDays,
    lastPayday,
    nextPayday,
    daysLeft,
    assumedSpent: money(assumedSpent, salary.currency),
  };
}
