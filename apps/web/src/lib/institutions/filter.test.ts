import { describe, expect, it } from 'vitest';
import { filterInstitutions, monogram, SUPPORT_LABEL } from './filter';
import type { InstitutionOption } from './filter';

function option(code: string, name: string, shortCode: string, aliases: string[] = []): InstitutionOption {
  return { code, name, shortCode, kind: 'bank', aliases, logo: null, support: 'manual' };
}

const BANKS: readonly InstitutionOption[] = [
  option('boc', 'Bank of Ceylon', 'BOC', ['ceylon']),
  option('bochina', 'Bank of China', 'BOCHINA', ['china']),
  option('combank', 'Commercial Bank of Ceylon', 'COMBANK', ['commercial', 'comb']),
  option('hnb', 'Hatton National Bank', 'HNB', ['hatton']),
  option('nsb', 'National Savings Bank', 'NSB'),
  option('peoples', "People's Bank", 'PEOPLES', ['people', 'peoples']),
  option('sampath', 'Sampath Bank', 'SAMPATH'),
  option('smib', 'State Mortgage & Investment Bank', 'SMIB', ['state mortgage and investment bank']),
];

function codes(query: string): string[] {
  return filterInstitutions(BANKS, query).map((o) => o.code);
}

describe('filterInstitutions', () => {
  it('lists everything, in order, for an empty or blank query', () => {
    expect(codes('')).toStrictEqual(BANKS.map((b) => b.code));
    expect(codes('   ')).toStrictEqual(BANKS.map((b) => b.code));
  });

  it('matches the start of any word of the name, the short code or an alias, any case', () => {
    expect(codes('samp')).toStrictEqual(['sampath']);
    expect(codes('HATTON')).toStrictEqual(['hnb']);
    expect(codes('hnb')).toStrictEqual(['hnb']);
    expect(codes('comm')).toStrictEqual(['combank']);
  });

  it('needs every word typed: "bank cey" is the two Ceylon banks', () => {
    expect(codes('bank cey')).toStrictEqual(['boc', 'combank']);
    expect(codes('ceylon commercial')).toStrictEqual(['combank']);
  });

  it('puts an exact short code first, then names that start with what was typed', () => {
    expect(codes('boc')).toStrictEqual(['boc', 'bochina']);
    expect(codes('bank of')).toStrictEqual(['boc', 'bochina', 'combank']);
    expect(codes('national')).toStrictEqual(['nsb', 'hnb']);
  });

  it('ignores apostrophes, ampersands and accents', () => {
    expect(codes('peoples')).toStrictEqual(['peoples']);
    expect(codes("people's")).toStrictEqual(['peoples']);
    expect(codes('mortgage & investment')).toStrictEqual(['smib']);
    expect(codes('mortgage and')).toStrictEqual(['smib']);
    expect(
      filterInstitutions([option('cafe', 'Café Bank', 'CAFE')], 'cafe').map((o) => o.code),
    ).toStrictEqual(['cafe']);
  });

  it('finds nothing for a word in no name', () => {
    expect(codes('zzz')).toStrictEqual([]);
    expect(codes('ank')).toStrictEqual([]);
  });
});

describe('monogram', () => {
  it('is a short code of up to 4 letters, or the initials of the name', () => {
    expect(monogram(option('boc', 'Bank of Ceylon', 'BOC'))).toBe('BOC');
    expect(monogram(option('dfcc', 'DFCC Bank', 'DFCC'))).toBe('DFCC');
    expect(monogram(option('amana', 'Amana Bank', 'AMANA'))).toBe('AB');
    expect(monogram(option('unionb', 'Union Bank of Colombo', 'UNIONBANK'))).toBe('UBC');
    expect(monogram(option('frimi', 'FriMi', 'FRIMI'))).toBe('FR');
  });
});

describe('support labels', () => {
  it('says what nett reads, in the words the picker shows', () => {
    expect(SUPPORT_LABEL).toStrictEqual({
      sms_and_statements: 'SMS + statements',
      statements: 'Statements',
      manual: 'Manual',
    });
  });
});
