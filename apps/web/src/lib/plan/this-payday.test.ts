import { describe, expect, it } from 'vitest';
import type { PlanView, SafeToSpend } from '@nett/server/contracts.ts';
import {
  SKIP_CONSEQUENCE,
  decisionInput,
  moveConsequence,
  moveLabel,
  proposalSentence,
  savingsProposal,
} from './this-payday';

const lkr = (minor: number) => ({ minor, currency: 'LKR' });
const CYCLE = '0b3f1c2e-0004-4000-8000-000000000001';
const FROM = '0b3f1c2e-0001-4000-8000-0000000000a1';
const TO = '0b3f1c2e-0001-4000-8000-0000000000a2';
const NAMES = new Map([
  [FROM, 'ComBank debit'],
  [TO, 'Sampath savings'],
]);

function safe(savings: NonNullable<SafeToSpend['cycle']>['savings'], id: string | null = CYCLE): SafeToSpend {
  return {
    today: lkr(144_084),
    overBy: null,
    cycle: {
      id,
      startsOn: '2026-11-25',
      endsOn: '2026-12-24',
      daysLeft: 21,
      income: lkr(25_000_000),
      savings,
      reserved: lkr(4_500_000),
      spentPersonal: lkr(10_316_050),
      spentToday: lkr(85_000),
      remaining: lkr(5_183_950),
    },
    provisional: false,
    spendableBalance: lkr(14_528_050),
    explanation: 'Rs 2,468 a day until 24 Dec: Rs 51,839.50 left after savings and set-asides, over 21 days.',
    state: 'normal',
    upcomingBills: lkr(0),
  };
}

const PLAN: PlanView = {
  savings: { mode: 'fixed', value: 5_000_000, fromAccountId: FROM, toAccountId: TO },
  reserved: lkr(4_500_000),
  defaultCycleDays: 30,
  incomeProfiles: [],
  caps: [],
  sharedBills: [],
  projects: [],
};

const PROPOSED = { proposed: lkr(5_000_000), status: 'proposed' as const };

describe('savingsProposal', () => {
  it('offers the current cycle’s proposed savings, with the plan’s two accounts', () => {
    expect(savingsProposal(safe(PROPOSED), PLAN, NAMES)).toStrictEqual({
      cycleId: CYCLE,
      amount: lkr(5_000_000),
      fromName: 'ComBank debit',
      toName: 'Sampath savings',
    });
  });

  it('offers nothing once it is decided, when nothing was proposed, or with no cycle', () => {
    const cases: SafeToSpend[] = [
      safe({ ...PROPOSED, status: 'confirmed' }),
      safe({ ...PROPOSED, status: 'skipped' }),
      safe({ ...PROPOSED, status: 'none' }),
      safe({ proposed: lkr(0), status: 'proposed' }),
      safe(null),
      safe(PROPOSED, null),
      { ...safe(PROPOSED), cycle: null, provisional: true, state: 'no_payday' as const },
    ];
    expect(cases.map((c) => savingsProposal(c, PLAN, NAMES))).toStrictEqual(cases.map(() => null));
  });

  it('leaves out an account it cannot name', () => {
    expect(savingsProposal(safe(PROPOSED), PLAN, new Map())).toMatchObject({ fromName: null, toName: null });
  });
});

describe('the words', () => {
  const named = {
    cycleId: CYCLE,
    amount: lkr(5_000_000),
    fromName: 'ComBank debit',
    toName: 'Sampath savings',
  };
  const unnamed = { ...named, fromName: null, toName: null };

  it('says the sentence and the button the app says', () => {
    expect([proposalSentence(named), moveLabel(named)]).toStrictEqual([
      'Payday savings: move Rs 50,000.00 from ComBank debit to Sampath savings.',
      'Move Rs 50,000.00 to Sampath savings',
    ]);
    expect([proposalSentence(unnamed), moveLabel(unnamed)]).toStrictEqual([
      'Payday savings: move Rs 50,000.00 to savings.',
      'Move Rs 50,000.00 to savings',
    ]);
  });

  it('states what each choice does before it is done', () => {
    expect(moveConsequence(named)).toBe(
      "Nett records an estimated transfer of Rs 50,000.00 from ComBank debit to Sampath savings. Your statements confirm it later. If it doesn't happen, void it from its transaction in Timeline.",
    );
    expect(moveConsequence(unnamed)).toBe(
      "Nett records an estimated transfer of Rs 50,000.00. Your statements confirm it later. If it doesn't happen, void it from its transaction in Timeline.",
    );
    expect(SKIP_CONSEQUENCE).toBe(
      "Nothing moves to savings this cycle, and Nett won't ask again until the next payday.",
    );
  });

  it('decides the cycle it was offered for', () => {
    expect([decisionInput(named, 'confirm'), decisionInput(named, 'skip')]).toStrictEqual([
      { section: 'savings_decision', cycleId: CYCLE, decision: 'confirm' },
      { section: 'savings_decision', cycleId: CYCLE, decision: 'skip' },
    ]);
  });

  it('sends confirmNotDuplicate only for Move anyway', () => {
    expect(decisionInput(named, 'confirm', { confirmNotDuplicate: true })).toStrictEqual({
      section: 'savings_decision',
      cycleId: CYCLE,
      decision: 'confirm',
      confirmNotDuplicate: true,
    });
    expect(decisionInput(named, 'confirm', { confirmNotDuplicate: false })).toStrictEqual({
      section: 'savings_decision',
      cycleId: CYCLE,
      decision: 'confirm',
    });
  });
});
