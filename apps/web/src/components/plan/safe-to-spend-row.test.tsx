// @vitest-environment happy-dom
/** Plan's Safe to spend row (D-129): its explanation never breaks a line between "Rs" and the figure. */
import { cleanup, getDefaultNormalizer, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { SafeToSpend } from '@nett/server/contracts.ts';
import { SafeToSpendRow } from './safe-to-spend-row';

const LKR = (minor: number) => ({ minor, currency: 'LKR' });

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
    explanation:
      'Rs 6,086 a day until 24 Dec: Rs 140,000.00 left after savings and set-asides, over 23 days.',
    state: 'normal',
    upcomingBills: LKR(0),
  };
}

describe('<SafeToSpendRow>', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps every amount in the explanation whole: a no-break space after "Rs"', () => {
    render(<SafeToSpendRow safe={safe()} today="2026-12-02" />);
    // Matched exactly: the default normaliser would turn the no-break spaces into plain ones.
    const detail = screen.getByText(
      'Rs\u00A06,086 a day until 24 Dec: Rs\u00A0140,000.00 left after savings and set-asides, over 23 days.',
      { normalizer: getDefaultNormalizer({ collapseWhitespace: false }) },
    );
    expect(detail.textContent).not.toMatch(/Rs [\d]/u);
  });
});
