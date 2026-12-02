import { describe, expect, it } from 'vitest';
import { NettError } from '../../../src/errors.ts';
import { aliasAllowedOn, describeAlias, maskNumber, normalizeAlias } from '../../../src/planning/aliases.ts';

describe('normalizeAlias', () => {
  it.each([
    ['card_last4', '1234', '1234'],
    ['card_last4', '#1234', '1234'],
    ['card_last4', '•••• •••• •••• 1234', '1234'],
    ['account_suffix', 'AC **0001', '0001'],
    ['account_suffix', '001', '001'],
    ['account_number', '8000000001', '8000000001'],
    ['account_number', '8000-0000 01', '8000000001'],
    ['account_number', 'ab123456', 'AB123456'],
    ['payee_pattern', '  k   perera ', 'K PERERA'],
  ] as const)('%s %j -> %j', (kind, value, normalised) => {
    expect(normalizeAlias(kind, value)).toBe(normalised);
  });

  it.each([
    ['card_last4', '123'],
    ['card_last4', '4111111111111111'],
    ['card_last4', 'abcd'],
    ['account_suffix', '12'],
    ['account_suffix', '1234567'],
    ['account_number', '12345'],
    ['account_number', '1234/5678'],
    ['payee_pattern', ' x '],
  ] as const)('rejects %s %j', (kind, value) => {
    expect(() => normalizeAlias(kind, value)).toThrow(NettError);
  });

  it('never stores a full card number as a card alias', () => {
    expect(() => normalizeAlias('card_last4', '4000 0000 0000 1234')).toThrow(/last 4 digits/u);
  });
});

describe('aliasAllowedOn', () => {
  it('keeps card and account identifiers on statement places', () => {
    expect(aliasAllowedOn('card_last4', 'bank')).toBe(true);
    expect(aliasAllowedOn('card_last4', 'credit_card')).toBe(true);
    expect(aliasAllowedOn('card_last4', 'cash')).toBe(false);
    expect(aliasAllowedOn('account_number', 'person')).toBe(false);
  });
  it('allows payee patterns on people and own accounts, not on categories', () => {
    expect(aliasAllowedOn('payee_pattern', 'person')).toBe(true);
    expect(aliasAllowedOn('payee_pattern', 'bank')).toBe(true);
    expect(aliasAllowedOn('payee_pattern', 'expense')).toBe(false);
    expect(aliasAllowedOn('payee_pattern', 'income')).toBe(false);
  });
});

describe('describeAlias', () => {
  it('never prints a full account number', () => {
    expect(describeAlias('account_number', '8000000001')).toBe('account number ending 0001');
    expect(describeAlias('card_last4', '1234')).toBe('card ending 1234');
  });
});

describe('maskNumber', () => {
  it('keeps short masks and masks full numbers', () => {
    expect(maskNumber('•••• 0001')).toBe('•••• 0001');
    expect(maskNumber('8000000001')).toBe('•••• 0001');
    expect(maskNumber('AC **0001')).toBe('AC **0001');
    expect(maskNumber('4000 0000 0000 1234')).toBe('•••• 1234');
  });
});
