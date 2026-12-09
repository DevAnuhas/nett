import { describe, expect, it } from 'vitest';
import { heldMessageSummary } from './held-messages.ts';

const TODAY = '2026-12-09';
const LKR = (minor: number) => ({ minor, currency: 'LKR' });

describe('heldMessageSummary', () => {
  it('names the amount, the direction and the day', () => {
    expect(heldMessageSummary({ amount: LKR(-120_100), date: '2026-12-03' }, TODAY)).toBe(
      'Rs 1,201.00 out on 3 Dec',
    );
    expect(heldMessageSummary({ amount: LKR(80_000), date: '2026-12-03' }, TODAY)).toBe(
      'Rs 800.00 in on 3 Dec',
    );
  });

  it('says less, never something wrong, when the facts were not kept', () => {
    expect(heldMessageSummary({ amount: LKR(-500), date: null }, TODAY)).toBe('Rs 5.00 out');
    expect(heldMessageSummary({ amount: null, date: null }, TODAY)).toBe('A bank message');
  });
});
