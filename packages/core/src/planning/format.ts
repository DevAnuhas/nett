/** Plain-language labels for planning read models. Fixed English, no locale dependence. */
import { currencyPrefix, exponent, MINUS } from '../money.ts';
import type { Currency } from '../types.ts';
import { PlanningError } from './dates.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const DATE_PARTS = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;
const MICRO = 1_000_000n;

function dateParts(date: string): { year: string; month: string; day: number } {
  const g = DATE_PARTS.exec(date)?.groups;
  const month = g ? MONTHS[Number(g.month) - 1] : undefined;
  if (!g || month === undefined) throw new PlanningError(`not a date: ${JSON.stringify(date)}`);
  return { year: g.year ?? '', month, day: Number(g.day) };
}

/** '28 Nov' */
export function formatDayMonth(date: string): string {
  const { month, day } = dateParts(date);
  return `${day} ${month}`;
}

/** '28 Nov 2026' */
export function formatDayMonthYear(date: string): string {
  const { year, month, day } = dateParts(date);
  return `${day} ${month} ${year}`;
}

/** 'Aug 2028' */
export function formatMonthYear(date: string): string {
  const { year, month } = dateParts(date);
  return `${month} ${year}`;
}

function groupThousands(digits: string): string {
  return digits.replaceAll(/\B(?=(?:\d{3})+(?!\d))/gu, ',');
}

function splitMicro(micro: number): { negative: boolean; whole: string; frac: string } {
  if (!Number.isSafeInteger(micro)) throw new PlanningError(`not a safe integer: ${micro}`);
  const abs = BigInt(Math.abs(micro));
  return {
    negative: micro < 0,
    whole: groupThousands((abs / MICRO).toString()),
    frac: (abs % MICRO).toString().padStart(6, '0'),
  };
}

/** Units x 1e6 with all six decimals: '1,234.567890'. */
export function formatMicro(micro: number): string {
  const { negative, whole, frac } = splitMicro(micro);
  return `${negative ? MINUS : ''}${whole}.${frac}`;
}

/** A per-unit price (major units x 1e6): trailing zeros trimmed, never below the currency decimals. */
export function formatPriceMicro(priceMicro: number, currency: Currency): string {
  const { negative, whole, frac } = splitMicro(priceMicro);
  const minDecimals = exponent(currency);
  let decimals = frac.replace(/0+$/u, '');
  if (decimals.length < minDecimals) decimals = frac.slice(0, minDecimals);
  const body = decimals.length > 0 ? `${whole}.${decimals}` : whole;
  return `${negative ? MINUS : ''}${currencyPrefix(currency)}${body}`;
}

/** Basis points as a percentage with two decimals: 1150 -> '11.50%'. */
export function formatBps(bps: number): string {
  if (!Number.isSafeInteger(bps)) throw new PlanningError(`not basis points: ${bps}`);
  const abs = Math.abs(bps);
  return `${bps < 0 ? MINUS : ''}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}%`;
}
