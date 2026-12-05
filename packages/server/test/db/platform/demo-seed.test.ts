/**
 * Demo reset = wipe + seed through the real use-cases. Planning runs for real; the engine steps
 * (SMS ingest, statement import, review, cash count) are recorded fakes here and run for real in
 * the end-to-end seed against the shared stack.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listAccounts } from '../../../src/accounts.ts';
import type { QuestionCard } from '../../../src/contracts.ts';
import { getGoals, getHoldings } from '../../../src/goals.ts';
import { getPlan } from '../../../src/planning.ts';
import { resetDemoWorkspace } from '../../../src/platform/demo.ts';
import type { DemoScenario, DemoUseCases } from '../../../src/platform/demo.ts';
import { DEMO_USE_CASES } from '../../../src/platform/demo-use-cases.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from './outcomes.ts';

const SCENARIO: DemoScenario = {
  story: {
    firstDay: '2026-09-01',
    lastDay: '2026-11-30',
    offsetDays: 0,
    timeZone: 'Asia/Colombo',
    lastPayday: '2026-11-25',
  },
  sms: [
    { sender: 'COMBANK', text: 'Synthetic SMS one', receivedAt: '2026-09-02T10:00:00+05:30' },
    { sender: 'SAMPATHTXN', text: 'Synthetic SMS two', receivedAt: '2026-09-03T10:00:00+05:30' },
  ],
  statements: [
    { fileName: 'combank-sep.csv', mimeType: 'text/csv', bytes: new TextEncoder().encode('synthetic') },
  ],
  answers: [
    {
      date: '2026-09-03',
      amountMinor: -60_740,
      name: 'SAMPLE RIDES',
      answer: { type: 'categorize', category: 'Transport' },
    },
    { date: '2026-10-03', amountMinor: 185_000_000, name: 'SAMPLE AUTO TRADERS', answer: { type: 'other' } },
  ],
};

interface Subject {
  merchant: string;
  date: string;
  minor: number;
}

function question(id: string, subject: Subject | null): QuestionCard {
  return {
    id,
    kind: 'categorize',
    prompt: 'Synthetic question',
    detail: null,
    options: [],
    bestOptionId: 'a',
    amount: null,
    urgent: false,
    createdAt: '2026-11-30T00:00:00.000Z',
    provenance: 'none',
    preselectedOptionId: null,
    proposal: null,
    transaction:
      subject === null
        ? null
        : {
            id: crypto.randomUUID(),
            kind: 'purchase',
            state: 'estimated',
            source: 'sms',
            purchaseDate: subject.date,
            postedDate: null,
            occurredAt: null,
            description: subject.merchant,
            merchant: subject.merchant,
            account: null,
            amount: { minor: subject.minor, currency: 'LKR' },
            counterpartLabel: 'Uncategorised',
            projectId: null,
            confidence: 0,
            hasOpenQuestion: true,
            original: null,
          },
  };
}

const QUEUE = [
  question('q1', { merchant: 'SAMPLE RIDES', date: '2026-09-03', minor: -60_740 }),
  question('q2', { merchant: 'SAMPLE AUTO TRADERS', date: '2026-10-03', minor: 185_000_000 }),
  question('q3', null),
];

/** Real planning use-cases, recorded fakes for the engine steps. */
function recordingUseCases(log: string[]): DemoUseCases {
  return {
    ...DEMO_USE_CASES,
    ingestSms: async (ctx, input) => {
      log.push(`sms:${input.via}:${input.text}:${ctx.now.toISOString()}`);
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
    listOpenQuestions: async () => QUEUE.filter((q) => !log.includes(`answer:${q.id}`)),
    answerQuestion: async (ctx, input) => {
      const kind = 'custom' in input.answer ? input.answer.custom.type : 'option';
      log.push(`answer:${input.questionId}`, `custom:${kind}:${ctx.now.toISOString()}`);
      return { questionId: input.questionId, transactionId: null, rule: null, autoResolvedQuestionIds: [] };
    },
    dismissQuestion: async (_ctx, questionId) => {
      log.push(`answer:${questionId}`, 'dismissed');
    },
    recordCashCount: async (ctx, input) => {
      log.push(`cash:${input.countedMinor}:${ctx.now.toISOString()}`);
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
      sharedBills: plan.sharedBills.map((b) => `${b.name}:${b.matchPattern}:${b.shares.length}`),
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

  it('loads places, plan, investments and goals, replays the scenario, applies its answers', async () => {
    const log: string[] = [];
    const summary = await resetDemoWorkspace(testSql(), demo.userId, SCENARIO, {
      useCases: recordingUseCases(log),
    });
    expect(summary).toStrictEqual({
      places: 8,
      sms: { estimated: 2 },
      imports: { reconciled: 1 },
      answered: 1,
      dismissed: 1,
      open: 1,
    });
    // Every step happens inside the story: SMS a minute after they arrived, the rest on the last
    // evening (21:00 in Colombo = 15:30 UTC), never at seeding time.
    expect(log).toStrictEqual([
      'sms:seed:Synthetic SMS one:2026-09-02T04:31:00.000Z',
      'sms:seed:Synthetic SMS two:2026-09-03T04:31:00.000Z',
      'import:seed:combank-sep.csv',
      'answer:q1',
      'custom:categorize:2026-11-30T15:30:00.000Z',
      'answer:q2',
      'dismissed',
      'cash:2635000:2026-11-30T15:30:00.000Z',
    ]);
    await expect(snapshot(demo)).resolves.toStrictEqual({
      places: [
        'bank:ComBank savings',
        'bank:Sampath savings',
        'income:Salary',
        'investment:ComBank fixed deposit',
        'investment:Sample Capital MMF',
        'person:Ama Perera',
        'person:Kamal Silva',
        'person:Nimal Fernando',
      ],
      savings: 'percent',
      reserved: 4_000_000,
      incomes: ['Salary'],
      caps: ['Eating out'],
      projects: ['Home renovation'],
      sharedBills: ['Family phone plan:SAMPLE TELCO:3'],
      holdings: ['fixed_deposit:ComBank fixed deposit:-', 'mmf:Sample Capital MMF:2026-11-28'],
      goals: ['Emergency fund', 'Land in Kandy'],
    });
  });

  it('leaves the demo named after a reset (the wipe clears the name, the seed sets a synthetic one)', async () => {
    await testSql()`update nett.profiles set display_name = null where owner_id = ${demo.userId}`;
    await resetDemoWorkspace(testSql(), demo.userId, SCENARIO, { useCases: recordingUseCases([]) });
    const rows = await testSql()<{ display_name: string | null }[]>`
      select display_name from nett.profiles where owner_id = ${demo.userId}`;
    expect(rows.map((r) => r.display_name)).toStrictEqual(['Dilan']);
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
