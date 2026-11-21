/** "850 lunch" or "lunch 850" -> an exact amount and a description. Pure; never floats. */
import { MoneyError, parseAmount } from '@nett/core/money.ts';
import type { Currency, Minor } from '@nett/core/types.ts';

export interface FastAdd {
  minor: Minor | null;
  description: string;
}

const AMOUNT_TOKEN = /^(?:rs\.?\s*)?\d[\d,]*(?:\.\d+)?$/iu;

function amountOf(token: string, currency: Currency): Minor | null {
  if (!AMOUNT_TOKEN.test(token)) return null;
  try {
    const minor = parseAmount(token, currency);
    return minor > 0 ? minor : null;
  } catch (error) {
    if (error instanceof MoneyError) return null;
    throw error;
  }
}

export function parseFastAdd(text: string, currency: Currency): FastAdd {
  const words = text
    .trim()
    .replaceAll(/\s+/gu, ' ')
    .split(' ')
    .filter((w) => w !== '');
  // 'Rs 850' and 'Rs. 850' are one amount written as two words.
  const joined: string[] = [];
  for (const word of words) {
    const previous = joined.at(-1);
    if (previous !== undefined && /^rs\.?$/iu.test(previous) && /^\d/u.test(word)) {
      joined[joined.length - 1] = `${previous} ${word}`;
    } else {
      joined.push(word);
    }
  }
  const [first] = joined;
  const last = joined.at(-1);
  const fromFirst = first === undefined ? null : amountOf(first, currency);
  if (fromFirst !== null) return { minor: fromFirst, description: joined.slice(1).join(' ') };
  const fromLast = last === undefined || joined.length < 2 ? null : amountOf(last, currency);
  if (fromLast !== null) return { minor: fromLast, description: joined.slice(0, -1).join(' ') };
  return { minor: null, description: joined.join(' ') };
}
