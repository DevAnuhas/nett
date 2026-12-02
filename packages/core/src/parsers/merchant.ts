/**
 * Merchant normaliser shared by every bank plug-in (ARCHITECTURE.md §4).
 *
 * Algorithm: clean the text (NFKC, upper-case, single spaces), then repeatedly apply the first
 * rule that matches until none does. Every rule only removes characters and never empties the
 * result, so the loop terminates and its output is a fixed point: normalizeMerchant is idempotent
 * by construction (and property-tested).
 */
import { CITY_ABBREVIATIONS, COUNTRY_CODES, SRI_LANKA_CITIES } from './data/places.ts';
import { collapseSpaces } from './shared/text.ts';

const ZERO_WIDTH = /[​-‍⁠﻿­]/gu;
const COUNTRIES = new Set(COUNTRY_CODES);
const ABBREVIATIONS = new Set(CITY_ABBREVIATIONS);
const CITY_TOKENS = SRI_LANKA_CITIES.map((c) => c.split(' '));
const SINGLE_CITIES = new Set(SRI_LANKA_CITIES.filter((c) => !c.includes(' ')));
/** Cities long enough to strip when glued to the merchant or truncated. */
const LONG_CITIES = [...SINGLE_CITIES].filter((c) => c.length >= 7);
const MIN_TRUNCATED_CITY = 6;

