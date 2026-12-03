import { describe, expect, it } from 'vitest';
import { isStartOverConfirmation } from './start-over';

describe('isStartOverConfirmation', () => {
  it.each(['start over', 'Start over', ' START OVER '])('accepts %j', (typed) => {
    expect(isStartOverConfirmation(typed)).toBe(true);
  });

  it.each(['', 'start', 'startover', 'start  over', 'yes', null, undefined, 42])('refuses %j', (typed) => {
    expect(isStartOverConfirmation(typed)).toBe(false);
  });
});
