import { describe, expect, it } from 'vitest';
import { describedBy } from './aria';

describe('describedBy', () => {
  it('joins the ids of what is on screen, in order', () => {
    expect(describedBy('hint', 'error')).toBe('hint error');
    expect(describedBy('hint', false, null, undefined, '', 'error')).toBe('hint error');
  });

  it('is undefined when nothing describes the control', () => {
    expect(describedBy()).toBeUndefined();
    expect(describedBy(false, null)).toBeUndefined();
  });
});
