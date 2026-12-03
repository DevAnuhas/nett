import { describe, expect, it } from 'vitest';
import { timelineTitle } from './title';

const PLACES = [
  { id: 'a1', name: 'ComBank savings' },
  { id: 'a2', name: 'Sample Capital Money Market Fund' },
];

describe('timelineTitle', () => {
  it('is the account name when the timeline is scoped to one account', () => {
    expect(timelineTitle('a2', PLACES)).toBe('Sample Capital Money Market Fund');
  });

  it('is Timeline when unscoped, or when the account is not one it can name', () => {
    expect(timelineTitle(null, PLACES)).toBe('Timeline');
    expect(timelineTitle('gone', PLACES)).toBe('Timeline');
    expect(timelineTitle('a1', null)).toBe('Timeline');
  });
});
