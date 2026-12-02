/**
 * Demo reset = wipe + seed through the real use-cases. Planning runs for real; the engine steps
 * (SMS ingest, statement import, review, cash count) are recorded fakes here and run for real in
 * the end-to-end seed against the shared stack.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QuestionCard } from '../../../src/contracts.ts';
import { getPlan } from '../../../src/planning.ts';
import { getGoals, getHoldings } from '../../../src/goals.ts';
import { listAccounts } from '../../../src/accounts.ts';
import { resetDemoWorkspace } from '../../../src/platform/demo.ts';
import type { DemoScenario, DemoUseCases } from '../../../src/platform/demo.ts';
import { DEMO_USE_CASES } from '../../../src/platform/demo-use-cases.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from './outcomes.ts';

const SCENARIO: DemoScenario = {
  sms: [
    { sender: 'COMBANK', text: 'Synthetic SMS one', receivedAt: '2026-09-02T10:00:00+05:30' },
    { sender: 'SAMPATHTXN', text: 'Synthetic SMS two', receivedAt: '2026-09-03T10:00:00+05:30' },
  ],
  statements: [
    { fileName: 'combank-sep.csv', mimeType: 'text/csv', bytes: new TextEncoder().encode('synthetic') },
  ],
};

function question(id: string, kind: QuestionCard['kind'], bestOptionId = 'a'): QuestionCard {
  return {
    id,
    kind,
    prompt: 'Synthetic question',
    detail: null,
    options: [],
    bestOptionId,
    amount: null,
    urgent: false,
    transaction: null,
    createdAt: '2026-11-30T00:00:00.000Z',
  };
}

/** Real planning use-cases, recorded fakes for the engine steps. */
function recordingUseCases(log: string[]): DemoUseCases {
  return {
    ...DEMO_USE_CASES,
    ingestSms: async (_ctx, input) => {
      log.push(`sms:${input.via}:${input.text}`);
      return { status: 'accepted', detail: { outcome: 'estimated' } };
    },
    importStatement: async (_ctx, input) => {
      log.push(`import:${input.via}:${input.fileName}`);
      return {
        importId: crypto.randomUUID(),
        status: 'reconciled',
        account: null,
        bankCode: 'combank',
        format: 'combank-csv-v1',
        periodStart: null,
        periodEnd: null,
        opening: null,
        closing: null,
        ledgerClosing: null,
        difference: null,
        selfCheck: null,
        heldReason: null,
        summary: null,
        verifiedAsOf: null,
        createdAt: new Date().toISOString(),
      };
    },
    getReviewQueue: async () => [
      question('q1', 'categorize'),
      question('q2', 'cash_count'),
      question('q3', 'transfer_or_spend'),
      question('q4', 'categorize', 'other'),
    ],
    answerQuestion: async (_ctx, input) => {
      log.push(`answer:${input.questionId}`);
      return { questionId: input.questionId, transactionId: null, rule: null, autoResolvedQuestionIds: [] };
    },
    recordCashCount: async (_ctx, input) => {
      log.push(`cash:${input.countedMinor}`);
      return {
        countId: crypto.randomUUID(),
        expected: { minor: 0, currency: 'LKR' },
        counted: { minor: input.countedMinor, currency: 'LKR' },
        gap: { minor: 0, currency: 'LKR' },
        transactionId: null,
      };
    },
  };
}

async function snapshot(user: TestUser) {
  return asUser(user, async (ctx) => {
    const places = await listAccounts(ctx, { kinds: ['bank', 'person', 'income', 'investment'] });
    const plan = await getPlan(ctx);
    const holdings = await getHoldings(ctx);
    const goals = await getGoals(ctx);
    return {
      places: places
        .filter((p) => p.systemRole === null)
        .map((p) => `${p.kind}:${p.name}`)
        .toSorted(),
      savings: plan.savings.mode,
      reserved: plan.reserved.minor,
      incomes: plan.incomeProfiles.map((i) => i.name),
      caps: plan.caps.map((c) => c.name),
      projects: plan.projects.map((p) => p.name),
      holdings: holdings.map((h) => `${h.kind}:${h.name}:${h.priceAsOf ?? '-'}`).toSorted(),
      goals: goals.map((g) => g.name).toSorted(),
    };
  });
}

describe('demo reset', () => {
  let demo: TestUser;

  beforeAll(async () => {
    demo = await createTestUser('demo-seed');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
  });

  afterAll(async () => {
    await deleteTestUsers(demo);
  });

  it('loads places, plan, investments and goals, then the scenario in order', async () => {
    const log: string[] = [];
    const summary = await resetDemoWorkspace(testSql(), demo.userId, SCENARIO, {
      useCases: recordingUseCases(log),
    });
    expect(summary).toStrictEqual({
      places: summary.places,
      sms: { estimated: 2 },
      imports: { reconciled: 1 },
      answered: 2,
    });
    expect(summary.places).toBeGreaterThan(20);
    expect(log).toStrictEqual([
      'sms:seed:Synthetic SMS one',
      'sms:seed:Synthetic SMS two',
      'import:seed:combank-sep.csv',
      'answer:q1',
      'answer:q3',
      'cash:1250000',
    ]);
    await expect(snapshot(demo)).resolves.toStrictEqual({
      places: [
        'bank:ComBank savings',
        'bank:Sampath current',
        'income:ACME HOLDINGS PVT LTD',
        'investment:Sample Bank 6-month FD',
        'investment:Sample Money Market Fund',
        'person:Ama Perera',
        'person:Kamal Silva',
        'person:Nimal Fernando',
      ],
      savings: 'percent',
      reserved: 4_000_000,
      incomes: ['ACME HOLDINGS PVT LTD'],
      caps: ['Eating out'],
      projects: ['Home renovation'],
      holdings: ['fixed_deposit:Sample Bank 6-month FD:-', 'mmf:Sample Money Market Fund:2026-11-28'],
      goals: ['Emergency fund', 'Land in Kandy'],
    });
  });

  it('gives the same workspace when run again (the wipe makes it repeatable)', async () => {
    await resetDemoWorkspace(testSql(), demo.userId, SCENARIO, { useCases: recordingUseCases([]) });
    const first = await snapshot(demo);
    await resetDemoWorkspace(testSql(), demo.userId, SCENARIO, { useCases: recordingUseCases([]) });
    await expect(snapshot(demo)).resolves.toStrictEqual(first);
  });

  it('refuses to reset a workspace that is not a demo', async () => {
    const real = await createTestUser('demo-refused');
    try {
      const outcome = await resetDemoWorkspace(testSql(), real.userId, SCENARIO, {
        useCases: recordingUseCases([]),
      })
        .then(() => 'ok')
        .catch((error: unknown) => codeOf(error));
      expect(outcome).toBe('42501');
      await expect(snapshot(real)).resolves.toMatchObject({ places: [], projects: [] });
    } finally {
      await deleteTestUsers(real);
    }
  });
});
