/**
 * Display helpers for amounts. Everything is derived from `formatMoney` so the UI can never
 * disagree with the canonical formatting (true minus sign, grouping, exact decimals).
 */
import { formatMoney, MINUS } from '@nett/core/money.ts';
import type { Money } from '@nett/core/types.ts';

export type SignMode = 'auto' | 'always' | 'never';
export type AmountToneOption = 'auto' | 'neutral' | 'positive' | 'attention';
export type AmountTone = Exclude<AmountToneOption, 'auto'>;

export interface AmountParts {
  sign: '' | '+' | typeof MINUS;
  /** 'Rs ', '$', 'JPY ' (includes the trailing space when the currency uses one). */
  symbol: string;
  /** Grouped integer part: '12,450'. */
  integer: string;
  /** Decimal separator + digits: '.00'; empty for zero-decimal currencies. */
  fraction: string;
}

const NUMBER_START = /\d/u;

export function amountParts(value: Money, sign: SignMode = 'auto'): AmountParts {
  const text = formatMoney(value, { sign });
  let rest = text;
  let signPart: AmountParts['sign'] = '';
  if (rest.startsWith(MINUS)) {
    signPart = MINUS;
    rest = rest.slice(MINUS.length);
  } else if (rest.startsWith('+')) {
    signPart = '+';
    rest = rest.slice(1);
  }
  const numberAt = rest.search(NUMBER_START);
  const symbol = rest.slice(0, numberAt);
  const number = rest.slice(numberAt);
  const dot = number.indexOf('.');
  return {
    sign: signPart,
    symbol,
    integer: dot === -1 ? number : number.slice(0, dot),
    fraction: dot === -1 ? '' : number.slice(dot),
  };
}

/**
 * Colour is used sparingly: money in is green only when the sign is shown (a list of
 * movements); money out stays ink. Callers can force a tone (e.g. attention for a difference).
 */
export function amountTone(value: Money, sign: SignMode, tone: AmountToneOption): AmountTone {
  if (tone !== 'auto') return tone;
  return sign === 'always' && value.minor > 0 ? 'positive' : 'neutral';
}
