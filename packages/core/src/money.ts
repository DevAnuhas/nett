/**
 * Money arithmetic. Integer minor units only; conversions use BigInt with banker's rounding.
 * No floating point touches an amount anywhere in Nett.
 */
import type { Currency, Minor, Money, RatePpm } from './types.ts';

const EXPONENTS: Record<string, number> = {
  LKR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  AUD: 2,
  SGD: 2,
  INR: 2,
  CAD: 2,
  CHF: 2,
  AED: 2,
  HKD: 2,
  NZD: 2,
  JPY: 0,
  KRW: 0,
  VND: 0,
  IDR: 2,
  KWD: 3,
  BHD: 3,
  OMR: 3,
  JOD: 3,
};

const SYMBOLS: Record<string, string> = {
  LKR: 'Rs ',
  USD: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
  AUD: 'A$',
  SGD: 'S$',
};

/** Typographic minus (U+2212) for display. */
export const MINUS = '−';

const CURRENCY_PREFIX = /^(?:rs\.?|lkr|usd|eur|gbp|[$€£₹])\s*/iu;
/** Digits with commas only between groups of three, then an optional fraction after a dot. */
const AMOUNT_SHAPE = /^(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d+)?$/u; // a thousands group never starts at 0 ("0,500" is a decimal comma)
/** The same number with no commas at all. */
const UNGROUPED = /^\d+(?:\.\d+)?$/u;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function isCurrency(code: string): boolean {
  return /^[A-Z]{3}$/u.test(code);
}

/** A currency Nett knows by name ('LKR', 'USD'), so a word like 'PIN' or 'FOR' is never one. */
export function isKnownCurrency(code: string): boolean {
  return Object.hasOwn(EXPONENTS, code);
}

export function exponent(currency: Currency): number {
  if (!isCurrency(currency)) throw new MoneyError(`invalid currency: ${currency}`);
  return EXPONENTS[currency] ?? 2;
}

export function assertSafe(n: number, what = 'amount'): Minor {
  if (!Number.isSafeInteger(n)) throw new MoneyError(`${what} is not a safe integer: ${n}`);
  return n;
}

export function money(minor: Minor, currency: Currency): Money {
  assertSafe(minor);
  exponent(currency);
  return { minor, currency };
}

export function zero(currency: Currency): Money {
  return money(0, currency);
}

export function add(...amounts: Minor[]): Minor {
  let total = 0;
  for (const a of amounts) total = assertSafe(total + assertSafe(a));
  return total;
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new MoneyError(`currency mismatch: ${a.currency} vs ${b.currency}`);
  return money(add(a.minor, b.minor), a.currency);
}

export function negate(m: Money): Money {
  return money(m.minor === 0 ? 0 : -m.minor, m.currency);
}

export function sumMoney(list: readonly Money[], currency: Currency): Money {
  let total = 0;
  for (const m of list) {
    if (m.currency !== currency) throw new MoneyError(`currency mismatch: ${m.currency} vs ${currency}`);
    total = add(total, m.minor);
  }
  return money(total, currency);
}

export type DecimalText =
  | { ok: true; whole: string; fraction: string }
  | { ok: false; reason: 'misplaced-comma' | 'not-a-number' };

/**
 * Splits a number as people and banks write it ('1,234.50') into its whole and fraction digits
 * ('1234', '50'). A comma is read only as a thousands separator ('1,234', '12,345,678.9'). Any
 * other comma is refused, never guessed: '2,5' (a decimal comma, as some keypads type it),
 * '35,4554', '1,00,000', ',5', '1,' and '0,500' would otherwise read as 25, 354554, 100000, 5, 1 and 500.
 * `misplaced-comma` says the text is a number but for its commas, so a form can say how to write
 * it. No sign, no currency: callers strip those first. The one rule for every amount, price and
 * quantity Nett reads.
 */
export function readDecimal(text: string): DecimalText {
  const s = text.trim();
  if (AMOUNT_SHAPE.test(s)) {
    const [whole = '0', fraction = ''] = s.replaceAll(',', '').split('.');
    return { ok: true, whole, fraction };
  }
  const commaOnly = s.includes(',') && UNGROUPED.test(s.replaceAll(',', ''));
  return { ok: false, reason: commaOnly ? 'misplaced-comma' : 'not-a-number' };
}

