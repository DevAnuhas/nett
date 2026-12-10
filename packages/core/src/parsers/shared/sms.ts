/** Pieces shared by SMS parsers: dates, amounts, account references. Pure, never throw. */
import { isKnownCurrency } from '../../money.ts';
import type { AccountRef, Money } from '../../types.ts';
import { normalizeCurrencyCode, tryParseAmount } from './amount.ts';
import type { LocalDateTime } from './dates.ts';
import { isValidDate, isValidTime, localToIso, to24Hour } from './dates.ts';

export const UNRECOGNISED = { type: 'unrecognised' } as const;
export const OTP = { type: 'otp' } as const;

/** A positive amount in a known currency, or null. Zero-amount alerts move no money. */
export function positiveMoney(currencyText: string, amountText: string): Money | null {
  const currency = normalizeCurrencyCode(currencyText);
  if (currency === null) return null;
  const minor = tryParseAmount(amountText, currency);
  return minor === null || minor <= 0 ? null : { minor, currency };
}

/** 'DD/MM/YY' or 'DD/MM/YYYY' (also '-' and '.' separators) -> parts, validated. */
export function parseDayMonthYear(text: string): { year: number; month: number; day: number } | null {
  const m = /^(?<d>\d{1,2})[/.-](?<m>\d{1,2})[/.-](?<y>\d{2}|\d{4})$/u.exec(text.trim());
  if (!m?.groups) return null;
  const day = Number(m.groups.d);
  const month = Number(m.groups.m);
  const yearText = m.groups.y ?? '';
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  return isValidDate(year, month, day) ? { year, month, day } : null;
}

/** 'HH:MM[:SS]' (also '.' separators) with an optional 'AM'/'PM' -> 24-hour parts, validated. */
export function parseClock(
  text: string,
  meridiem: string | undefined,
): { hour: number; minute: number; second: number } | null {
  const m = /^(?<h>\d{1,2})[:.](?<mi>\d{2})(?:[:.](?<s>\d{2}))?$/u.exec(text.trim());
  if (!m?.groups) return null;
  const rawHour = Number(m.groups.h);
  const minute = Number(m.groups.mi);
  const second = Number(m.groups.s ?? '0');
  let hour: number | null = rawHour;
  if (meridiem !== undefined && meridiem !== '') {
    hour = to24Hour(rawHour, meridiem.toUpperCase().startsWith('P') ? 'PM' : 'AM');
  }
  if (hour === null || !isValidTime(hour, minute, second)) return null;
  return { hour, minute, second };
}

/**
 * How far two clocks may disagree: a received_at, or a bank's stamp, at most this far after the
 * moment it is compared with is still taken as now (ingest, D-139).
 */
export const MAX_CLOCK_SKEW_MS = 10 * 60_000;

/** Date + clock text in the given zone -> ISO 8601 with offset, or null when invalid. */
export function smsTimestamp(
  dateText: string,
  clockText: string,
  meridiem: string | undefined,
  timeZone: string,
): string | null {
  const date = parseDayMonthYear(dateText);
  const clock = parseClock(clockText, meridiem);
  if (!date || !clock) return null;
  const local: LocalDateTime = { ...date, ...clock };
  return localToIso(local, timeZone);
}

/**
 * Account reference from a printed account number: all digits -> account_number; masked
 * ('XXXXXX0001', '**0001') -> account_suffix with the visible trailing digits (at least 3).
 */
export function accountRefFromPrinted(text: string): AccountRef | null {
  const t = text.trim().toUpperCase();
  if (/^\d{4,}$/u.test(t)) return { kind: 'account_number', value: t };
  const masked = /^[X*]+(?<digits>\d{3,})$/u.exec(t);
  const digits = masked?.groups?.digits;
  return digits === undefined ? null : { kind: 'account_suffix', value: digits };
}

const RUPEES = /^rs\.?$/iu;

/** A currency a bank prints ('LKR', 'USD', 'Rs.'), never letters that only look like one ('REF'). */
export function isCurrencyWord(word: string): boolean {
  return RUPEES.test(word) || isKnownCurrency(word.toUpperCase());
}

/** Positive money in a currency a bank prints, or null. */
export function figureMoney(currency: string, amount: string): Money | null {
  return isCurrencyWord(currency) ? positiveMoney(currency, amount) : null;
}

/** A held alert's own text: up to the earliest of these ends, else all of it (D-139). */
export function ownText(text: string, ends: readonly RegExp[]): string {
  const found = ends.map((re) => text.search(re)).filter((at) => at !== -1);
  return text.slice(0, Math.min(text.length, ...found));
}

/** A stamp more than two clocks' skew after the text arrived is no day to ask with: the arrival's is. */
export function dayToAsk(stamp: string | null, receivedAt: string): string | null {
  if (stamp === null) return null;
  return Date.parse(stamp) > Date.parse(receivedAt) + MAX_CLOCK_SKEW_MS ? null : stamp;
}
