// @vitest-environment happy-dom
/**
 * Each place that shows a sentence with amounts in it keeps every amount in one run that never
 * breaks after "Rs", while its words wrap. One test per surface; the splitting itself is
 * lib/format/amount-runs.test.ts and components/nett/money-prose.test.tsx.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CashCountResult, GoalView, HoldingView, QuestionGroup } from '@nett/server/contracts.ts';
import { CashCountOutcome } from '@/components/cash/cash-count-outcome';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { GoalsSection } from '@/components/plan/goals-section';
import { HoldingsSection } from '@/components/plan/holdings-section';
import { GroupCard } from '@/components/questions/group-card';
import { stubViewport } from '@/lib/testing/sheet';

const TODAY = '2026-12-04';
const lkr = (minor: number) => ({ minor, currency: 'LKR' });

/** The text of every run that never breaks, inside `root`. */
function wholeRuns(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('span.whitespace-nowrap')].map((el) => el.textContent);
}

function noop(): void {
  // Nothing is answered here.
}

async function confirmNothing(): Promise<void> {
  // Nothing is confirmed here.
}

/** The element of `tag` whose whole text is `text`. */
function byText(tag: string, text: string): HTMLElement {
  return screen.getByText((_, el) => el !== null && el.tagName === tag && el.textContent === text);
}

const HOLDING: HoldingView = {
  id: '0b3f1c2e-000c-4000-8000-000000000001',
  accountId: '0b3f1c2e-0001-4000-8000-000000000005',
  kind: 'mmf',
  name: 'Sample Money Market Fund',
  value: lkr(31_284_017),
  costBasis: lkr(30_000_000),
  gain: lkr(1_284_017),
  priceAsOf: '2026-11-20',
  priceStale: false,
  maturityDate: null,
  daysToMaturity: null,
  detail: '8,823.456789 units at Rs 35.4554 (20 Nov)',
};

const GOAL: GoalView = {
  id: '0b3f1c2e-0002-4000-8000-0000000000b2',
  name: 'Emergency fund',
  target: lkr(60_000_000),
  fullPrice: lkr(60_000_000),
  saved: lkr(45_500_000),
  progressBps: 7583,
  monthlySavingRate: lkr(5_000_000),
  projectedDate: '2027-03-01',
  targetDate: null,
  onTrack: null,
  explanation: 'At Rs 50,000.00 a month you reach it in Mar 2027.',
  unitLabel: null,
  unitPrice: null,
  quantityMilli: null,
  depositBps: null,
};

const GROUP: QuestionGroup = {
  key: 'm:out:SAMPLE CAFE',
  label: 'SAMPLE CAFE',
  kind: 'categorize',
  count: 41,
  total: lkr(1_845_025),
  firstDate: '2026-08-02',
  lastDate: '2026-11-28',
  options: [{ id: 'a', label: 'Groceries', action: { type: 'categorize', categoryId: 'c1' }, rulable: true }],
  bestOptionId: 'a',
  representativeQuestionId: 'q1',
  sample: [],
};

const SHORT: CashCountResult = {
  countId: '0b3f1c2e-0009-4000-8000-000000000001',
  expected: lkr(325_000),
  counted: lkr(300_000),
  gap: lkr(25_000),
  transactionId: '0b3f1c2e-0009-4000-8000-000000000002',
};

const HOLDINGS = [HOLDING];
const GOALS = [GOAL];

describe('sentences with amounts keep each amount whole', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('a holding’s detail', () => {
    stubViewport(true);
    render(<HoldingsSection holdings={HOLDINGS} today={TODAY} />);
    const detail = byText('SPAN', HOLDING.detail);
    expect(wholeRuns(detail)).toStrictEqual(['Rs 35.4554']);
  });

  it('a goal’s explanation', () => {
    stubViewport(true);
    render(<GoalsSection goals={GOALS} today={TODAY} />);
    const explanation = byText('P', GOAL.explanation);
    expect(wholeRuns(explanation)).toStrictEqual(['Rs 50,000.00']);
  });

  it('a merchant group’s facts, which wrap between facts and never inside the total', () => {
    render(<GroupCard group={GROUP} today={TODAY} onChoose={noop} onSomethingElse={noop} />);
    const facts = byText('P', '41 times · Rs 18,450 · Aug–Nov');
    expect(facts.className.split(' ')).not.toContain('nett-amount');
    expect(wholeRuns(facts)).toStrictEqual(['Rs 18,450']);
  });

  it('a cash count’s outcome', () => {
    render(<CashCountOutcome result={SHORT} />);
    const title = byText('SPAN', 'Rs 250.00 went untracked');
    expect(wholeRuns(title)).toStrictEqual(['Rs 250.00']);
  });

  it('a confirmation’s consequence', async () => {
    stubViewport(true);
    await act(async () => {
      render(
        <ConfirmSheet
          open
          onOpenChange={noop}
          title="Move the savings?"
          consequence="Rs 50,000.00 moves to Sample savings. It cannot be undone here."
          confirmLabel="Move Rs 50,000.00 to Sample savings"
          onConfirm={confirmNothing}
        />,
      );
    });
    const sheet = await screen.findByRole('alertdialog', { name: 'Move the savings?' });
    expect(wholeRuns(sheet)).toStrictEqual(['Rs 50,000.00', 'Rs 50,000.00']);
  });
});