/**
 * Parses an amount as printed by banks: '1,250.00', '-50.00', ' 150.00', '5,030.00', '+300',
 * '(1,000.00)' (accounting negative). Optional currency prefixes 'Rs.', 'Rs', 'LKR', 'USD'.
 * Rejects more decimals than the currency allows, a comma that is not a thousands separator
 * (`readDecimal`) and anything that is not a number.
 */
export function parseAmount(text: string, currency: Currency = 'LKR'): Minor {
  const exp = exponent(currency);
  let s = text.trim().replaceAll('−', '-');
  let negative = false;
  if (/^\(.*\)$/u.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  s = s.replace(CURRENCY_PREFIX, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1).trim();
  } else if (s.startsWith('+')) {
    s = s.slice(1).trim();
  }
  s = s.replace(CURRENCY_PREFIX, '');
  const read = readDecimal(s);
  if (!read.ok) throw new MoneyError(`not an amount: "${text}"`);
  const { whole: intPart, fraction: fracPart } = read;
  if (fracPart.length > exp) {
    if (/^0*$/u.test(fracPart.slice(exp))) {
      // e.g. '12.500' for a 2-decimal currency: extra zeros are harmless
    } else {
      throw new MoneyError(`too many decimals for ${currency}: "${text}"`);
    }
  }
  const frac = (fracPart + '0'.repeat(exp)).slice(0, exp);
  const big = BigInt(intPart) * 10n ** BigInt(exp) + (exp > 0 ? BigInt(frac || '0') : 0n);
  const n = Number(negative ? -big : big);
  return assertSafe(n === 0 ? 0 : n);
}

/** Digits with a comma between groups of three: '1240' -> '1,240'. Amounts and counts share it. */
export function groupThousands(digits: string): string {
  if (!/^\d+$/u.test(digits)) throw new RangeError(`not digits: "${digits}"`);
  return digits.replaceAll(/\B(?=(?:\d{3})+(?!\d))/gu, ',');
}

/** '12,450.00' (no symbol, no sign). */
export function formatPlain(minor: Minor, currency: Currency): string {
  const exp = exponent(currency);
  const abs = BigInt(Math.abs(assertSafe(minor)));
  const base = 10n ** BigInt(exp);
  const intPart = groupThousands((abs / base).toString());
  if (exp === 0) return intPart;
  const frac = (abs % base).toString().padStart(exp, '0');
  return `${intPart}.${frac}`;
}

export interface FormatOptions {
  /** 'auto': minus only when negative. 'always': + or minus. 'never': absolute value. */
  sign?: 'auto' | 'always' | 'never';
  /** Use the currency code instead of a symbol (e.g. 'USD 3.50'). */
  code?: boolean;
}

/** Display prefix for a currency: 'Rs ', '$', or the code plus a space ('JPY '). */
export function currencyPrefix(currency: Currency): string {
  return SYMBOLS[currency] ?? `${currency} `;
}

/** 'Rs 12,450.00', '−Rs 1,250.00', '+Rs 5,000.00', '$3.50', 'USD 3.50'. */
export function formatMoney(m: Money, opts: FormatOptions = {}): string {
  const sign = opts.sign ?? 'auto';
  const prefix = opts.code === true ? `${m.currency} ` : (SYMBOLS[m.currency] ?? `${m.currency} `);
  const body = `${prefix}${formatPlain(m.minor, m.currency)}`;
  if (sign === 'never' || m.minor === 0) return body;
  if (m.minor < 0) return `${MINUS}${body}`;
  return sign === 'always' ? `+${body}` : body;
}

/**
 * Rounds to whole major units (Rs 146,492.99 -> Rs 146,493.00), half away from zero. Display only:
 * never store or compute with the result. Integer maths on minor units: no floats, no division.
 */
export function roundToWholeMajor(m: Money): Money {
  const unit = 10 ** exponent(m.currency);
  const abs = Math.abs(assertSafe(m.minor));
  const rest = abs % unit;
  const rounded = abs - rest + (rest * 2 >= unit ? unit : 0);
  return { minor: m.minor < 0 && rounded !== 0 ? -rounded : rounded, currency: m.currency };
}

/**
 * Truncates toward zero to whole major units (Rs 6,086.95 -> Rs 6,086.00; −Rs 43.47 -> −Rs 43.00),
 * by the currency's exponent. Unlike roundToWholeMajor this is a value, not only a display: Safe to
 * spend's figures are a share of an estimate, so cents would be false precision, and the contract
 * carries the whole amount so every client shows the same number (D-129). Never rounds up.
 */
