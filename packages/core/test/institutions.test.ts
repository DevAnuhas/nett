import { describe, expect, it } from 'vitest';
import { MONOGRAM_MAX_LETTERS, monogram, tileMark } from '../src/institution-tile.ts';
import {
  INSTITUTION_KINDS,
  INSTITUTIONS,
  institutionByCode,
  institutionFitsPlace,
  institutionKindsFor,
  institutionSupport,
  institutionsFor,
  supportFrom,
} from '../src/institutions.ts';
import type { Institution } from '../src/institutions.ts';
import { PARSERS, parserForSender } from '../src/parsers/index.ts';
import { normalizeSender } from '../src/sender.ts';
import { ACCOUNT_KINDS } from '../src/types.ts';

/** The banks the owner listed (UI run 5 brief), all on CBSL's licensed lists as at 1 Dec 2026. */
const OWNER_LISTED = [
  'Amana Bank',
  'Bank of Ceylon',
  'Cargills Bank',
  'Commercial Bank of Ceylon',
  'DFCC Bank',
  'HSBC',
  'Hatton National Bank',
  'National Development Bank',
  'National Savings Bank',
  'Nations Trust Bank',
  "People's Bank",
  'Sampath Bank',
  'Seylan Bank',
  'Standard Chartered',
  'Union Bank',
  'Pan Asia Bank',
  'Sanasa Development Bank',
  'HDFC Bank of Sri Lanka',
  'Pradeshiya Sanwardhana Bank',
];

/** Licensed by CBSL and taking public deposits, but not on the owner's list (D-050). */
const CBSL_ADDED = [
  'Bank of China',
  'Citibank',
  'Deutsche Bank',
  'Habib Bank',
  'Indian Bank',
  'Indian Overseas Bank',
  'MCB Bank',
  'Public Bank Berhad',
  'State Bank of India',
  'State Mortgage & Investment Bank',
];

function names(kind: Institution['kind']): string[] {
  return INSTITUTIONS.filter((i) => i.kind === kind).map((i) => i.name);
}

/** The card networks a credit card can name (D-130). */
const CARDS = ['American Express', 'Mastercard', 'UnionPay', 'Visa'];

/** The 32 codes installed builds know: they stay, in this order, at the head of the catalog. */
const INSTALLED_CODES = [
  'amana',
  'boc',
  'bochina',
  'cargills',
  'citi',
  'combank',
  'deutsche',
  'dfcc',
  'habib',
  'hnb',
  'hdfc',
  'hsbc',
  'indianbank',
  'iob',
  'mcb',
  'ndb',
  'nsb',
  'ntb',
  'pabc',
  'peoples',
  'psb',
  'publicbank',
  'sampath',
  'sdb',
  'seylan',
  'scb',
  'sbi',
  'smib',
  'unionb',
  'genie',
  'frimi',
  'paypal',
];

/** A logo file is `<code>.svg` or `<code>.png`; no logo is fine (monogram tile). */
function logoNamedAfterCode(i: Institution): boolean {
  return [null, `${i.code}.svg`, `${i.code}.png`].includes(i.logo);
}

/** The badge says Nett reads something for this institution. */
function claimsParser(i: Institution): boolean {
  return institutionSupport(i.code) !== 'manual';
}

/** A row missing a code, name or short code, or of a kind the catalog does not know. */
function incomplete(i: Institution): boolean {
  return i.code === '' || i.name.trim() === '' || i.shortCode === '' || !INSTITUTION_KINDS.includes(i.kind);
}

