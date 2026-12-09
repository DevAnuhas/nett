import { describe, expect, it } from 'vitest';
import { contrastRatio, mix } from '../src/contrast.ts';

describe('contrast', () => {
  it('measures contrast as WCAG 2 does', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('gives the same ratio whichever colour is named first, and 1 for a colour on itself', () => {
    expect(contrastRatio('#86E3A8', '#06130C')).toBe(contrastRatio('#06130C', '#86E3A8'));
    expect(contrastRatio('#86E3A8', '#86e3a8')).toBe(1);
  });

  it('mixes a colour at an opacity over another as the browser paints it', () => {
    expect(mix('#ffffff', '#000000', 0.5)).toBe('#808080');
    expect(mix('#86E3A8', '#070C0A', 1)).toBe('#86e3a8');
    expect(mix('#86E3A8', '#070C0A', 0)).toBe('#070c0a');
  });

  it.each(['#fff', '86E3A8', '#86E3A8FF', 'mint', ''])('refuses %j, which is not #rrggbb', (bad) => {
    expect(() => contrastRatio(bad, '#000000')).toThrow('not a #rrggbb colour');
    expect(() => mix('#000000', bad, 0.5)).toThrow('not a #rrggbb colour');
  });

  it.each([-0.1, 1.1, Number.NaN])('refuses an opacity of %j', (alpha) => {
    expect(() => mix('#000000', '#ffffff', alpha)).toThrow('opacity must be between 0 and 1');
  });
});
