import { describe, expect, it } from 'vitest';
import { isCompleteCode, isEmailAddress, normalizeCode } from './inputs.ts';

describe('normalizeCode', () => {
  it.each([
    ['123456', '123456'],
    ['123 456', '123456'],
    [' 123-456 ', '123456'],
    ['123–456', '123456'],
    ['12 34 56', '123456'],
    ['12a456', '12a456'],
  ])('%j -> %j', (raw, code) => {
    expect(normalizeCode(raw)).toBe(code);
  });
});

describe('isCompleteCode', () => {
  it.each([
    ['123456', true],
    ['12345', false],
    ['1234567', false],
    ['12a456', false],
    ['', false],
  ])('%j -> %s', (code, complete) => {
    expect(isCompleteCode(code)).toBe(complete);
  });
});

describe('isEmailAddress', () => {
  it.each([
    ['you@example.com', true],
    ['you@example', false],
    ['you', false],
    ['', false],
  ])('%j -> %s', (value, ok) => {
    expect(isEmailAddress(value)).toBe(ok);
  });
});
