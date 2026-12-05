import { describe, expect, it } from 'vitest';
import { INSTITUTIONS, institutionByCode, institutionSupport, supportFrom } from '../src/institutions.ts';
import type { Institution } from '../src/institutions.ts';
import { PARSERS } from '../src/parsers/index.ts';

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

/** A logo file is `<code>.svg` or `<code>.png`; no logo is fine (monogram tile). */
function logoNamedAfterCode(i: Institution): boolean {
  return [null, `${i.code}.svg`, `${i.code}.png`].includes(i.logo);
}

/** The badge says Nett reads something for this institution. */
function claimsParser(i: Institution): boolean {
  return institutionSupport(i.code) !== 'manual';
}

function lower(values: readonly string[]): string[] {
  return values.map((v) => v.toLowerCase());
}

describe('the institutions registry', () => {
  it("lists the owner's banks and the other deposit-taking licensed banks, and the three wallets", () => {
    expect(names('bank').toSorted()).toStrictEqual([...OWNER_LISTED, ...CBSL_ADDED].toSorted());
    expect(names('wallet').toSorted()).toStrictEqual(['Dialog Genie', 'FriMi', 'PayPal']);
  });

  it('is in name order within each kind, so the picker reads alphabetically', () => {
    for (const kind of ['bank', 'wallet'] as const) {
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
