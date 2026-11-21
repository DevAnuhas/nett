import { describe, expect, it } from 'vitest';
import type { AccountSummary, QuestionCard } from '../../../src/contracts.ts';
import { answerFor, matchAnswer, toQuestionAnswer } from '../../../src/platform/demo.ts';
import type { DemoAnswer } from '../../../src/platform/demo.ts';
import { demoScenario } from '../../../src/platform/demo-scenario.ts';
import { loadScenario } from '../../../../../scripts/lib/demo/scenario.ts';

const SCENARIO_DIR = new URL('../../../../core/test/fixtures/scenarios/demo-3-months', import.meta.url)
  .pathname;

function place(id: string, kind: AccountSummary['kind'], name: string): AccountSummary {
  return {
    id,
    kind,
    name,
    currency: null,
    bankCode: null,
    numberMasked: null,
    systemRole: null,
    isSpendable: false,
    icon: null,
    archived: false,
    balances: [],
    verification: null,
  };
}

const PLACES = [
  place('c-groceries', 'expense', 'Groceries'),
  place('c-phone', 'expense', 'Phone & internet'),
  place('p-ama', 'person', 'Ama Perera'),
  place('p-kamal', 'person', 'Kamal Silva'),
  place('i-salary', 'income', 'Salary'),
  place('v-mmf', 'investment', 'Sample Capital MMF'),
];

function card(merchant: string, date: string, minor: number, fx = false): QuestionCard {
  return {
    id: 'q',
    kind: 'categorize',
    prompt: 'p',
    detail: null,
    options: [],
    bestOptionId: 'a',
    amount: null,
    urgent: false,
    createdAt: '2026-11-30T00:00:00Z',
    transaction: {
      id: 't',
      kind: 'purchase',
      state: 'estimated',
      source: 'sms',
      purchaseDate: date,
      postedDate: null,
      occurredAt: null,
      description: `PURCHASE ${merchant}`,
      merchant: null,
      account: null,
      amount: { minor, currency: 'LKR' },
      counterpartLabel: 'Uncategorised',
      projectId: null,
      confidence: 0,
      hasOpenQuestion: true,
      original: fx ? { minor: 599, currency: 'USD' } : null,
    },
  };
}

describe('toQuestionAnswer', () => {
  it('maps every scenario answer type to a custom answer saved as a rule', () => {
    expect([
      toQuestionAnswer({ type: 'categorize', category: 'GROCERIES' }, PLACES),
      toQuestionAnswer(
        { type: 'split', category: 'Phone & internet', people: ['Ama Perera', 'Kamal Silva'] },
        PLACES,
      ),
      toQuestionAnswer({ type: 'person', person: 'Kamal Silva' }, PLACES),
      toQuestionAnswer({ type: 'income', source: 'Salary' }, PLACES),
      toQuestionAnswer({ type: 'investment', place: 'SAMPLE CAPITAL MMF' }, PLACES),
      toQuestionAnswer({ type: 'other' }, PLACES),
    ]).toStrictEqual([
      { custom: { type: 'categorize', categoryId: 'c-groceries' }, saveAsRule: true },
      {
        custom: {
          type: 'split',
          categoryId: 'c-phone',
          myWeight: 1,
          shares: [
            { personId: 'p-ama', weight: 1 },
            { personId: 'p-kamal', weight: 1 },
          ],
        },
        saveAsRule: true,
      },
      { custom: { type: 'person', personId: 'p-kamal' }, saveAsRule: true },
      { custom: { type: 'income', incomeAccountId: 'i-salary' }, saveAsRule: true },
      { custom: { type: 'transfer', toAccountId: 'v-mmf' }, saveAsRule: true },
      null,
    ]);
  });

  it('fails loudly on a place the workspace does not have', () => {
    expect(() => toQuestionAnswer({ type: 'categorize', category: 'Yachts' }, PLACES)).toThrow(/Yachts/u);
  });
});

function rides(date: string): DemoAnswer {
  return {
    date,
    amountMinor: -60_740,
    name: 'SAMPLE RIDES',
    answer: { type: 'categorize', category: 'Groceries' },
  };
}

describe('matchAnswer', () => {
  it('matches by name and amount, preferring the same date, else within 3 days', () => {
    const answers = [rides('2026-09-03'), rides('2026-09-10')];
    expect([
      answerFor(card('SAMPLE RIDES', '2026-09-10', -60_740), answers)?.date,
      answerFor(card('SAMPLE RIDES', '2026-09-05', -60_740), answers)?.date,
      answerFor(card('SAMPLE RIDES', '2026-09-20', -60_740), answers),
      answerFor(card('SAMPLE RIDES', '2026-09-03', -60_741), answers),
    ]).toStrictEqual(['2026-09-10', '2026-09-03', null, null]);
  });

  it('accepts either name inside the other', () => {
    const mmf: DemoAnswer = {
      date: '2026-09-28',
      amountMinor: -5_000_000,
      name: 'SAMPLE CAPITAL MMF/UNITS',
      answer: { type: 'investment', place: 'Sample Capital MMF' },
    };
    const decoy: DemoAnswer = { ...mmf, name: 'SOMETHING ELSE' };
    const transfer = card('SAMPLE CAPITAL MMF', '2026-09-28', -5_000_000);
    const question = {
      ...transfer,
      transaction: { ...transfer.transaction!, description: 'SAMPLE CAPITAL MMF' },
    };
    expect(matchAnswer(question, [mmf, decoy])).toStrictEqual({
      plan: mmf,
      saveAsRule: true,
    });
  });

  it('allows 5 % on foreign-currency purchases only', () => {
    const music: DemoAnswer = {
      date: '2026-09-04',
      amountMinor: -207_254,
      name: 'SAMPLEMUSIC.COM',
      answer: { type: 'categorize', category: 'Groceries' },
    };
    expect([
      answerFor(card('SAMPLEMUSIC.COM', '2026-09-04', -207_374, true), [music])?.name,
      answerFor(card('SAMPLEMUSIC.COM', '2026-09-04', -207_374, false), [music]),
      answerFor(card('SAMPLEMUSIC.COM', '2026-09-04', -230_000, true), [music]),
    ]).toStrictEqual(['SAMPLEMUSIC.COM', null, null]);
  });

  it('falls back to a unique amount and date, without saving a rule; ambiguity answers nothing', () => {
    const kamal: DemoAnswer = {
      date: '2026-09-20',
      amountMinor: 100_000,
      name: 'KAMAL SILVA',
      answer: { type: 'person', person: 'Kamal Silva' },
    };
    const ama: DemoAnswer = {
      ...kamal,
      name: 'AMA PERERA',
      answer: { type: 'person', person: 'Ama Perera' },
    };
    const credit = card('DIGITAL BANKING DIVISION', '2026-09-20', 100_000);
    expect([matchAnswer(credit, [kamal]), matchAnswer(credit, [kamal, ama])]).toStrictEqual([
      { plan: kamal, saveAsRule: false },
      null,
    ]);
  });
});

describe('bundled demo scenario', () => {
  it('is the generated fixture, byte for byte (run `bun run gen:demo-scenario` when this fails)', async () => {
    await expect(loadScenario(SCENARIO_DIR)).resolves.toStrictEqual(demoScenario());
  });

  it('answers every question except the asset sale, which stays open', () => {
    const others = demoScenario().answers.filter((a) => a.answer.type === 'other');
    expect(others.map((a) => a.name)).toStrictEqual(['SAMPLE AUTO TRADERS']);
  });
});
