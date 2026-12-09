// @vitest-environment happy-dom
/** Plan's Safe to spend row (D-129): each amount in its explanation stays on one line. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SafeToSpend } from '@nett/server/contracts.ts';
import { wholeRuns } from '@/lib/testing/whole-runs';
import { SafeToSpendRow } from './safe-to-spend-row';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });
const EXPLAIN = 'Rs 6,086 a day until 24 Dec: Rs 140,000.00 left after savings and set-asides, over 23 days.';

function safe(): SafeToSpend {
  return {
    today: LKR(608_600),
    overBy: null,
    cycle: {
      id: '0b3f1c2e-0050-4000-8000-000000000001',
      startsOn: '2026-11-25',
      endsOn: '2026-12-24',
      daysLeft: 23,
      income: LKR(25_000_000),
      savings: null,
      reserved: LKR(0),
      spentPersonal: LKR(0),
      spentToday: LKR(0),
      remaining: LKR(14_000_000),
    },
    provisional: false,
    spendableBalance: LKR(50_000_000),
    explanation: EXPLAIN,
    state: 'normal',
    upcomingBills: LKR(0),
  };
}

/** The span whose whole text is `text` (an amount inside it is its own run). */
function spanWithText(text: string): HTMLElement {
  return screen.getByText((_, el) => el !== null && el.tagName === 'SPAN' && el.textContent === text);
}

describe('<SafeToSpendRow>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps every amount in the explanation whole, while its words wrap', () => {
    render(<SafeToSpendRow safe={safe()} today="2026-12-02" />);
    expect(wholeRuns(spanWithText(EXPLAIN))).toStrictEqual(['Rs 6,086', 'Rs 140,000.00']);
  });
});
