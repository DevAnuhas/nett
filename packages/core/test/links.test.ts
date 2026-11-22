import { describe, expect, it } from 'vitest';
import { questionUrl } from '../src/links.ts';

describe('questionUrl', () => {
  it('links to the questions screen with the question in front', () => {
    expect(questionUrl('3f2a')).toBe('/questions?q=3f2a');
  });
  it('encodes the id', () => {
    expect(questionUrl('a b&c')).toBe('/questions?q=a%20b%26c');
  });
});