/** Letters as people see them. */
function letterCount(text: string): number {
  return [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length;
}

function lower(values: readonly string[]): string[] {
  return values.map((v) => v.toLowerCase());
}

/** Every SMS sender id the catalog lists. */
function listedSenders(): string[] {
  return INSTITUTIONS.flatMap((i) => [...(i.smsSenders ?? [])]);
}

/** In its one form, and not a plug-in bank's (its parser lists those). */
function acceptableSender(sender: string): boolean {
  return normalizeSender(sender) === sender && parserForSender(sender) === null;
}

describe('the institutions registry', () => {
  it("lists the owner's banks and the other deposit-taking licensed banks, the three wallets and the card networks", () => {
    expect(names('bank').toSorted()).toStrictEqual([...OWNER_LISTED, ...CBSL_ADDED].toSorted());
    expect(names('wallet').toSorted()).toStrictEqual(['Dialog Pay', 'FriMi', 'PayPal']);
    expect(names('card').toSorted()).toStrictEqual(CARDS);
  });

  it('keeps the rows installed builds know first and in order: new rows only ever go after them', () => {
    expect(INSTITUTIONS.slice(0, INSTALLED_CODES.length).map((i) => i.code)).toStrictEqual(INSTALLED_CODES);
    expect(INSTITUTIONS.slice(INSTALLED_CODES.length).map((i) => i.kind)).toStrictEqual(
      CARDS.map(() => 'card'),
    );
  });

  it('is in name order within each kind, so the picker reads alphabetically', () => {
    for (const kind of INSTITUTION_KINDS) {
      const list = names(kind);
      expect(list).toStrictEqual(list.toSorted((a, b) => a.localeCompare(b, 'en')));
    }
  });

  it('has unique codes, names and short codes, codes the database accepts', () => {
    const codes = INSTITUTIONS.map((i) => i.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(lower(INSTITUTIONS.map((i) => i.name))).size).toBe(INSTITUTIONS.length);
    expect(new Set(lower(INSTITUTIONS.map((i) => i.shortCode))).size).toBe(INSTITUTIONS.length);
    expect(codes.filter((c) => !/^[a-z][a-z0-9_-]{1,30}$/u.test(c))).toStrictEqual([]);
  });

  it('gives every row a code, a name, a short code and a kind it knows', () => {
    expect(INSTITUTIONS.filter((i) => incomplete(i)).map((i) => i.code)).toStrictEqual([]);
  });

  it('ships no SMS sender ids yet: they come from the banks, verified, never guessed (D-132)', () => {
    expect(INSTITUTIONS.filter((i) => i.smsSenders !== undefined).map((i) => i.code)).toStrictEqual([]);
  });

  it('would list a sender only in its one form, never a plug-in bank’s, never twice', () => {
    const senders = listedSenders();
    expect(senders.filter((s) => !acceptableSender(s))).toStrictEqual([]);
    expect(new Set(senders).size).toBe(senders.length);
  });

  it('draws a row with a logo file as that logo', () => {
    const withLogo = INSTITUTIONS.filter((i) => i.logo !== null);
    expect(withLogo.map((i) => tileMark(i))).toStrictEqual(
      withLogo.map((i) => ({ kind: 'logo', file: i.logo })),
    );
  });

  it('draws a row without one as a monogram of at most three letters', () => {
    const without = INSTITUTIONS.filter((i) => i.logo === null);
    const texts = without.map((i) => monogram(i.name, i.shortCode));
    expect(without.map((i) => tileMark(i))).toStrictEqual(texts.map((text) => ({ kind: 'monogram', text })));
    expect(texts.filter((text) => letterCount(text) > MONOGRAM_MAX_LETTERS)).toStrictEqual([]);
  });

  it('names each logo after its code, as an SVG or a PNG', () => {
    const misnamed = INSTITUTIONS.filter((i) => !logoNamedAfterCode(i));
    expect(misnamed.map((i) => i.code)).toStrictEqual([]);
  });

  it('keeps the codes existing accounts already store', () => {
    expect(institutionByCode('combank')?.name).toBe('Commercial Bank of Ceylon');
    expect(institutionByCode('sampath')?.name).toBe('Sampath Bank');
  });

  it('has a bank for every statement parser', () => {
    const missing = PARSERS.filter((p) => institutionByCode(p.bankCode)?.kind !== 'bank');
    expect(missing.map((p) => p.bankCode)).toStrictEqual([]);
  });
});

describe('institutionByCode', () => {
  it("keeps Dialog Genie's code under its new name, Dialog Pay, and its old name as a search term", () => {
    expect(institutionByCode('genie')).toMatchObject({ name: 'Dialog Pay', kind: 'wallet' });
    expect(institutionByCode('genie')?.aliases).toContain('genie');
  });

  it('finds by code and nothing else', () => {
    expect(institutionByCode('hnb')?.shortCode).toBe('HNB');
    expect(institutionByCode('HNB')).toBeNull();
    expect(institutionByCode('nope')).toBeNull();
    expect(institutionByCode('')).toBeNull();
  });
});

describe('institution support', () => {
  it('is derived from the parser registry: senders and statements, statements only, or manual', () => {
    expect(supportFrom({ smsSenders: ['SAMPLEBANK'] })).toBe('sms_and_statements');
    expect(supportFrom({ smsSenders: [] })).toBe('statements');
    expect(supportFrom(null)).toBe('manual');
  });

  it('says SMS and statements only for banks Nett can read, and manual for every other', () => {
    const readable = new Set(PARSERS.map((p) => p.bankCode));
    const overclaims = INSTITUTIONS.filter((i) => claimsParser(i) !== readable.has(i.code));
    expect(overclaims.map((i) => i.code)).toStrictEqual([]);
    expect(institutionSupport('combank')).toBe('sms_and_statements');
    expect(institutionSupport('boc')).toBe('manual');
    expect(institutionSupport('paypal')).toBe('manual');
    expect(institutionSupport('nope')).toBe('manual');
  });
});

describe('which institutions a place picks from (D-130)', () => {
  it('gives bank accounts and credit cards banks, wallets wallets, and every other kind nothing', () => {
    expect(institutionKindsFor('bank')).toStrictEqual(['bank']);
    expect(institutionKindsFor('credit_card')).toStrictEqual(['bank']);
    expect(institutionKindsFor('wallet')).toStrictEqual(['wallet']);
    const others = ACCOUNT_KINDS.filter((k) => !['bank', 'credit_card', 'wallet'].includes(k));
    for (const kind of others) expect(institutionKindsFor(kind)).toStrictEqual([]);
  });

  it("lists a card's banks in catalog order, and no card network", () => {
    const banks = INSTITUTIONS.filter((i) => i.kind === 'bank').map((i) => i.code);
    expect(institutionsFor('credit_card').map((i) => i.code)).toStrictEqual(banks);
    expect(institutionsFor('cash')).toStrictEqual([]);
  });

  it('lets no kind of place pick a card network: routing keys on the bank code', () => {
    const cards = INSTITUTIONS.filter((i) => i.kind === 'card').map((i) => i.code);
    expect(cards.length).toBeGreaterThan(0);
    const picked = ACCOUNT_KINDS.flatMap((place) =>
      cards.filter((code) => institutionFitsPlace(place, code)).map((code) => `${place}:${code}`),
    );
    expect(picked).toStrictEqual([]);
  });

  it.each([
    ['credit_card', 'combank', true],
    ['bank', 'sampath', true],
    ['wallet', 'paypal', true],
    ['credit_card', 'visa', false],
    ['credit_card', 'amex', false],
    ['bank', 'visa', false],
    ['wallet', 'visa', false],
    ['credit_card', 'paypal', false],
    ['cash', 'genie', false],
    ['bank', 'nope', false],
  ] as const)('says whether %s can belong to %s: %s', (place, code, fits) => {
    expect(institutionFitsPlace(place, code)).toBe(fits);
  });
});