export function truncateToWholeMajor(m: Money): Money {
  const unit = 10 ** exponent(m.currency);
  const abs = Math.abs(assertSafe(m.minor));
  const whole = abs - (abs % unit);
  return { minor: m.minor < 0 && whole !== 0 ? -whole : whole, currency: m.currency };
}

/** 'Rs 146,493', '−Rs 12,401', '$4': whole major units, rounded half away from zero. Display only. */
export function formatMoneyWhole(m: Money): string {
  const rounded = roundToWholeMajor(m);
  const plain = formatPlain(rounded.minor, m.currency);
  const dot = plain.indexOf('.');
  const body = `${currencyPrefix(m.currency)}${dot === -1 ? plain : plain.slice(0, dot)}`;
  return rounded.minor < 0 ? `${MINUS}${body}` : body;
}

/** numerator / denominator rounded half to even (banker's rounding). Denominator must be positive. */
export function roundHalfEven(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new MoneyError('denominator must be positive');
  const negative = numerator < 0n;
  const n = negative ? -numerator : numerator;
  const q = n / denominator;
  const r = n % denominator;
  const twice = r * 2n;
  let result = q;
  if (twice > denominator || (twice === denominator && q % 2n === 1n)) result = q + 1n;
  return negative ? -result : result;
}

/**
 * Converts minor units of `from` into minor units of `to` at `ratePpm`
 * (to-major per 1 from-major, x 1e6). Half-even rounding.
 * Example: USD 3.50 (350) at 346.000000 LKR/USD (346_000_000) -> 121100 (Rs 1,211.00).
 */
export function convertMinor(amount: Minor, ratePpm: RatePpm, from: Currency, to: Currency): Minor {
  assertSafe(amount);
  assertSafe(ratePpm, 'rate');
  if (ratePpm <= 0) throw new MoneyError('rate must be positive');
  const shift = exponent(to) - exponent(from);
  let num = BigInt(amount) * BigInt(ratePpm);
  let den = 1_000_000n;
  if (shift >= 0) num *= 10n ** BigInt(shift);
  else den *= 10n ** BigInt(-shift);
  return assertSafe(Number(roundHalfEven(num, den)));
}

/** Effective rate implied by two amounts, as ppm (to-major per from-major x 1e6), half-even. */
export function impliedRatePpm(fromMinor: Minor, toMinor: Minor, from: Currency, to: Currency): RatePpm {
  if (fromMinor === 0) throw new MoneyError('cannot derive a rate from zero');
  const shift = exponent(from) - exponent(to);
  let num = BigInt(Math.abs(toMinor)) * 1_000_000n;
  let den = BigInt(Math.abs(fromMinor));
  if (shift >= 0) num *= 10n ** BigInt(shift);
  else den *= 10n ** BigInt(-shift);
  return assertSafe(Number(roundHalfEven(num, den)), 'rate');
}

/**
 * Splits `total` by integer weights using the largest-remainder method. The parts always sum to
 * `total` exactly; ties go to the earliest index (deterministic). Negative totals split the
 * absolute value and negate. Weights must be non-negative integers with a positive sum.
 */
export function allocate(total: Minor, weights: readonly number[]): Minor[] {
  assertSafe(total);
  if (weights.length === 0) throw new MoneyError('allocate needs at least one weight');
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) throw new MoneyError(`invalid weight: ${w}`);
  }
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW <= 0) throw new MoneyError('weights must sum to a positive number');
  const negative = total < 0;
  const abs = BigInt(Math.abs(total));
  const W = BigInt(sumW);
  const parts = weights.map((w) => (abs * BigInt(w)) / W);
  const remainders = weights.map((w, i) => ({ i, r: (abs * BigInt(w)) % W }));
  let left = abs - parts.reduce((a, b) => a + b, 0n);
  remainders.sort((a, b) => {
    if (a.r === b.r) return a.i - b.i;
    return a.r > b.r ? -1 : 1;
  });
  for (const { i } of remainders) {
    if (left === 0n) break;
    if (weights[i] === 0) continue;
    parts[i] = (parts[i] ?? 0n) + 1n;
    left -= 1n;
  }
  return parts.map((p) => {
    const n = Number(negative ? -p : p);
    return n === 0 ? 0 : n;
  });
}
