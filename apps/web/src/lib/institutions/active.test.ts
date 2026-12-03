import { describe, expect, it } from 'vitest';
import { moveActive } from './active';

describe('moveActive (arrow keys in the picker search)', () => {
  it('moves down and up one row, stopping at the ends', () => {
    expect(moveActive(0, 'ArrowDown', 5)).toBe(1);
    expect(moveActive(4, 'ArrowDown', 5)).toBe(4);
    expect(moveActive(3, 'ArrowUp', 5)).toBe(2);
    expect(moveActive(0, 'ArrowUp', 5)).toBe(0);
  });

  it('jumps a page with PageDown and PageUp', () => {
    expect(moveActive(0, 'PageDown', 30)).toBe(8);
    expect(moveActive(25, 'PageDown', 30)).toBe(29);
    expect(moveActive(5, 'PageUp', 30)).toBe(0);
  });

  it('leaves other keys to the text field, and has nothing to move in an empty list', () => {
    expect(moveActive(2, 'Home', 5)).toBeNull();
    expect(moveActive(2, 'a', 5)).toBeNull();
    expect(moveActive(0, 'ArrowDown', 0)).toBeNull();
  });
});