const PAYPAL_PREFIX = /^PAYPAL\s*\*\s*(?<rest>\S.*)$/u;
const PP_PREFIX = /^PP\s*\*\s*\d{3,6}\s*(?<rest>\S.*)$/u;
/** '+100****0000', 'XXXX1234', '1234**5678': digits with a mask, optional leading '+'. */
const MASKED = /^\+?(?=[^*X]*[*X])(?=\D*\d)[\dX*]{4,}$/u;
const NUMERIC = /^#?\d+$/u;
const ALNUM_WITH_DIGIT = /^(?=\D*\d)[A-Z0-9]+$/u;
const GLUED_REF = /^(?<head>.+?)\*(?=\D*\d)[A-Z0-9]+$/u;
const PUNCT_ONLY = /^[-*,.:;/#|_+&]+$/u;
const TRAILING_PUNCT = /[-*,.:;/#|_]+$/u;
const SEPARATOR_END = /[-/.,]$/u;

function clean(text: string): string {
  return collapseSpaces(text.normalize('NFKC').toUpperCase().normalize('NFKC').replaceAll(ZERO_WIDTH, ''));
}

type Rule = (tokens: readonly string[], text: string) => string | null;

function dropLast(tokens: readonly string[], count = 1): string | null {
  return tokens.length > count ? tokens.slice(0, -count).join(' ') : null;
}

function replaceLast(tokens: readonly string[], last: string): string | null {
  return last === '' ? null : [...tokens.slice(0, -1), last].join(' ');
}

/** 'PAYPAL *X' / 'PP*1234X' -> 'X' (the classifier notes the wallet). */
const walletPrefix: Rule = (_tokens, text) => {
  const rest = (PAYPAL_PREFIX.exec(text) ?? PP_PREFIX.exec(text))?.groups?.rest;
  return rest === undefined ? null : rest.trim();
};

/** '... LK' */
const countryCode: Rule = (tokens) => (COUNTRIES.has(tokens.at(-1) ?? '') ? dropLast(tokens) : null);

/** '... NUGEGODA COLK', '... COLOMBOLK': a city (or its abbreviation/prefix) glued to a country code. */
const gluedCountry: Rule = (tokens) => {
  const last = tokens.at(-1) ?? '';
  if (last.length < 4 || !COUNTRIES.has(last.slice(-2))) return null;
  const head = last.slice(0, -2);
  const previous = tokens.at(-2) ?? '';
  const afterCity = SINGLE_CITIES.has(previous) && [...SINGLE_CITIES].some((c) => c.startsWith(head));
  return SINGLE_CITIES.has(head) || ABBREVIATIONS.has(head) || afterCity ? dropLast(tokens) : null;
};

/** '... +100****0000' */
const maskedNumber: Rule = (tokens) => (MASKED.test(tokens.at(-1) ?? '') ? dropLast(tokens) : null);

/** '... 40000001' (terminal id), '... 05' (district), '... 99999999' (reference) */
const numericToken: Rule = (tokens) => (NUMERIC.test(tokens.at(-1) ?? '') ? dropLast(tokens) : null);

/** 'X* AB12CD', 'X *AB12CD', 'X*AB12CD': card-scheme reference after an asterisk. */
const asteriskRef: Rule = (tokens) => {
  const last = tokens.at(-1) ?? '';
  const previous = tokens.at(-2);
  if (previous?.endsWith('*') === true && ALNUM_WITH_DIGIT.test(last)) return dropLast(tokens);
  if (last.startsWith('*') && ALNUM_WITH_DIGIT.test(last.slice(1))) return dropLast(tokens);
  const head = GLUED_REF.exec(last)?.groups?.head;
  return head === undefined ? null : replaceLast(tokens, head);
};

/** '... -', 'EXAMPLEHOST.COM*' */
const trailingPunctuation: Rule = (tokens) => {
  const last = tokens.at(-1) ?? '';
  if (PUNCT_ONLY.test(last)) return dropLast(tokens);
  return TRAILING_PUNCT.test(last) ? replaceLast(tokens, last.replace(TRAILING_PUNCT, '')) : null;
};

/** '... COLOMBO', '... MOUNT LAVINIA' */
const cityName: Rule = (tokens) => {
  for (const city of CITY_TOKENS) {
    if (tokens.length <= city.length) continue;
    const tail = tokens.slice(-city.length);
    if (tail.every((t, i) => t === city[i])) return dropLast(tokens, city.length);
  }
  return null;
};

/** 'STRCOLOMBO' -> 'STR', 'STORE-NUGEGODA' -> 'STORE-' */
const gluedCity: Rule = (tokens) => {
  const last = tokens.at(-1) ?? '';
  for (const city of SINGLE_CITIES) {
    if (!last.endsWith(city)) continue;
    const head = last.slice(0, -city.length);
    if (head.length >= 2 && (city.length >= 7 || SEPARATOR_END.test(head))) return replaceLast(tokens, head);
  }
  return null;
};

/** '... NUGEGOD' (truncated by the bank) */
const truncatedCity: Rule = (tokens) => {
  const last = tokens.at(-1) ?? '';
  if (last.length < MIN_TRUNCATED_CITY) return null;
  return LONG_CITIES.some((c) => c.length > last.length && c.startsWith(last)) ? dropLast(tokens) : null;
};

const RULES: readonly Rule[] = [
  walletPrefix,
  countryCode,
  gluedCountry,
  maskedNumber,
  numericToken,
  asteriskRef,
  trailingPunctuation,
  cityName,
  gluedCity,
  truncatedCity,
];

function step(text: string): string | null {
  const tokens = text.split(' ');
  for (const rule of RULES) {
    const next = rule(tokens, text);
    if (next !== null && next !== '' && next.length < text.length) return clean(next);
  }
  return null;
}

/**
 * Country code at the end of a card descriptor: the last token when it is two letters
 * ('... US'), or a known country glued to a city ('NUGEGODA COLK' -> 'LK'). Undefined otherwise.
 */
export function descriptorCountry(descriptor: string): string | undefined {
  const tokens = clean(descriptor).split(' ');
  const last = tokens.at(-1) ?? '';
  if (tokens.length > 1 && /^[A-Z]{2}$/u.test(last)) return last;
  return gluedCountry(tokens, tokens.join(' ')) === null ? undefined : last.slice(-2);
}

/**
 * Normalised merchant key: upper-case, collapsed spaces, trailing country code / city /
 * terminal id / reference removed, card-scheme noise stripped, wallet prefix removed.
 * 'SAMPLE CAFE COLOMBO 05 LK' -> 'SAMPLE CAFE'; 'PAYPAL *SAMPLEGAMES' -> 'SAMPLEGAMES'.
 */
export function normalizeMerchant(raw: string): string {
  let text = clean(raw);
  for (;;) {
    const next = step(text);
    if (next === null) return text;
    text = next;
  }
}
